import { TRPCError } from "@trpc/server";
import { SITE_URL } from "./seo";
import { log } from "./logger";
export type MailLanguage = "tr" | "en";
const escapeHtml = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ]!,
  );
export function accountEmailConfig() {
  const key = process.env.BREVO_API_KEY?.trim();
  const email = process.env.BREVO_SENDER_EMAIL?.trim();
  if (!key || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        "E-posta gönderimi henüz yapılandırılmamış. Site yöneticisine başvurun.",
    });
  const url = new URL(process.env.APP_PUBLIC_URL || SITE_URL);
  if (url.protocol !== "https:")
    throw new Error("APP_PUBLIC_URL must use HTTPS");
  return {
    key,
    email,
    name: process.env.BREVO_SENDER_NAME?.trim() || "BioSfere",
    siteUrl: url.origin,
  };
}
export function renderAccountEmail(input: {
  language: MailLanguage;
  purpose: "reset" | "settings" | "changed";
  name: string;
  code?: string;
  siteUrl: string;
}) {
  const en = input.language === "en";
  const reset = input.purpose === "reset";
  const changed = input.purpose === "changed";
  const title = changed
    ? en
      ? "Your account has been updated"
      : "Hesabınız güncellendi"
    : reset
      ? en
        ? "A fresh start for your account"
        : "Hesabınız için yeni bir başlangıç"
      : en
        ? "Confirm your account changes"
        : "Hesap değişikliklerinizi onaylayın";
  const subject = changed
    ? en
      ? "BioSfere · Account updated"
      : "BioSfere · Hesabınız güncellendi"
    : reset
      ? en
        ? "BioSfere · Password reset code"
        : "BioSfere · Şifre yenileme kodunuz"
      : en
        ? "BioSfere · Account confirmation code"
        : "BioSfere · Hesap onay kodunuz";
  const intro = changed
    ? en
      ? "Your requested account changes have been saved. If you did not make this change, reset your password and contact the site administrator."
      : "Talep ettiğiniz hesap değişiklikleri kaydedildi. Bu işlemi siz yapmadıysanız şifrenizi yenileyip site yöneticisine başvurun."
    : reset
      ? en
        ? "Use the code below to continue resetting your password."
        : "Şifrenizi yenilemeye devam etmek için aşağıdaki doğrulama kodunu kullanın."
      : en
        ? "Use the code below to save your requested email, phone number or password changes."
        : "Talep ettiğiniz e-posta, telefon veya şifre değişikliklerini kaydetmek için aşağıdaki kodu kullanın.";
  const expiry = en
    ? "Valid for 10 minutes · One-time use"
    : "10 dakika geçerli · Tek kullanımlık";
  const warning = en
    ? "Keep this code private. If you did not request it, you can ignore this email. Your account will remain as it is."
    : "Bu kodu gizli tutun. İşlemi siz başlatmadıysanız bu e-postayı dikkate almayabilirsiniz. Hesabınız mevcut hâliyle kalır.";
  const brandLine = en
    ? "A shared record of the living world"
    : "Yaşayan dünyanın ortak kaydı";
  const heading = en ? "ACCOUNT SECURITY" : "HESAP GÜVENLİĞİ";
  const codeBlock = changed
    ? ""
    : `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:28px 0;border:1px solid #d5e3d2;border-radius:16px;background:#f0f6eb"><tr><td align="center" style="padding:25px 12px 12px;font:600 12px Arial,sans-serif;letter-spacing:2px;color:#53744e">${en ? "YOUR VERIFICATION CODE" : "DOĞRULAMA KODUNUZ"}</td></tr><tr><td align="center" style="padding:0 8px 14px;font:700 42px 'Courier New',monospace;letter-spacing:8px;color:#123c30;white-space:nowrap">${escapeHtml(input.code || "")}</td></tr><tr><td align="center" style="padding:0 12px 24px;font:12px Arial,sans-serif;color:#60715e">${expiry}</td></tr></table>`;
  const htmlContent = `<!doctype html><html lang="${input.language}"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(subject)}</title></head><body style="margin:0;padding:0;background:#edf2ec;color:#123c30"><div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(title)}</div><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#edf2ec"><tr><td align="center" style="padding:36px 14px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#ffffff;border:1px solid #dbe5d8;border-radius:22px;overflow:hidden"><tr><td style="padding:32px 30px;background:#123c30"><div style="font:700 31px Georgia,serif;letter-spacing:-1px;color:#f4f8ed">Bio<span style="color:#c2dda9">Sfere</span></div><div style="margin-top:8px;font:12px Arial,sans-serif;letter-spacing:1px;color:#c9dac2">${brandLine}</div></td></tr><tr><td style="padding:32px 30px"><p style="margin:0 0 14px;font:600 10px Arial,sans-serif;letter-spacing:2px;color:#6b865a">${heading}</p><h1 style="margin:0 0 24px;font:normal 30px/1.2 Georgia,serif;color:#123c30">${escapeHtml(title)}</h1><p style="margin:0 0 12px;font:15px/1.7 Arial,sans-serif;color:#4d6454">${en ? "Hello" : "Merhaba"} ${escapeHtml(input.name)},</p><p style="margin:0;font:15px/1.7 Arial,sans-serif;color:#4d6454">${escapeHtml(intro)}</p>${codeBlock}${changed ? "" : `<p style="margin:0 0 26px;font:12px/1.8 Arial,sans-serif;color:#74806f">${warning}</p>`}<table role="presentation" cellspacing="0" cellpadding="0"><tr><td style="border-radius:24px;background:#e3edda"><a href="${escapeHtml(input.siteUrl)}" style="display:inline-block;padding:13px 22px;font:600 13px Arial,sans-serif;color:#315939;text-decoration:none">${en ? "Return to BioSfere" : "BioSfere’ye dön"} &rarr;</a></td></tr></table></td></tr><tr><td style="padding:20px 30px;border-top:1px solid #edf1e9;background:#fafcf7;font:11px/1.8 Arial,sans-serif;color:#7a8873">${en ? "This email was generated by an account action on BioSfere." : "Bu e-posta BioSfere üzerindeki bir hesap işlemi için oluşturuldu."}</td></tr></table></td></tr></table></body></html>`;
  return { subject, htmlContent };
}
export async function sendAccountEmail(input: {
  to: string;
  name: string;
  language: MailLanguage;
  purpose: "reset" | "settings" | "changed";
  code?: string;
  id: string;
}) {
  const config = accountEmailConfig();
  const content = renderAccountEmail({ ...input, siteUrl: config.siteUrl });
  const response = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      "api-key": config.key,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      sender: { email: config.email, name: config.name },
      to: [{ email: input.to, name: input.name }],
      ...content,
      headers: { IdempotencyKey: input.id },
      tags: ["biosfere-account"],
    }),
    signal: AbortSignal.timeout(15000),
    redirect: "error",
  }).catch(() => {
    log.warn("account email provider unreachable");
    throw new TRPCError({
      code: "SERVICE_UNAVAILABLE",
      message:
        "Doğrulama e-postası gönderilemedi. Biraz sonra yeniden deneyin.",
    });
  });
  const result = (await response.json().catch(() => ({}))) as {
    messageId?: string;
    code?: string;
  };
  if (!response.ok || !result.messageId) {
    log.warn("account email delivery failed", {
      status: response.status,
      providerCode: result.code,
    });
    throw new TRPCError({
      code: "SERVICE_UNAVAILABLE",
      message:
        "Doğrulama e-postası gönderilemedi. Biraz sonra yeniden deneyin.",
    });
  }
}
