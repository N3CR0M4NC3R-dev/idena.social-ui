import type { Message } from './asyncUtils';
import { lookUpReportedTransaction } from './moderationReports';
import { findPublicMessage, getPublicMessagesByTxHash } from './postDisplay';

const sender = '0x8a7dc59baa49ebd348221e3e9a830536684ca9bc';
const message = (txHash: string, kind: Message['kind']) => ({ txHash, messageId: txHash, sender, kind, timestamp: 100, conversationKey: 'key' }) as Message;
const indexerServes = (result: object) => vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ result })));

describe('findPublicMessage', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('finds a public message this browser has read, with its conversation', () => {
        const messages = getPublicMessagesByTxHash({ a: message('0xAB', 'public'), b: message('0xcd', 'private') });
        expect(findPublicMessage(messages, '0xab')).toEqual({ hash: '0xab', sender, timestamp: 100, conversationKey: 'key' });
        expect(findPublicMessage(messages, '0xcd')).toBeUndefined();
    });

    it('finds one it hasn\'t read through the indexer\'s lookup, by its method', async () => {
        indexerServes({ from: sender.toUpperCase().replace('0X', '0x'), type: 'CallContract', timestamp: '2026-12-12T05:27:52Z', txReceipt: { method: 'sendPublicMessage' } });
        await lookUpReportedTransaction('https://indexer.test', '0x01');
        expect(findPublicMessage(new Map(), '0x01')).toEqual({ hash: '0x01', sender, timestamp: 1797053272 });
    });

    it('leaves out other transactions', async () => {
        indexerServes({ from: sender, type: 'CallContract', txReceipt: { method: 'makePost' } });
        await lookUpReportedTransaction('https://indexer.test', '0x02');
        expect(findPublicMessage(new Map(), '0x02')).toBeUndefined();
    });
});
