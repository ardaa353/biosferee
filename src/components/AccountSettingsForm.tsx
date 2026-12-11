import { useState, type FormEvent } from "react";
import { Check, Settings } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { getLocale, t, useLocale } from "@/lib/i18n";
import { errorMessage } from "@/lib/utils";
import { Field, buttonClass, inputClass } from "./BioUI";
import EmailCodeConfirmation, {
  type EmailChallenge,
} from "./EmailCodeConfirmation";
export default function AccountSettingsForm() {
  useLocale();
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [challenge, setChallenge] = useState<EmailChallenge>();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const utils = trpc.useUtils();
  const request = trpc.accountSecurity.requestSettings.useMutation({
    onSuccess: (value) => {
      setChallenge(value);
      setPassword("");
      setConfirmation("");
      setError("");
    },
    onError: (error) => setError(errorMessage(error)),
  });
  const resend = trpc.accountSecurity.resendSettings.useMutation({
    onSuccess: (value) => {
      setChallenge(value);
      setError("");
    },
    onError: (error) => setError(errorMessage(error)),
  });
  const confirm = trpc.accountSecurity.confirmSettings.useMutation({
    onSuccess: async () => {
      setChallenge(undefined);
      setEmail("");
      setPhone("");
      setPassword("");
      setConfirmation("");
      setError("");
      setMessage(t("Hesap değişikliklerin doğrulandı ve kaydedildi."));
      await utils.biosfere.auth.me.invalidate();
    },
    onError: (error) => setError(errorMessage(error)),
  });
  const busy = request.isPending || resend.isPending || confirm.isPending;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError("");
    setMessage("");
    if (password !== confirmation) {
      setError(t("Şifreler eşleşmiyor."));
      return;
    }
    const changes = {
      ...(email.trim() ? { email: email.trim() } : {}),
      ...(phone.trim() ? { phone: phone.trim() } : {}),
      ...(password ? { password } : {}),
    };
    if (!Object.keys(changes).length) {
      setError(t("Değiştirmek istediğiniz en az bir alanı doldurun."));
      return;
    }
    request.mutate({ ...changes, language: getLocale() });
  };
  return (
    <section className="mt-8 rounded-xl border border-[#09352e]/15 bg-white p-6 shadow-sm sm:p-8">
      <div className="mb-6 flex items-center gap-3 border-b border-[#09352e]/10 pb-4">
        <Settings className="text-[#007f24]" size={24} />
        <h2 className="font-serif text-2xl">{t("Kişisel Bilgiler")}</h2>
      </div>
      {challenge ? (
        <EmailCodeConfirmation
          key={challenge.challengeId}
          challenge={challenge}
          busy={busy}
          error={error}
          action={t("Kodu doğrula ve değişiklikleri kaydet")}
          onConfirm={(code) => {
            setError("");
            confirm.mutate({
              challengeId: challenge.challengeId,
              code,
              language: getLocale(),
            });
          }}
          onResend={() => {
            setError("");
            resend.mutate({
              challengeId: challenge.challengeId,
              language: getLocale(),
            });
          }}
          onCancel={() => {
            setChallenge(undefined);
            setError("");
            setPassword("");
            setConfirmation("");
          }}
        />
      ) : (
        <form onSubmit={submit} className="space-y-6">
          <p className="text-sm leading-6 text-[#5f7169]">
            {t(
              "Yalnızca değiştirmek istediğiniz alanları doldurun. Kaydettiğinizde mevcut e-postanıza 5 haneli onay kodu gönderilir.",
            )}
          </p>
          <div className="grid gap-6 sm:grid-cols-2">
            <Field label={t("Yeni E-posta Adresi")}>
              <input
                type="email"
                className={inputClass}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                maxLength={320}
                autoComplete="email"
                disabled={busy}
              />
            </Field>
            <Field label={t("Yeni Telefon Numarası")}>
              <input
                type="tel"
                className={inputClass}
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                minLength={10}
                maxLength={30}
                autoComplete="tel"
                disabled={busy}
              />
            </Field>
            <Field label={t("Yeni şifre")}>
              <input
                type="password"
                className={inputClass}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                minLength={8}
                maxLength={100}
                autoComplete="new-password"
                disabled={busy}
              />
            </Field>
            <Field label={t("Yeni şifreyi tekrar yaz")}>
              <input
                type="password"
                className={inputClass}
                value={confirmation}
                onChange={(event) => setConfirmation(event.target.value)}
                minLength={8}
                maxLength={100}
                required={Boolean(password)}
                autoComplete="new-password"
                disabled={busy}
              />
            </Field>
          </div>
          {error && (
            <p
              role="alert"
              className="rounded-lg bg-[#a63f36]/5 p-3 text-sm text-[#8d302a]"
            >
              {t(error)}
            </p>
          )}
          {message && (
            <p
              role="status"
              className="rounded-lg bg-[#85c093]/10 p-3 text-sm text-[#007f24]"
            >
              {t(message)}
            </p>
          )}
          <div className="flex justify-end border-t border-[#09352e]/10 pt-5">
            <button type="submit" className={buttonClass} disabled={busy}>
              <Check size={16} />
              {busy ? t("Kod gönderiliyor…") : t("Değişiklikleri Kaydet")}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
