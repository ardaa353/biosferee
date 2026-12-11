import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  accountEmailConfig,
  emailFailureDiagnostics,
  renderAccountEmail,
  sendAccountEmail,
} from "./accountEmail";
import { log } from "./logger";
vi.mock("./logger", () => ({ log: { warn: vi.fn() } }));
const input = {
  to: "recipient@example.com",
  name: "Arda",
  language: "tr" as const,
  purpose: "reset" as const,
  code: "01234",
  id: "mail-id",
};
beforeEach(() => {
  vi.clearAllMocks();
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

describe("safe provider diagnostics", () => {
  it("distinguishes rejected IPs from key and permission failures", () => {
    const cases = [
      [
        "We have detected you are using an unrecognised IP address 192.0.2.1. Please whitelist it.",
        "ip_not_authorized",
      ],
      ["Unauthorized IP address", "ip_not_authorized"],
      ["Key not found", "api_key_not_found"],
      ["Invalid API key", "api_key_not_found"],
      ["API key has expired", "api_key_inactive"],
      [
        'Access denied for resource "smtp". The API key does not include the required permission.',
        "api_permission_denied",
      ],
      ["Your SMTP account is not yet activated", "sending_account_inactive"],
      [
        "Your sending platform is currently disabled",
        "sending_account_inactive",
      ],
      ["Sender is not verified", "sender_not_verified"],
      ["Not enough credits", "provider_limit_reached"],
    ];
    for (const [message, expected] of cases)
      expect(
        emailFailureDiagnostics(
          401,
          { code: "unauthorized", message },
          "xkeysib-test",
        ).providerReason,
      ).toBe(expected);
    expect(emailFailureDiagnostics(401, {}, "placeholder").providerReason).toBe(
      "authentication_rejected",
    );
    expect(emailFailureDiagnostics(503, {}, "placeholder").providerReason).toBe(
      "provider_rejected",
    );
  });
  it("identifies SMTP and accidentally quoted values without disclosing credentials", () => {
    expect(emailFailureDiagnostics(401, {}, "xsmtpsib-test").keyFormat).toBe(
      "smtp_key_format",
    );
    expect(emailFailureDiagnostics(401, {}, '"xkeysib-test"').keyFormat).toBe(
      "quoted_value",
    );
    expect(emailFailureDiagnostics(401, {}, "xkeysib-test").keyFormat).toBe(
      "api_key_format",
    );
  });
  it("never logs response messages, addresses, codes or keys", async () => {
    const key = "xkeysib-unit-test-confidential";
    vi.stubEnv("BREVO_API_KEY", key);
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          Response.json(
            {
              code: "unauthorized",
              message: "Key not found " + key + " recipient@example.com 01234",
            },
            { status: 401 },
          ),
        ),
    );
    await expect(sendAccountEmail(input)).rejects.toMatchObject({
      code: "SERVICE_UNAVAILABLE",
    });
    const logged = JSON.stringify(vi.mocked(log.warn).mock.calls);
    expect(logged).toContain("api_key_not_found");
    expect(logged).toContain("diagnosticVersion");
    for (const sensitive of [key, input.to, input.code, "Key not found"])
      expect(logged).not.toContain(sensitive);
    expect(
      emailFailureDiagnostics(401, { code: key, message: "" }, key)
        .providerCode,
    ).toBe("unknown");
  });
  it("handles null, array and invalid successful responses safely", async () => {
    for (const body of [null, [], { messageId: 123 }, {}]) {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(Response.json(body, { status: 201 })),
      );
      await expect(sendAccountEmail(input)).rejects.toMatchObject({
        code: "SERVICE_UNAVAILABLE",
      });
    }
    expect(log.warn).toHaveBeenCalledWith(
      "account email delivery failed",
      expect.objectContaining({
        providerReason: "unexpected_response",
        diagnosticVersion: 2,
      }),
    );
  });
});
