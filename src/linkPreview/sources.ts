import type { RpcClient } from '../logic/asyncUtils';

// The node and the indexer, as the link preview server reads them. A crawler waits a few seconds at most, so unlike in
// the app a request is never retried, and all of a lookup's requests stop at its deadline.

export type Sources = { rpcClient: RpcClient, getFromIndexer: (path: string) => Promise<{ result?: unknown, continuationToken?: string }> };

export type SourcesConfig = { nodeUrl: string, nodeApiKey: string, indexerApiUrl: string };

// What was asked couldn't be found out: not the same as finding that there's nothing.
export class LookupFailedError extends Error {}

export const createSources = ({ nodeUrl, nodeApiKey, indexerApiUrl }: SourcesConfig, deadlineMs: number): Sources => {
    const signal = AbortSignal.timeout(deadlineMs);

    return {
        // As getRpcClient's: a failed request comes back as an error.
        rpcClient: async (method, params) => {
            try {
                const response = await fetch(nodeUrl, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ method, params, id: 1, key: nodeApiKey }),
                    signal,
                });
                if (!response.ok) throw new Error(`Response status: ${response.status}`);
                return await response.json();
            } catch (error: unknown) {
                return { error };
            }
        },
        getFromIndexer: async (path) => {
            try {
                const response = await fetch(`${indexerApiUrl}${path}`, { signal });
                if (!response.ok) throw new Error(`Response status: ${response.status}`);
                return await response.json();
            } catch (error: unknown) {
                throw new LookupFailedError(`indexer: ${path}: ${error instanceof Error ? error.message : error}`);
            }
        },
    };
};
