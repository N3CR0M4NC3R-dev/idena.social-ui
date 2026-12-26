import { useState } from 'react';
import Decimal from 'decimal.js';
import { formatFee } from '../logic/postCost';
import type { SendCost } from '../logic/useSendCost';

const words = {
    post: { feeLabel: 'Post fee', verb: 'post' },
    message: { feeLabel: 'Message fee', verb: 'send' },
    like: { feeLabel: 'Like fee', verb: 'like' },
    unlike: { feeLabel: 'Unlike fee', verb: 'unlike' },
    tip: { feeLabel: 'Tip fee', verb: 'tip' },
};

type SendCostComponentProps = {
    what: keyof typeof words,
    sendCost: SendCost,
    postersAddress: string,
};

// Rounded down, as fees are up (formatFee): neither makes it look more affordable than it is.
const formatBalance = (value: Decimal) => value.toDecimalPlaces(4, Decimal.ROUND_DOWN).toFixed();

// Mostly for a new account, which needs its first iDNA rather than an explanation of max fees.
function NoBalanceNotice({ address }: { address: string }) {
    const [copied, setCopied] = useState(false);

    const copyAddress = async () => {
        try {
            await navigator.clipboard.writeText(address);
        } catch {
            // Not allowed: it can still be selected where it's shown.
            return;
        }

        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    };

    return (
        <div className="mt-2 text-[13px]">
            <p>
                This address has no balance, so you cannot yet post, reply, comment, like, etc.
                Contact <a className="text-link hover:underline" href="https://x.com/IdenaSocial" target="_blank" rel="noopener noreferrer">@IdenaSocial</a> on X with your address, and they will send you some iDNA to get you started.
            </p>
            <div className="mt-2 flex items-center justify-between gap-3">
                <p className="min-w-0 text-ink-muted [word-break:break-all]">{address}</p>
                <button type="button" className="btn-outline h-8 flex-none px-3 text-[13px]" onClick={copyAddress}>{copied ? 'Copied!' : 'Copy address'}</button>
            </div>
        </div>
    );
}

// What a post, message, like or tip costs, shown before it's sent.
function SendCostComponent({ what, sendCost, postersAddress }: SendCostComponentProps) {
    const { estimating, cost, error, insufficient } = sendCost;
    const { feeLabel, verb } = words[what];
    // With a tip in it, to 2 decimals: 3 digits of 101.5 would be 102.
    const formatTotal = (value: Decimal) => cost?.amount.isZero() ? formatFee(value) : value.toDecimalPlaces(2, Decimal.ROUND_UP).toFixed();
    const storeTotal = cost?.storeFees.reduce((sum, fee) => sum.add(fee), new Decimal(0));

    const costRow = (label: string, value: string, className = '') => <div className={`flex items-baseline justify-between gap-3 ${className}`}>
        <p className="min-w-0">{label}</p>
        <p className="flex-none whitespace-nowrap">{value}</p>
    </div>;

    return (
        <div className="mt-2 rounded-2xl border border-line px-4 py-3 text-[15px]/5" role="status">
            {estimating && <p className="text-ink-muted">Estimating the fees…</p>}
            {error && <p className="text-danger">{`Can't ${verb}: ${error}`}</p>}
            {cost && <>
                <p className="mb-2 text-[13px] text-ink-muted">Estimated before anything is sent</p>
                {cost.storeFees.length > 0 && costRow(`Storing ${cost.storeFees.length} ${cost.storeFees.length === 1 ? 'file' : 'files'} on IPFS`, `${formatFee(storeTotal!)} iDNA`)}
                {!cost.amount.isZero() && costRow(what === 'tip' ? 'Tip' : `Sent with the ${what}`, `${cost.amount.toFixed()} iDNA`)}
                {costRow(feeLabel, `${formatFee(cost.postFee)} iDNA`)}
                {costRow('Total', `${formatTotal(cost.total)} iDNA`, 'font-bold')}
                {costRow('Balance', `${formatBalance(cost.balance)} iDNA`, 'mt-2 border-t border-line pt-2 text-ink-muted')}
                {cost.balance.isZero() && <NoBalanceNotice address={postersAddress} />}
                {insufficient && !cost.balance.isZero() && <p className="mt-2 text-[13px] text-danger">{`Not enough iDNA. Each transaction is only taken while the balance holds its max fee, so this ${what} needs up to ${formatTotal(cost.most)} iDNA. Only ${what === 'tip' ? 'the tip and ' : ''}the fees used are spent.`}</p>}
            </>}
        </div>
    );
}

export default SendCostComponent;
