import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { ArrowLeft, Check, KeyRound } from "lucide-react";
import { AuthFrame } from "./AuthPages";
import EmailCodeConfirmation, {
  type EmailChallenge,
} from "@/components/EmailCodeConfirmation";
import { Field, buttonClass, inputClass } from "@/components/BioUI";
import { trpc } from "@/providers/trpc";
import { getLocale, t, useLocale } from "@/lib/i18n";
import { errorMessage } from "@/lib/utils";
export default function ForgotPasswordPage() {
  useLocale();
  const [identifier, setIdentifier] = useState("");
  const [challenge, setChallenge] = useState<EmailChallenge>();
  const [token, setToken] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  const utils = trpc.useUtils();
  const request = trpc.accountSecurity.requestReset.useMutation({
    onSuccess: (value) => {
      setChallenge(value);
      setError("");
    },
    onError: (error) => setError(errorMessage(error)),
  });
  const verify = trpc.accountSecurity.verifyReset.useMutation({
    onSuccess: (value) => {
      setToken(value.token);
      setError("");
    },
    onError: (error) => setError(errorMessage(error)),
  });
  const reset = trpc.accountSecurity.resetPassword.useMutation({
    onSuccess: async () => {
      setDone(true);
      setToken("");
      setPassword("");
      setConfirmation("");
      setError("");
      await utils.biosfere.auth.me.invalidate();
    },
    onError: (error) => setError(errorMessage(error)),
  });
  const busy = request.isPending || verify.isPending || reset.isPending;
  const requestCode = (event?: FormEvent) => {
    event?.preventDefault();
    setError("");
    request.mutate({ identifier: identifier.trim(), language: getLocale() });
  };
  const save = (event: FormEvent) => {
    event.preventDefault();
    setError("");
    if (password !== confirmation) {
      setError(t("Şifreler eşleşmiyor."));
      return;
    }
    reset.mutate({
      challengeId: challenge!.challengeId,
      token,
      password,
      passwordConfirmation: confirmation,
      language: getLocale(),
    });
  };
  return (
    <AuthFrame mode="login">
      <div className="mb-7">
        <KeyRound size={27} strokeWidth={1.6} className="mb-4 text-[#51774c]" />
        <h1 className="font-serif text-4xl tracking-[-1px]">
          {t("Şifreni yenile")}
        </h1>
        <p className="mt-3 text-sm leading-6 text-[#50665d]">
          {t("Gözlemlerine yeniden ulaşmak için hesabını e-postayla doğrula.")}
        </p>
      </div>
      {done ? (
        <div className="space-y-5">
          <div className="rounded-2xl border border-[#d4e4cd] bg-[#f0f6eb] p-5">
            <Check className="mb-3 text-[#426e42]" size={30} />
            <h2 className="font-serif text-2xl">{t("Şifren yenilendi")}</h2>
            <p className="mt-2 text-sm leading-6 text-[#50665d]">
              {t(
                "Yeni şifrenle giriş yapabilirsin. Önceki oturumların kapatıldı.",
              )}
            </p>
          </div>
          <Link to="/giris" className={`${buttonClass} w-full`}>
            {t("Giriş yap")}
          </Link>
        </div>
      ) : token ? (
        <form className="space-y-5" onSubmit={save}>
          <Field label={t("Yeni şifre")}>
            <input
              required
              className={inputClass}
              type="password"
              minLength={8}
              maxLength={100}
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              disabled={busy}
            />
          </Field>
          <Field label={t("Yeni şifreyi tekrar yaz")}>
            <input
              required
              className={inputClass}
              type="password"
              minLength={8}
              maxLength={100}
              autoComplete="new-password"
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
              disabled={busy}
            />
          </Field>
          <p className="text-xs text-[#71807e]">
            {t("Şifren en az 8 karakter olmalı.")}
          </p>
          {error && (
            <p role="alert" className="text-sm text-[#8d302a]">
              {t(error)}
            </p>
          )}
          <button className={`${buttonClass} w-full`} disabled={busy}>
            {busy ? t("Kaydediliyor…") : t("Yeni şifreyi kaydet")}
          </button>
          <button
            type="button"
            className="min-h-11 text-sm underline"
            onClick={() => {
              setToken("");
              setChallenge(undefined);
              setPassword("");
              setConfirmation("");
              setError("");
            }}
          >
            {t("İşlemi yeniden başlat")}
          </button>
        </form>
      ) : challenge ? (
        <EmailCodeConfirmation
          key={challenge.challengeId}
          challenge={challenge}
          busy={busy}
          error={error}
          action={t("Kodu doğrula ve devam et")}
          onConfirm={(code) => {
            setError("");
            verify.mutate({ challengeId: challenge.challengeId, code });
          }}
          onResend={() => requestCode()}
          onCancel={() => {
            setChallenge(undefined);
            setError("");
          }}
        />
      ) : (
        <form className="space-y-5" onSubmit={requestCode}>
          <Field label={t("E-posta, kullanıcı adı veya telefon numarası")}>
            <input
              required
              maxLength={320}
              className={inputClass}
              autoComplete="username"
              value={identifier}
              onChange={(event) => setIdentifier(event.target.value)}
              disabled={busy}
            />
          </Field>
          <p className="text-xs leading-6 text-[#71807e]">
            {t(
              "Telefon numaranı yazsan da kod hesabındaki kayıtlı e-posta adresine gönderilir.",
            )}
          </p>
          {error && (
            <p role="alert" className="text-sm text-[#8d302a]">
              {t(error)}
            </p>
          )}
          <button className={`${buttonClass} w-full`} disabled={busy}>
            {busy ? t("Kod gönderiliyor…") : t("Doğrulama kodu gönder")}
          </button>
        </form>
      )}
      {!done && (
        <Link
          to="/giris"
          className="mt-6 inline-flex min-h-11 items-center gap-2 text-sm text-[#50665d]"
        >
          <ArrowLeft size={15} />
          {t("Giriş ekranına dön")}
        </Link>
      )}
    </AuthFrame>
  );
}
