import { useState, type ReactNode } from "react";
import { formNumber } from "../../utils/financialInput";
import { usesNativeDocumentOutput } from "../../hybrid/documentOutput";
import { OutlinedAmountField } from "../OutlinedAmountField";

/** The quote belongs only to this record revision and currency pair. */
export function ErpPostingButton({
  currency, base, disabled, className, testId, children, onPost, onToast,
}: {
  currency: string;
  base: string;
  disabled?: boolean;
  className: string;
  testId?: string;
  children: ReactNode;
  onPost: (rate: number) => Promise<void>;
  onToast: (message: string) => void;
}) {
  const [quote, setQuote] = useState("");
  const foreign = currency !== base;
  const native = usesNativeDocumentOutput();
  const submit = () => {
    if (native || disabled) return;
    const rate = foreign ? formNumber(quote) : 1;
    if (rate === null || rate < 0.0001) {
      onToast("أدخل سعر صرف صالحًا إلى عملة المنشأة قبل الترحيل.");
      return;
    }
    void onPost(rate);
  };
  return (
    <>
      {foreign && !native && (
        <OutlinedAmountField
          label={`سعر صرف ${currency} إلى ${base}`}
          value={quote}
          onChange={setQuote}
          showWords={false}
          compact
        />
      )}
      <button type="button" className={className} data-testid={testId} disabled={native || disabled}
        onClick={submit}>{children}</button>
    </>
  );
}
