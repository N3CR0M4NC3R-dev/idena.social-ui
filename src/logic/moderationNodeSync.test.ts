import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applyConfirmedTransaction, clearModeration, getModerationEvents, loadModeration, moderationStateFromMaps, pruneConfirmedTransactions, setOwnReporter, syncModerationFromNode } from './moderationSync';
import { getAddressBan, getModerationSnapshot, getOwnReport, getTransactionBan, getVouchers, moderationConfig } from './moderation';
import type { RpcClient } from './asyncUtils';

const contract = moderationConfig!.contractAddress.toLowerCase();
const moderator = '0x' + 'ab'.repeat(20);
const voucher = '0x' + 'cd'.repeat(20);
const addressOf = (n: number) => '0x' + n.toString(16).padStart(40, '0');
const hashOf = (n: number) => '0x' + n.toString(16).padStart(64, '0');
const toHexLE = (value: number, byteLength: number) => {
    let hex = '0x';
    for (let index = 0; index < byteLength; index++) hex += ((value >> (8 * index)) & 0xff).toString(16).padStart(2, '0');
    return hex;
};
const toHexText = (text: string) => '0x' + Array.from(new TextEncoder().encode(text), (byte) => byte.toString(16).padStart(2, '0')).join('');
const fromHexText = (hex: string) => new TextDecoder().decode(Uint8Array.from(hex.slice(2).match(/../g)!.map((byte) => parseInt(byte, 16))));
const blockKey = (height: number) => String(height).padStart(12, '0');

type Receipt = { success: boolean, contract: string, method: string, events: { contract: string, event: string, args: string[] }[] };

// A node with the moderation contract on it: its maps, and the blocks and receipts of its history.
class FakeNode {
    head = 1000;
    maps: Record<string, { key: string, value: string }[]> = { 'b:': [], 't:': [], 'm:': [], 'h:': [], 'r:': [] };
    blocks: Record<number, { timestamp: number, transactions: string[] | null }> = {};
    receipts: Record<string, Receipt | null> = {};
    calls: { method: string, params: unknown[] }[] = [];

    // A block holding a moderation transaction (and an unrelated one before it), recorded in r: for a report, in h:
    // otherwise.
    addBlock(height: number, receipt: Receipt) {
        const hash = hashOf(height);
        const other = hashOf(height + 1_000_000);
        this.blocks[height] = { timestamp: height * 20, transactions: [other, hash] };
        this.receipts[other] = null;
        this.receipts[hash] = receipt;
        this.maps[receipt.method.startsWith('report') ? 'r:' : 'h:'].push({ key: blockKey(height), value: '0x01' });
    }

    readsOf(method: string) {
        return this.calls.filter((call) => call.method === method);
    }

    rpc: RpcClient = (async (method: string, params: unknown[]) => {
        this.calls.push({ method, params });
        switch (method) {
        case 'bcn_lastBlock':
            return { result: { height: this.head } };
        case 'bcn_blockAt':
            return { result: this.blocks[params[0] as number] ?? null };
        case 'bcn_txReceipt':
            return { result: this.receipts[params[0] as string] ?? null };
        case 'contract_iterateMap': {
            const [address, map, token, , , limit] = params as [string, string, string | null, string, string, number];
            if (address.toLowerCase() !== contract) return { error: { message: 'wrong contract' } };
            const from = token ? fromHexText(token).slice(map.length) : '';
            const items = [...this.maps[map]].sort((a, b) => a.key.localeCompare(b.key)).filter((item) => item.key >= from);
            const page = items.slice(0, limit);
            const next = items[limit];
            return { result: { items: page.length ? page : null, continuationToken: next ? toHexText(map + next.key) : '0x' } };
        }
        }
        return { error: { message: `unexpected ${method}` } };
    }) as unknown as RpcClient;
}

const call = (method: string, events: Receipt['events']): Receipt => ({ success: true, contract, method, events });
const banEvent = (address: string, endEpoch: number, reason = '') => ({ contract, event: 'ban', args: [address, moderator, toHexLE(1, 2), '0x00', toHexLE(endEpoch, 4), toHexText(reason)] });
const unbanEvent = (address: string) => ({ contract, event: 'unban', args: [address, moderator, '0x'] });
const reportEvent = (address: string, reporter: string) => ({ contract, event: 'report', args: [address, reporter, toHexText('spam')] });

beforeEach(async () => {
    await clearModeration();
    await loadModeration();
});

describe('moderationStateFromMaps', () => {
    it('reads bans with their start, transaction bans and vouchers', () => {
        const state = moderationStateFromMaps(
            [{ key: addressOf(1), value: JSON.stringify({ moderator, epoch: 240, permanent: false, endEpoch: 243, reason: 'spam', since: 100, bannedAt: 200 }) }, { key: addressOf(2), value: 'not json' }],
            [{ key: hashOf(3), value: JSON.stringify({ moderator, epoch: 240, reason: '' }) }],
            [{ key: addressOf(4), value: '0x' + voucher.slice(2) + moderator.slice(2) }],
        );

        expect(state.addressBans.get(addressOf(1))).toEqual({ moderator, epoch: 240, permanent: false, endEpoch: 243, reason: 'spam', since: 100, bannedAt: 200 });
        expect(state.addressBans.has(addressOf(2))).toBe(false);
        expect(state.transactionBans.get(hashOf(3))).toEqual({ moderator, epoch: 240, reason: '', bannedAt: 0 });
        expect([...state.vouchers.get(addressOf(4))!]).toEqual([voucher, moderator]);
        expect(state.reports).toEqual([]);
    });
});

const banTransactionEvent = (hash: string) => ({ contract, event: 'banTransaction', args: [hash, moderator, toHexLE(1, 2), toHexText('spam')] });

describe('syncModerationFromNode, as a visitor', () => {
    it('reads the contract state, then only newer blocks, and never reports', async () => {
        const node = new FakeNode();
        const banned = addressOf(1);
        // History the state already reflects: none of it is read.
        node.addBlock(10, call('ban', [banEvent(banned, 300, 'spam')]));
        node.addBlock(11, call('report', [reportEvent(banned, addressOf(5))]));
        node.maps['b:'] = [{ key: banned, value: JSON.stringify({ moderator, epoch: 1, permanent: false, endEpoch: 300, reason: 'spam', since: 150, bannedAt: 200 }) }];
        node.maps['t:'] = [{ key: hashOf(77), value: JSON.stringify({ moderator, epoch: 1 }) }];
        node.maps['m:'] = [{ key: moderator, value: '0x' + voucher.slice(2) }];

        expect(await syncModerationFromNode(node.rpc, false)).toMatchObject({ changed: true, complete: true });
        expect(getAddressBan(banned)).toMatchObject({ source: 'contract', since: 150, bannedAt: 200, reason: 'spam' });
        expect(getTransactionBan(hashOf(77))).toMatchObject({ source: 'contract', reason: '' });
        expect(getVouchers(moderator)).toEqual([voucher]);
        expect(node.readsOf('bcn_blockAt')).toEqual([]);
        expect(node.calls.some((call) => call.method === 'contract_iterateMap' && call.params[1] === 'r:')).toBe(false);
        // The state isn't history: the moderation log doesn't list it.
        expect(getModerationEvents()).toEqual([]);

        // Later: a block after the state was read.
        node.addBlock(1005, call('unban', [unbanEvent(banned)]));
        node.addBlock(1006, call('report', [reportEvent(addressOf(2), addressOf(6))]));
        node.head = 1010;
        node.calls = [];
        expect(await syncModerationFromNode(node.rpc, false)).toMatchObject({ changed: true, complete: true });
        expect(node.readsOf('bcn_blockAt').map((call) => call.params[0])).toEqual([1005]);
        expect(getAddressBan(banned)).toBeUndefined();
        expect(getModerationSnapshot().contract.reports).toEqual([]);
    });

    it('keeps the reports sent from this browser', async () => {
        const node = new FakeNode();
        const me = addressOf(42);
        const target = addressOf(43);
        setOwnReporter(me);
        await syncModerationFromNode(node.rpc, false);

        applyConfirmedTransaction(hashOf(500), [reportEvent(target, me)]);
        expect(getOwnReport(me, target)).toMatchObject({ reporter: me, reason: 'spam' });
        // Kept with the replayed events (saved with them), not only for this session.
        expect(getModerationEvents().filter((event) => event.name === 'report')).toHaveLength(1);

        // Someone else's report isn't kept: it lasts until the confirmed transaction expires.
        vi.useFakeTimers();
        applyConfirmedTransaction(hashOf(501), [reportEvent(target, addressOf(44))]);
        expect(getModerationEvents().filter((event) => event.name === 'report')).toHaveLength(2);
        vi.advanceTimersByTime(60 * 60 * 1000);
        pruneConfirmedTransactions();
        vi.useRealTimers();
        expect(getModerationEvents().filter((event) => event.name === 'report')).toHaveLength(1);
        setOwnReporter('');
    });

    it('starts over with the whole history on becoming a moderator', async () => {
        const node = new FakeNode();
        node.addBlock(10, call('report', [reportEvent(addressOf(2), addressOf(3))]));
        await syncModerationFromNode(node.rpc, false);
        expect(getModerationSnapshot().contract.reports).toEqual([]);

        expect(await syncModerationFromNode(node.rpc, true)).toMatchObject({ changed: true, complete: true });
        expect(getModerationSnapshot().contract.reports).toHaveLength(1);
        // And stays a history replay.
        node.calls = [];
        await syncModerationFromNode(node.rpc, false);
        expect(node.calls.some((call) => call.method === 'contract_iterateMap' && call.params[1] === 'r:')).toBe(true);
    });
});

describe('syncModerationFromNode, as a moderator', () => {
    it('uses the contract state until a long history is replayed, then the history, reports included', async () => {
        const node = new FakeNode();
        const banned = addressOf(1);
        // An old ban that was lifted, 230 blocks of hidden posts and 5 of reports, then the ban in effect now.
        node.addBlock(10, call('ban', [banEvent(banned, 5)]));
        node.addBlock(11, call('unban', [unbanEvent(banned)]));
        for (let height = 20; height < 250; height++) node.addBlock(height, call('banTransaction', [banTransactionEvent(hashOf(height + 5000))]));
        for (let height = 260; height < 265; height++) node.addBlock(height, call('report', [reportEvent(addressOf(2), addressOf(height))]));
        node.addBlock(300, call('ban', [banEvent(banned, 300, 'spam')]));
        node.maps['b:'] = [{ key: banned, value: JSON.stringify({ moderator, epoch: 1, permanent: false, endEpoch: 300, reason: 'spam', since: 6000, bannedAt: 6000 }) }];
        node.maps['m:'] = [{ key: moderator, value: '0x' + voucher.slice(2) }];

        // First sync: the state, 10 pages of 20 blocks of h:, and all of r:.
        const first = await syncModerationFromNode(node.rpc, true);
        expect(first).toMatchObject({ changed: true, complete: false });
        expect(getAddressBan(banned)).toMatchObject({ source: 'contract', since: 6000, reason: 'spam' });
        expect(getVouchers(moderator)).toEqual([voucher]);
        expect(getModerationSnapshot().contract.reports).toHaveLength(5);

        // Second sync: resumes after the last block read, and reaches the end.
        node.calls = [];
        expect(await syncModerationFromNode(node.rpc, true)).toMatchObject({ complete: true });
        const resume = node.calls.find((call) => call.method === 'contract_iterateMap' && call.params[1] === 'h:')!;
        expect(fromHexText(resume.params[2] as string)).toBe(`h:${blockKey(218)}`);

        // The replayed history now decides: the ban from block 300, started then.
        expect(getAddressBan(banned)).toMatchObject({ source: 'contract', since: 300 * 20, reason: 'spam' });
        expect(getModerationEvents().filter((event) => event.name === 'ban')).toHaveLength(2);
        expect(getModerationEvents().filter((event) => event.name === 'banTransaction')).toHaveLength(230);
        expect(getModerationSnapshot().contract.reports).toHaveLength(5);
    });

    it('skips failed and unrelated transactions, and applies nothing when a read fails', async () => {
        const node = new FakeNode();
        const target = addressOf(8);
        node.addBlock(10, { ...call('ban', [banEvent(target, 300)]), success: false });
        node.addBlock(11, { ...call('ban', [banEvent(target, 300)]), contract: addressOf(99) });
        expect(await syncModerationFromNode(node.rpc, true)).toMatchObject({ complete: true });
        expect(getAddressBan(target)).toBeUndefined();

        node.addBlock(12, call('ban', [banEvent(target, 300)]));
        const failing: RpcClient = (async (method: string, params: unknown[]) =>
            method === 'bcn_txReceipt' ? { error: { message: 'down' } } : node.rpc(method, params)) as unknown as RpcClient;
        expect(await syncModerationFromNode(failing, true)).toMatchObject({ changed: false, error: expect.anything() });
        expect(getAddressBan(target)).toBeUndefined();

        expect(await syncModerationFromNode(node.rpc, true)).toMatchObject({ changed: true });
        expect(getAddressBan(target)).toBeTruthy();
    });
});
