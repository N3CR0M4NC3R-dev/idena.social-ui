import { useEffect, useState } from 'react';
import { useAppContext } from '../AppContext';
import { tipToBaseUnits } from '../logic/contract';

const presetAmounts = ['10', '20', '50', '100'];

type SendTipComponentProps = {
    location: string,
    postId: string,
    onClose: () => void,
    className?: string,
};

// The area under a post's tip icon. Choosing an amount doesn't send it: a tip can't be taken back. Send Tip shows what it
// costs first (showsCost); closing that window keeps this area and its amount.
function SendTipComponent({ location, postId, onClose, className = '' }: SendTipComponentProps) {

    const { postersAddress, rpcClientRef, submitting, submitSendTipHandler } = useAppContext();

    const [presetAmount, setPresetAmount] = useState<string>();
    const [isOther, setIsOther] = useState<boolean>(false);
    const [otherAmount, setOtherAmount] = useState<string>('');
    const [balance, setBalance] = useState<string>();
    const [sending, setSending] = useState<boolean>(false);

    const tipAmount = isOther ? otherAmount : presetAmount ?? '';
    const tipValid = !!tipToBaseUnits(tipAmount);
    const insufficientFunds = tipValid && balance !== undefined && parseFloat(tipAmount) > parseFloat(balance);

    useEffect(() => {
        let ignore = false;
        (async function() {
            const { result } = await rpcClientRef.current!('dna_getBalance', [postersAddress]);
            if (!ignore && result) setBalance(result.balance);
        })();
        return () => { ignore = true; };
    }, [postersAddress, rpcClientRef]);

    const handleChangeOtherAmount = (e: React.ChangeEvent<HTMLInputElement>) => {
        // A comma just typed is a decimal point: some phones' number pads have no other. Elsewhere (a pasted "1,000") it's refused.
        const typed = e.target.value.replace(/,$/, '.');
        if (/^[0-9.]*$/.test(typed)) setOtherAmount(typed);
    };

    const handleSend = async () => {
        setSending(true);
        await submitSendTipHandler(location, postId, tipAmount, onClose);
        setSending(false);
    };

    const renderOption = (label: string, isSelected: boolean, onSelect: () => void) => (
        <button key={label} type="button" role="radio" aria-checked={isSelected} disabled={sending} className={`h-8 cursor-pointer rounded-full border px-3 text-[13px] disabled:cursor-default ${isSelected ? 'border-tip bg-tip/20 text-ink ring-1 ring-tip' : 'border-line-strong text-ink-muted hover:bg-ink/10'}`} onClick={onSelect}>{label}</button>
    );

    return (
        <div className={`cursor-auto text-[13px]/4 text-ink-muted ${className}`} onClick={(e) => e.stopPropagation()}>
            <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="Tip amount in iDNA">
                {presetAmounts.map((amount) => renderOption(amount, !isOther && presetAmount === amount, () => {
                    setPresetAmount(amount);
                    setIsOther(false);
                }))}
                {renderOption('Other', isOther, () => setIsOther(true))}
                {isOther && <input autoFocus aria-label="Other tip amount in iDNA" inputMode="decimal" className="form-field h-8 w-28 text-[15px]" placeholder="0" value={otherAmount} disabled={sending} onChange={handleChangeOtherAmount} />}
            </div>
            <div className="mt-2 flex items-center gap-3">
                <div className="min-w-0 flex-1">
                    <p className="[word-break:break-word]" title={balance && `${balance} iDNA`}>{`Balance: ${balance?.replace(/(\.\d{2})\d+$/, '$1') ?? '…'} iDNA`}</p>
                    {insufficientFunds && <p className="text-danger">This tip will likely fail: your balance is too low.</p>}
                    {tipAmount && !tipValid && <p className="text-danger">A tip is more than 0 iDNA, with up to 18 decimal places.</p>}
                </div>
                <button type="button" className="btn-primary h-8 flex-none px-4 text-[14px]" disabled={!tipValid || submitting || sending} onClick={handleSend}>{sending ? '...' : 'Send Tip'}</button>
            </div>
        </div>
    );
}

export default SendTipComponent;
