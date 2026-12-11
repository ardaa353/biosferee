import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  accountEmailConfig,
  renderAccountEmail,
  sendAccountEmail,
} from "./accountEmail";
const input = {
  to: "recipient@example.com",
  name: "Arda",
  language: "tr" as const,
  purpose: "reset" as const,
  code: "01234",
  id: "mail-id",
};
beforeEach(() => {
  vi.stubEnv("BREVO_API_KEY", "unit-test-placeholder");
  vi.stubEnv("BREVO_SENDER_EMAIL", "sender@example.com");
  vi.stubEnv("APP_PUBLIC_URL", "https://biosferee.onrender.com");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
describe("branded account emails", () => {
  it("renders both languages and escapes account-provided HTML", () => {
    for (const language of ["tr", "en"] as const) {
      const output = renderAccountEmail({
        ...input,
        language,
        name: '<img src=x onerror="alert(1)">',
        siteUrl: "https://example.com",
      });
      expect(output.htmlContent).toContain('lang="' + language + '"');
      expect(output.htmlContent).toContain("01234");
      expect(output.htmlContent).toContain("&lt;img");
      expect(output.htmlContent).not.toContain("<img src=x");
      expect(output.htmlContent).toContain("max-width:560px");
      expect(output.htmlContent).toContain("#123c30");
      expect(output.htmlContent).not.toContain("unit-test-placeholder");
      expect(output.subject).toContain(
        language === "tr" ? "Şifre" : "Password",
      );
    }
    const notice = renderAccountEmail({
      ...input,
      purpose: "changed",
      siteUrl: "https://example.com",
    });
    expect(notice.htmlContent).not.toContain("01234");
  });
  it("requires server-only credentials and a valid sender", () => {
    vi.stubEnv("BREVO_API_KEY", "");
    expect(accountEmailConfig).toThrow();
    vi.stubEnv("BREVO_API_KEY", "placeholder");
    vi.stubEnv("BREVO_SENDER_EMAIL", "invalid");
    expect(accountEmailConfig).toThrow();
  });
  it("sends the chosen language, sender and idempotency identifier using the REST API", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(
        Response.json({ messageId: "accepted" }, { status: 201 }),
      );
    vi.stubGlobal("fetch", fetch);
    await sendAccountEmail(input);
    const [url, options] = fetch.mock.calls[0];
    expect(url).toBe("https://api.brevo.com/v3/smtp/email");
    expect(options.headers["api-key"]).toBe("unit-test-placeholder");
    const body = JSON.parse(options.body);
    expect(body.sender.email).toBe("sender@example.com");
    expect(body.to[0].email).toBe(input.to);
    expect(body.headers.IdempotencyKey).toBe(input.id);
    expect(body.htmlContent).toContain(input.code);
  });
  it("rejects failed or malformed provider responses", async () => {
    for (const response of [
      Response.json({ code: "unauthorized" }, { status: 401 }),
      Response.json({}, { status: 201 }),
    ]) {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
      await expect(sendAccountEmail(input)).rejects.toMatchObject({
        code: "SERVICE_UNAVAILABLE",
      });
    }
  });
});

it("returns a clear delivery error on a network timeout", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockRejectedValue(new Error("network timeout")),
  );
  await expect(sendAccountEmail(input)).rejects.toMatchObject({
    code: "SERVICE_UNAVAILABLE",
  });
});
