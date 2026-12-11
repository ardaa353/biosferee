import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setAccountLanguage, t } from "./i18n";
import ForgotPasswordPage from "../pages/ForgotPasswordPage";
import { LoginPage } from "../pages/AuthPages";
import AccountSettingsForm from "../components/AccountSettingsForm";
import EmailCodeConfirmation from "../components/EmailCodeConfirmation";
vi.mock("@/providers/trpc", () => {
  const mutation = {
    useMutation: () => ({ isPending: false, mutate: vi.fn() }),
  };
  return {
    trpc: {
      accountSecurity: {
        requestReset: mutation,
        verifyReset: mutation,
        resetPassword: mutation,
        requestSettings: mutation,
        resendSettings: mutation,
        confirmSettings: mutation,
      },
      useUtils: () => ({ biosfere: { auth: { me: { invalidate: vi.fn() } } } }),
    },
  };
});
vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ user: null, login: vi.fn(), register: vi.fn() }),
}));
afterEach(() => {
  setAccountLanguage(null);
  vi.unstubAllGlobals();
});
describe("localized account forms", () => {
  it("offers recovery from login and explains all three identifiers in both languages", () => {
    vi.stubGlobal("window", { location: { search: "" } });
    for (const locale of ["tr", "en"] as const) {
      setAccountLanguage(locale);
      const login = renderToStaticMarkup(
        createElement(MemoryRouter, null, createElement(LoginPage)),
      );
      expect(login).toContain('href="/sifremi-unuttum"');
      expect(login).toContain(
        locale === "tr" ? "Şifreni mi unuttun?" : "Forgot your password?",
      );
      const reset = renderToStaticMarkup(
        createElement(MemoryRouter, null, createElement(ForgotPasswordPage)),
      );
      expect(reset).toContain(
        locale === "tr"
          ? "E-posta, kullanıcı adı veya telefon numarası"
          : "Email, username or phone number",
      );
      expect(reset).toContain(
        locale === "tr" ? "kayıtlı e-posta" : "registered on your account",
      );
      const settings = renderToStaticMarkup(createElement(AccountSettingsForm));
      expect(settings).toContain(
        locale === "tr" ? "Yeni şifreyi tekrar yaz" : "Repeat new password",
      );
      expect(settings).toContain(
        locale === "tr" ? "mevcut e-postanıza" : "your current email address",
      );
      expect(settings.match(/autoComplete="new-password"/g)).toHaveLength(2);
    }
  });
  it("renders a text OTP with one-time-code autofill, masked destination, expiry and resend controls", () => {
    setAccountLanguage("en");
    const html = renderToStaticMarkup(
      createElement(EmailCodeConfirmation, {
        challenge: {
          challengeId: "example",
          destination: "a***@e***.com",
          expiresAt: new Date(Date.now() + 600000).toISOString(),
          resendAfter: 60,
        },
        busy: false,
        onConfirm: vi.fn(),
        onResend: vi.fn(),
        onCancel: vi.fn(),
        action: t("Kodu doğrula ve devam et"),
      }),
    );
    expect(html).toContain('autoComplete="one-time-code"');
    expect(html).toContain('pattern="[0-9]{5}"');
    expect(html).toContain('type="text"');
    expect(html).toContain("a***@e***.com");
    expect(html).toContain("Code expires in");
    expect(html).toContain("Resend (60s)");
    expect(html).toContain("Verify code and continue");
  });
});
