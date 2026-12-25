import { useEffect, useEffectEvent, useState } from 'react';
import type { PostCost } from './postCost';

export type SendCost = { estimating: boolean, cost?: PostCost, error?: string, insufficient: boolean };

// What something costs, estimated when its window opens, and again when key, the choices the estimate depends on, changes.
export const useSendCost = (key: string, estimate: () => Promise<PostCost>): SendCost => {
    // The estimate for key; another key means it's being estimated again.
    const [estimated, setEstimated] = useState<{ key: string, cost?: PostCost, error?: string }>();

    const estimateCost = useEffectEvent(estimate);

    useEffect(() => {
        let current = true;

        estimateCost().then(
            (cost) => current && setEstimated({ key, cost }),
            (error) => current && setEstimated({ key, error: error instanceof Error ? error.message : String(error) }),
        );

        return () => {
            current = false;
        };
    }, [key]);

    const estimating = estimated?.key !== key;
    const cost = estimating ? undefined : estimated?.cost;
    const error = estimating ? undefined : estimated?.error;

    return { estimating, cost, error, insufficient: !!cost && cost.balance.lt(cost.most) };
};
