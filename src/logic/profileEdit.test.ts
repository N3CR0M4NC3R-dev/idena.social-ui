import type { RpcClient } from './asyncUtils';
import { prepareProfileCall, type ProfileCall } from './profileEdit';

const address = `0x${'12'.repeat(20)}`;
const call: ProfileCall = { method: 'setProfile', args: { bio: 'hello', picture: `ipfs://${'b'.repeat(59)}` } };

// A Human whose balance is given, with nothing in the contract yet.
const fakeNode = (balance: string, storeAnswer: unknown = { result: { txFee: '3.5' } }) => {
    const calls: string[] = [];
    const answers: Record<string, unknown> = {
        dna_epoch: { result: { epoch: 248 } },
        bcn_feePerGas: { result: '142857142857100' },
        dna_getBalance: { result: { balance } },
        dna_identity: { result: { state: 'Human' } },
        bcn_estimateRawTx: storeAnswer,
    };

    const rpcClient = (async (method: string) => {
        calls.push(method);
        return answers[method] ?? { error: { message: `unexpected ${method}` } };
    }) as unknown as RpcClient;

    return { rpcClient, calls };
};

describe('prepareProfileCall with a picture to store first', () => {
    it('asks for the balance to hold twice the picture\'s fee as well, before it\'s paid for', async () => {
        const { maxFee, error } = await prepareProfileCall(fakeNode('100').rpcClient, address, call, 12_000);
        expect(error).toBeUndefined();

        const needed = maxFee.add(7);
        expect((await prepareProfileCall(fakeNode(needed.toFixed()).rpcClient, address, call, 12_000)).error).toBeUndefined();

        const short = await prepareProfileCall(fakeNode(needed.sub('0.001').toFixed()).rpcClient, address, call, 12_000);
        expect(short.error).toContain('must cover the max fees');
        expect(short.error).toContain('3.5 iDNA to store the picture');
    });

    it('doesn\'t go on when the node gives no fee for the picture', async () => {
        expect((await prepareProfileCall(fakeNode('100', { error: { message: 'busy' } }).rpcClient, address, call, 12_000)).error).toBe('The node did not answer. Try again.');
    });

    it('asks for no more than before without one', async () => {
        const { rpcClient, calls } = fakeNode('100');
        const { maxFee } = await prepareProfileCall(rpcClient, address, call);

        expect(calls).not.toContain('bcn_estimateRawTx');
        expect((await prepareProfileCall(fakeNode(maxFee.toFixed()).rpcClient, address, call)).error).toBeUndefined();
        expect((await prepareProfileCall(fakeNode(maxFee.sub('0.001').toFixed()).rpcClient, address, call)).error).toContain('The fee charged is about 1 iDNA.');
    });
});
