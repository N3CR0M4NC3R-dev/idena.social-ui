import { useEffect, useReducer, type RefObject } from 'react';
import { getReportedTransaction, lookUpReportedTransaction } from './moderationReports';

// Transactions looked up at once: they share the indexer's queue with the rest of the app.
const LOOKUP_BATCH = 20;

// Looks up through the indexer, a batch at a time, the given transactions that haven't been looked up yet, for
// getReportedTransaction, and rerenders as each batch arrives. A batch that fails isn't retried until the list changes.
export const useTransactionLookups = (indexerApiUrlRef: RefObject<string>, hashes: string[]) => {
    const [, rerender] = useReducer((count: number) => count + 1, 0);
    const batchKey = hashes.filter((hash) => getReportedTransaction(hash) === undefined).slice(0, LOOKUP_BATCH).join();

    useEffect(() => {
        if (!batchKey) return;
        let ignore = false;

        Promise.allSettled(batchKey.split(',').map((hash) => lookUpReportedTransaction(indexerApiUrlRef.current, hash))).then(() => {
            if (!ignore) rerender();
        });

        return () => {
            ignore = true;
        };
    }, [batchKey, indexerApiUrlRef]);
};
