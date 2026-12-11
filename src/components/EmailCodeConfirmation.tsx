import { useEffect, useState, type FormEvent } from "react";
import { MailCheck, ArrowLeft, RotateCw } from "lucide-react";
import { t, useLocale } from "@/lib/i18n";
import { buttonClass, inputClass, secondaryButton, Field } from "./BioUI";
export type EmailChallenge = {
  challengeId: string;
  destination: string;
  expiresAt: string;
  resendAfter: number;
};
export default function EmailCodeConfirmation({
  challenge,
  busy,
  error,
  onConfirm,
  onResend,
  onCancel,
  action,
}: {
  challenge: EmailChallenge;
  busy: boolean;
  error?: string;
  onConfirm: (code: string) => void;
  onResend: () => void;
  onCancel: () => void;
  action: string;
}) {
  useLocale();
  const [code, setCode] = useState("");
  const [clock, setClock] = useState(() => Date.now());
  const [retryAt] = useState(() => Date.now() + challenge.resendAfter * 1000);
  useEffect(() => {
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const remaining = Math.max(
    0,
    Math.ceil((Date.parse(challenge.expiresAt) - clock) / 1000),
  );
  const retryIn = Math.max(0, Math.ceil((retryAt - clock) / 1000));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onConfirm(code);
  };
  return (
    <form onSubmit={submit} className="space-y-5">
      <div className="rounded-2xl border border-[#d4e4cd] bg-[#f0f6eb] p-5">
        <MailCheck size={25} strokeWidth={1.6} className="text-[#426e42]" />
        <h3 className="mt-3 font-serif text-2xl">
          {t("E-postanı kontrol et")}
        </h3>
        <p className="mt-2 break-words text-sm leading-6 text-[#50665d]">
          {t("5 haneli kod {0} adresine gönderildi.", [challenge.destination])}
        </p>
        <p className="mt-2 text-xs text-[#71807e]">
          {t("Gelen kutunu ve spam klasörünü kontrol et.")}
        </p>
      </div>
      <Field label={t("5 haneli doğrulama kodu")}>
        <input
          autoFocus
          required
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{5}"
          maxLength={5}
          minLength={5}
          aria-describedby="code-expiry"
          className={`${inputClass} text-center font-mono !text-3xl tracking-[.35em]`}
          value={code}
          onChange={(event) =>
            setCode(event.target.value.replace(/\D/g, "").slice(0, 5))
          }
          disabled={busy}
        />
      </Field>
      <p id="code-expiry" className="text-xs text-[#71807e]">
        {remaining
          ? t("Kodun kalan süresi {0}:{1}", [
              Math.floor(remaining / 60),
              String(remaining % 60).padStart(2, "0"),
            ])
          : t("Kodun süresi doldu. Yeni bir kod isteyin.")}
      </p>
      {error && (
        <p
          role="alert"
          className="rounded-lg bg-[#a63f36]/5 p-3 text-sm text-[#8d302a]"
        >
          {t(error)}
        </p>
      )}
      <button
        className={`${buttonClass} w-full`}
        disabled={busy || remaining === 0 || code.length !== 5}
      >
        {busy ? t("Doğrulanıyor…") : action}
      </button>
      <div className="flex flex-wrap justify-between gap-3">
        <button
          type="button"
          className={secondaryButton}
          onClick={onResend}
          disabled={busy || retryIn > 0}
        >
          <RotateCw size={14} />
          {retryIn
            ? t("Tekrar gönder ({0} sn)", [retryIn])
            : t("Yeni kod gönder")}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={busy}
          className="inline-flex min-h-11 items-center gap-1.5 text-sm text-[#50665d]"
        >
          <ArrowLeft size={14} />
          {t("Geri dön")}
        </button>
      </div>
    </form>
  );
}
