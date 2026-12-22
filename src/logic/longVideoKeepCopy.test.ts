import type { RpcClient } from './asyncUtils';
import type { LongVideoList } from './longVideo';
import { forgetKeptCopies, getKeepCopyJob, getLongVideoCids, isCopyKept, keepCopy, resetKeepCopyJobs } from './longVideoKeepCopy';

const address = '0xAbC0000000000000000000000000000000000001';
const other = '0x0000000000000000000000000000000000000002';
const cids = ['bafybeifirst', 'bafybeisecond', 'bafybeithird'];
// What the node gives back for each CID: its bytes, hex.
const bytesOf = (cid: string) => `0x${Buffer.from(cid).toString('hex')}`;
const cidOf = (hex: string) => Buffer.from(hex.slice(2), 'hex').toString();

const fakeStorage = () => {
    const entries = new Map<string, string>();
    return {
        entries,
        storage: {
            getItem: (key: string) => entries.get(key) ?? null,
            setItem: (key: string, value: string) => void entries.set(key, value),
            removeItem: (key: string) => void entries.delete(key),
        },
    };
};

// A node holding every piece unless told otherwise: ipfs_add gives the CID of the bytes it gets.
const fakeNode = ({ missing = [] as string[], addAs }: { missing?: string[], addAs?: (cid: string) => unknown } = {}) => {
    const calls: { method: string, params: unknown[] }[] = [];
    const rpcClient: RpcClient = async (method, params) => {
        calls.push({ method, params });
        if (method === 'ipfs_get') return missing.includes(params[0]) ? { error: { message: 'timeout while reading data from ipfs' } } : { result: bytesOf(params[0]) };
        if (method === 'ipfs_add') return addAs ? addAs(cidOf(params[0])) : { result: cidOf(params[0]) };
        throw new Error(`unexpected ${method}`);
    };
    return { rpcClient, calls };
};

let entries: Map<string, string>;

beforeEach(() => {
    const fake = fakeStorage();
    entries = fake.entries;
    vi.stubGlobal('localStorage', fake.storage);
    resetKeepCopyJobs();
});

afterEach(() => {
    vi.unstubAllGlobals();
});

it('lists piece 1, then the others, each once', () => {
    const list = { pieces: [{ cid: 'b', size: 1 }, { cid: 'c', size: 1 }, { cid: 'b', size: 1 }] } as LongVideoList;
    expect(getLongVideoCids('a', list)).toEqual(['a', 'b', 'c']);
});

it('loads each piece and adds it back pinned, in order, then remembers the copy for the account', async () => {
    const { rpcClient, calls } = fakeNode();

    await keepCopy({ firstCid: cids[0], cids, rpcClient, address });

    expect(calls).toEqual(cids.flatMap((cid) => [
        { method: 'ipfs_get', params: [cid] },
        { method: 'ipfs_add', params: [bytesOf(cid), true] },
    ]));
    expect(getKeepCopyJob(cids[0])).toEqual({ state: 'kept', done: 3, total: 3 });
    expect(isCopyKept(address.toLowerCase(), cids[0])).toBe(true);
    expect(isCopyKept(other, cids[0])).toBe(false);

    // read back after a reload
    resetKeepCopyJobs();
    expect(isCopyKept(address, cids[0])).toBe(true);
});

it('stops at a piece that could not be loaded, and trying again goes on from it', async () => {
    const offline = fakeNode({ missing: [cids[1]] });

    await keepCopy({ firstCid: cids[0], cids, rpcClient: offline.rpcClient, address });

    expect(getKeepCopyJob(cids[0])).toEqual({ state: 'failed', done: 1, total: 3, error: 'Piece 2 of 3 was not kept: it could not be loaded. The poster\'s node may be offline' });
    expect(offline.calls.filter((call) => call.method === 'ipfs_add')).toHaveLength(1);
    expect(isCopyKept(address, cids[0])).toBe(false);

    const online = fakeNode();
    await keepCopy({ firstCid: cids[0], cids, rpcClient: online.rpcClient, address });

    expect(online.calls.filter((call) => call.method === 'ipfs_get').map((call) => call.params[0])).toEqual(cids.slice(1));
    expect(getKeepCopyJob(cids[0])?.state).toBe('kept');
});

it('fails when the node adds a piece under another CID, or refuses it', async () => {
    await keepCopy({ firstCid: cids[0], cids, rpcClient: fakeNode({ addAs: () => ({ result: 'bafybeiother' }) }).rpcClient, address });
    expect(getKeepCopyJob(cids[0])?.error).toBe('Piece 1 of 3 was not kept: your node gave it a different CID');

    resetKeepCopyJobs();
    await keepCopy({ firstCid: cids[0], cids, rpcClient: fakeNode({ addAs: () => ({ error: { message: 'not enough space' } }) }).rpcClient, address });
    expect(getKeepCopyJob(cids[0])?.error).toBe('Piece 1 of 3 was not kept: not enough space');

    resetKeepCopyJobs();
    await keepCopy({ firstCid: cids[0], cids, rpcClient: fakeNode({ addAs: () => ({}) }).rpcClient, address });
    expect(getKeepCopyJob(cids[0])?.error).toBe('Piece 1 of 3 was not kept: your node did not add it');
});

it('does not start twice, or again once kept', async () => {
    const { rpcClient, calls } = fakeNode();

    await Promise.all([
        keepCopy({ firstCid: cids[0], cids, rpcClient, address }),
        keepCopy({ firstCid: cids[0], cids, rpcClient, address }),
    ]);
    await keepCopy({ firstCid: cids[0], cids, rpcClient, address });

    expect(calls).toHaveLength(6);
});

it('forgets an account\'s copies on log out, and keeps others\'', async () => {
    await keepCopy({ firstCid: cids[0], cids, rpcClient: fakeNode().rpcClient, address });
    resetKeepCopyJobs();
    await keepCopy({ firstCid: cids[0], cids, rpcClient: fakeNode().rpcClient, address: other });

    forgetKeptCopies(address);

    expect(isCopyKept(address, cids[0])).toBe(false);
    expect(isCopyKept(other, cids[0])).toBe(true);
    expect(JSON.parse(entries.get('keptVideoCopies')!)).toEqual({ [other]: [cids[0]] });

    forgetKeptCopies(other);
    expect(entries.has('keptVideoCopies')).toBe(false);
});

it('reads a damaged entry as nothing kept', () => {
    entries.set('keptVideoCopies', 'not json');
    expect(isCopyKept(address, cids[0])).toBe(false);

    resetKeepCopyJobs();
    entries.set('keptVideoCopies', JSON.stringify({ [address.toLowerCase()]: 'not a list' }));
    expect(isCopyKept(address, cids[0])).toBe(false);
});
