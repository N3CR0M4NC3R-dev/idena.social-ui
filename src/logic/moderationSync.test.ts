import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyConfirmedTransaction, applyScannedTransaction, getModerationEvents, isModerationContractCall, pruneConfirmedTransactions } from './moderationSync';
import { getTransactionBan, moderationConfig } from './moderation';

const contract = moderationConfig!.contractAddress.toLowerCase();
const moderator = '0x' + 'ab'.repeat(20);
const hashOf = (n: number) => '0x' + n.toString(16).padStart(64, '0');
const banTransaction = (target: string, eventContract = contract) => ({ contract: eventContract, event: 'banTransaction', args: [target, moderator, '0x0500', '0x'] });
const unbanTransaction = (target: string) => ({ contract, event: 'unbanTransaction', args: [target, moderator, '0x'] });

afterEach(() => {
    vi.useRealTimers();
});

describe('isModerationContractCall', () => {
    it('is true for the moderation contract and a replayed or report method only', () => {
        expect(isModerationContractCall(contract, 'banTransaction')).toBe(true);
        expect(isModerationContractCall(contract.toUpperCase().replace('0X', '0x'), 'reportTransaction')).toBe(true);
        expect(isModerationContractCall(contract, 'deploy')).toBe(false);
        expect(isModerationContractCall('0x' + '12'.repeat(20), 'banTransaction')).toBe(false);
        expect(isModerationContractCall(undefined, 'banTransaction')).toBe(false);
    });
});

describe('applyScannedTransaction', () => {
    it('applies scanned transactions in the order they were scanned', () => {
        const target = hashOf(1);
        expect(applyScannedTransaction(hashOf(101), 1000, [banTransaction(target)])).toBe(true);
        expect(getTransactionBan(target)).toBeTruthy();

        expect(applyScannedTransaction(hashOf(102), 1020, [unbanTransaction(target)])).toBe(true);
        expect(getTransactionBan(target)).toBeFalsy();
    });

    it('ignores a transaction already applied', () => {
        expect(applyScannedTransaction(hashOf(103), 1000, [banTransaction(hashOf(2))])).toBe(true);
        expect(applyScannedTransaction(hashOf(103), 1000, [banTransaction(hashOf(2))])).toBe(false);
    });

    it('ignores events another contract emitted', () => {
        applyScannedTransaction(hashOf(104), 1000, [banTransaction(hashOf(3), '0x' + '12'.repeat(20))]);
        expect(getTransactionBan(hashOf(3))).toBeFalsy();
    });

    it('puts a moderator\'s confirmed transaction in its place once scanned', () => {
        const target = hashOf(4);
        // The moderator's own ban, confirmed after their call, sorts last until the scanner reads it...
        applyConfirmedTransaction(hashOf(105), [banTransaction(target)]);
        expect(applyScannedTransaction(hashOf(105), 1000, [banTransaction(target)])).toBe(true);
        // ...so an unban in a later block still wins.
        applyScannedTransaction(hashOf(106), 1020, [unbanTransaction(target)]);
        expect(getTransactionBan(target)).toBeFalsy();
    });

    it('keeps scanned transactions past the expiry of confirmed ones', () => {
        vi.useFakeTimers();
        applyConfirmedTransaction(hashOf(107), [banTransaction(hashOf(5))]);
        applyScannedTransaction(hashOf(108), 1000, [banTransaction(hashOf(6))]);

        vi.advanceTimersByTime(60 * 60 * 1000);
        pruneConfirmedTransactions();

        expect(getTransactionBan(hashOf(5))).toBeFalsy();
        expect(getTransactionBan(hashOf(6))).toBeTruthy();
    });

    it('lists scanned events for the moderation log', () => {
        applyScannedTransaction(hashOf(109), 1234, [banTransaction(hashOf(7))]);
        expect(getModerationEvents().find((event) => event.txHash === hashOf(109))).toMatchObject({ name: 'banTransaction', timestamp: 1234 });
    });
});
