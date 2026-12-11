import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  accountSecurityRouter,
  confirmSettingsProcedure,
} from "./accountSecurityRouter";
import { createRouter } from "./middleware";
import {
  findRecoveryUser,
  finishAccountChanges,
  finishRecovery,
  issueChallenge,
  limitSecurityRequest,
  requestAccountChanges,
  verifyRecoveryCode,
} from "./lib/accountSecurity";
vi.mock("./lib/accountSecurity", () => ({
  findRecoveryUser: vi.fn(),
  finishAccountChanges: vi.fn(),
  finishRecovery: vi.fn(),
  issueChallenge: vi.fn(),
  limitSecurityRequest: vi.fn(),
  requestAccountChanges: vi.fn(),
  resendAccountChanges: vi.fn(),
  verifyRecoveryCode: vi.fn(),
}));
const id = "5a97fd18-723f-42be-8d21-3efb6d593102";
const caller = (user?: { id: number }) =>
  accountSecurityRouter.createCaller({
    req: new Request("https://example.com", {
      headers: { authorization: "Bearer active-session" },
    }),
    resHeaders: new Headers(),
    user,
  } as never);
beforeEach(() => vi.clearAllMocks());
describe("account security API boundary", () => {
  it("requires sign-in for all account-setting changes", async () => {
    await expect(
      caller().requestSettings({ phone: "05551234567" }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(
      caller().resendSettings({ challengeId: id }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(
      caller().confirmSettings({ challengeId: id, code: "01234" }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(requestAccountChanges).not.toHaveBeenCalled();
    expect(finishAccountChanges).not.toHaveBeenCalled();
  });
  it("routes recovery to the registered account and preserves the selected email language", async () => {
    vi.mocked(findRecoveryUser).mockResolvedValue({
      id: 1,
      email: "registered@example.com",
    } as never);
    await caller().requestReset({ identifier: "  arda  ", language: "en" });
    expect(limitSecurityRequest).toHaveBeenCalledOnce();
    expect(findRecoveryUser).toHaveBeenCalledWith("arda");
    expect(issueChallenge).toHaveBeenCalledWith(
      expect.objectContaining({ email: "registered@example.com" }),
      "reset",
      {},
      "en",
    );
  });
  it("preserves leading zero codes and rejects malformed codes before any service call", async () => {
    await caller().verifyReset({ challengeId: id, code: "01234" });
    expect(verifyRecoveryCode).toHaveBeenCalledWith(id, "01234");
    vi.clearAllMocks();
    await expect(
      caller().verifyReset({ challengeId: id, code: "1234" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(verifyRecoveryCode).not.toHaveBeenCalled();
  });
  it("rejects password mismatch and missing reset proof", async () => {
    await expect(
      caller().resetPassword({
        challengeId: id,
        token: "a".repeat(64),
        password: "password-a",
        passwordConfirmation: "password-b",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      caller().resetPassword({
        challengeId: id,
        token: "01234",
        password: "password-a",
        passwordConfirmation: "password-a",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(finishRecovery).not.toHaveBeenCalled();
  });
  it("makes the legacy updateSettings alias require a valid confirmation payload", async () => {
    const legacy = createRouter({
      updateSettings: confirmSettingsProcedure,
    }).createCaller({
      req: new Request("https://example.com"),
      resHeaders: new Headers(),
      user: { id: 1 },
    } as never);
    await expect(
      legacy.updateSettings({
        email: "new@example.com",
        password: "bypass-password",
      } as never),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(finishAccountChanges).not.toHaveBeenCalled();
    await caller({ id: 1 }).confirmSettings({
      challengeId: id,
      code: "01234",
      language: "en",
    });
    expect(finishAccountChanges).toHaveBeenCalledWith(
      1,
      id,
      "01234",
      "active-session",
      "en",
    );
  });
});
