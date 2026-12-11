import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTableName, type SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import type { User } from "../../db/schema";
import { accountSecurityChallenges, sessions } from "../../db/schema";
import { accountEmailConfig, sendAccountEmail } from "./accountEmail";
import { hashPassword, verifyPassword } from "./passwords";
import {
  consumeSecurityLimit,
  findRecoveryUser,
  finishAccountChanges,
  finishRecovery,
  issueChallenge,
  maskEmail,
  phoneCandidates,
  proofHash,
  proofMatches,
  requestAccountChanges,
  verifyRecoveryCode,
} from "./accountSecurity";

const state = vi.hoisted(() => ({
  rows: [] as unknown[][],
  operations: [] as {
    kind: string;
    table: string;
    value?: Record<string, unknown>;
    where?: unknown;
  }[],
  limitRow: { count: 0, expiresAt: new Date(Date.now() + 3600000) },
}));
vi.mock("../queries/connection", async () => {
  const { getTableName } = await import("drizzle-orm");
  type Operation = (typeof state.operations)[number];
  function makeDb(pending?: Operation[]) {
    const record = (op: Operation) => (pending || state.operations).push(op);
    const db = {
      execute: vi.fn(),
      select: () => {
        let table = "";
        const q = {
          from: (value: Parameters<typeof getTableName>[0]) => {
            table = getTableName(value);
            return q;
          },
          where: () => q,
          limit: () => q,
          for: () => q,
          then: (
            resolve: (value: unknown[]) => unknown,
            reject?: (error: unknown) => unknown,
          ) =>
            Promise.resolve(
              table === "account_security_limits"
                ? [state.limitRow]
                : state.rows.shift() || [],
            ).then(resolve, reject),
        };
        return q;
      },
      insert: (table: Parameters<typeof getTableName>[0]) => ({
        values: (value: Record<string, unknown>) => {
          record({ kind: "insert", table: getTableName(table), value });
          return { onDuplicateKeyUpdate: async () => {} };
        },
      }),
      update: (table: Parameters<typeof getTableName>[0]) => ({
        set: (value: Record<string, unknown>) => ({
          where: async (where: unknown) => {
            record({
              kind: "update",
              table: getTableName(table),
              value,
              where,
            });
          },
        }),
      }),
      delete: (table: Parameters<typeof getTableName>[0]) => ({
        where: async (where: unknown) => {
          record({ kind: "delete", table: getTableName(table), where });
        },
      }),
      transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
        const operations: Operation[] = [];
        const value = await fn(makeDb(operations));
        state.operations.push(...operations);
        return value;
      },
    };
    return db;
  }
  return { getDb: () => makeDb() };
});
vi.mock("./accountEmail", () => ({
  accountEmailConfig: vi.fn(),
  sendAccountEmail: vi.fn(),
}));
const user = {
  id: 1,
  email: "arda@example.com",
  firstName: "Arda",
  username: "arda",
  phone: "+90 (555) 123 45 67",
  passwordHash: "old-salt:old-hash",
} as User;
const id = "5a97fd18-723f-42be-8d21-3efb6d593102";
const challenge = (extra: Record<string, unknown> = {}) => ({
  id,
  userId: 1,
  purpose: "reset",
  state: "ready",
  proofHash: proofHash(id, "01234"),
  emailSnapshot: user.email,
  passwordSnapshot: user.passwordHash,
  changes: {},
  attempts: 0,
  expiresAt: new Date(Date.now() + 600000),
  ...extra,
});
const lockRows = (row: ReturnType<typeof challenge>) => {
  state.rows = [[{ userId: row.userId }], [user], [row]];
};
const updates = (table: string) =>
  state.operations.filter((op) => op.kind === "update" && op.table === table);
beforeEach(() => {
  vi.stubEnv(
    "ACCOUNT_CODE_SECRET",
    "unit-test-only-32-character-secret-string",
  );
  state.rows = [];
  state.operations = [];
  state.limitRow = { count: 0, expiresAt: new Date(Date.now() + 3600000) };
  vi.clearAllMocks();
  vi.mocked(sendAccountEmail).mockResolvedValue(undefined);
  vi.mocked(accountEmailConfig).mockReturnValue({
    key: "test",
    email: "sender@example.com",
    name: "BioSfere",
    siteUrl: "https://example.com",
  });
});
describe("account recovery and verified changes", () => {
  it("binds proofs to their challenge and preserves leading zero codes", () => {
    expect(proofMatches(id, "01234", proofHash(id, "01234"))).toBe(true);
    expect(proofMatches(id, "1234", proofHash(id, "01234"))).toBe(false);
    expect(proofMatches("other", "01234", proofHash(id, "01234"))).toBe(false);
    expect(proofMatches(id, "01234", "bad")).toBe(false);
    expect(maskEmail(user.email)).toBe("a***@e***.com");
    expect(phoneCandidates("+90 (555) 123 45 67")).toEqual(
      expect.arrayContaining([
        "5551234567",
        "05551234567",
        "905551234567",
        "00905551234567",
      ]),
    );
    expect(phoneCandidates("arda")).toEqual([]);
  });
  it("finds the registered account by username/email/phone and rejects ambiguous phone numbers", async () => {
    for (const input of ["ARDA", "ARDA@EXAMPLE.COM"]) {
      state.rows = [[user]];
      expect(await findRecoveryUser(input)).toEqual(user);
    }
    state.rows = [[], [user]];
    expect(await findRecoveryUser("0555 123 45 67")).toEqual(user);
    state.rows = [[], [user, { ...user, id: 2 }]];
    await expect(findRecoveryUser("05551234567")).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    state.rows = [[]];
    await expect(findRecoveryUser("missing")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
  it("stores a hashed five-digit code then mails the existing registered address without changing the user", async () => {
    state.rows = [[user], [user]];
    const response = await issueChallenge(user, "reset", {}, "en");
    const sent = vi.mocked(sendAccountEmail).mock.calls[0][0];
    expect(sent.to).toBe(user.email);
    expect(sent.code).toMatch(/^\d{5}$/);
    expect(sent.language).toBe("en");
    const saved = state.operations.find(
      (op) =>
        op.table === "account_security_challenges" && op.kind === "insert",
    )!.value!;
    expect(saved.proofHash).toBe(proofHash(response.challengeId, sent.code!));
    expect(saved).not.toHaveProperty("code");
    expect(Date.parse(response.expiresAt) - Date.now()).toBeGreaterThan(599000);
    expect(updates("users")).toEqual([]);
  });
  it("stores only the password hash for pending settings and sends the code to the current email", async () => {
    state.rows = [[user], [], [user], [user]];
    await requestAccountChanges(
      1,
      { email: "new@example.com", password: "new-password" },
      "tr",
    );
    const changes = state.operations.find(
      (op) =>
        op.table === "account_security_challenges" && op.kind === "insert",
    )!.value!.changes as { email: string; passwordHash: string };
    expect(changes.email).toBe("new@example.com");
    expect(await verifyPassword("new-password", changes.passwordHash)).toBe(
      true,
    );
    expect(JSON.stringify(changes)).not.toContain("new-password");
    expect(updates("users")).toEqual([]);
    expect(vi.mocked(sendAccountEmail).mock.calls[0][0].to).toBe(user.email);
  });
  it("cleans up an unsent code and never activates it on provider failure", async () => {
    state.rows = [[user]];
    vi.mocked(sendAccountEmail).mockRejectedValue(
      new Error("provider offline"),
    );
    await expect(issueChallenge(user, "reset", {}, "tr")).rejects.toThrow(
      "provider offline",
    );
    expect(updates("account_security_challenges")).toEqual([]);
    expect(
      state.operations.some(
        (op) =>
          op.kind === "delete" && op.table === "account_security_challenges",
      ),
    ).toBe(true);
  });
  it("commits a failed-code attempt even when the API returns an error", async () => {
    lockRows(challenge({ attempts: 3 }));
    await expect(verifyRecoveryCode(id, "99999")).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    expect(updates("account_security_challenges")[0].value).toEqual({
      attempts: 4,
    });
    expect(updates("users")).toEqual([]);
  });
  it("rejects expired, exhausted, used and account-stale challenges", async () => {
    for (const extra of [
      { expiresAt: new Date(0) },
      { attempts: 5 },
      { state: "used" },
      { emailSnapshot: "old@example.com" },
      { passwordSnapshot: "replaced" },
    ]) {
      state.operations = [];
      lockRows(challenge(extra));
      await expect(verifyRecoveryCode(id, "01234")).rejects.toMatchObject({
        code: "BAD_REQUEST",
      });
      expect(state.operations).toEqual([]);
    }
  });
  it("exchanges the valid code for a one-use strong token and no longer accepts the numeric code", async () => {
    lockRows(challenge());
    const result = await verifyRecoveryCode(id, "01234");
    expect(result.token).toMatch(/^[a-f0-9]{64}$/);
    const saved = updates("account_security_challenges")[0].value!;
    expect(saved.state).toBe("verified");
    expect(saved.proofHash).toBe(proofHash(id, result.token));
    state.operations = [];
    lockRows(challenge(saved));
    await expect(verifyRecoveryCode(id, "01234")).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
    expect(state.operations).toEqual([]);
  });
  it("resets the password using the verified token and invalidates all sessions and challenges", async () => {
    const token = "a".repeat(64);
    lockRows(challenge({ state: "verified", proofHash: proofHash(id, token) }));
    await finishRecovery(id, token, "replacement-password", "en");
    expect(
      await verifyPassword(
        "replacement-password",
        updates("users")[0].value!.passwordHash as string,
      ),
    ).toBe(true);
    expect(
      state.operations
        .filter((op) => op.kind === "delete")
        .map((op) => op.table),
    ).toEqual([
      getTableName(sessions),
      getTableName(accountSecurityChallenges),
    ]);
    expect(sendAccountEmail).toHaveBeenCalledWith(
      expect.objectContaining({ purpose: "changed", to: user.email }),
    );
  });
  it("does not allow another signed-in user to confirm an account's settings", async () => {
    state.rows = [[{ userId: 1 }]];
    await expect(
      finishAccountChanges(2, id, "01234", "session", "tr"),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(state.operations).toEqual([]);
  });
  it("atomically saves confirmed changes and invalidates other devices while preserving the current token", async () => {
    const changes = {
      email: "new@example.com",
      phone: "05550000000",
      passwordHash: "new-hash",
    };
    lockRows(challenge({ purpose: "settings", changes }));
    state.rows.push([]);
    await finishAccountChanges(1, id, "01234", "keep-current-session", "tr");
    expect(updates("users")[0].value).toEqual(changes);
    const sessionDeletion = state.operations.find(
      (op) => op.kind === "delete" && op.table === "sessions",
    )!;
    const query = new MySqlDialect().sqlToQuery(sessionDeletion.where as SQL);
    expect(query.params).toContain("keep-current-session");
    expect(query.sql).toContain("<>");
  });
  it("leaves user data untouched on wrong settings code or conflicting email", async () => {
    lockRows(
      challenge({ purpose: "settings", changes: { phone: "05550000000" } }),
    );
    await expect(
      finishAccountChanges(1, id, "99999", undefined, "tr"),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(updates("users")).toEqual([]);
    state.operations = [];
    lockRows(
      challenge({
        purpose: "settings",
        changes: { email: "taken@example.com" },
      }),
    );
    state.rows.push([{ id: 2 }]);
    await expect(
      finishAccountChanges(1, id, "01234", undefined, "tr"),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(updates("users")).toEqual([]);
  });
  it("enforces persisted rate limits and resets an expired window", async () => {
    state.limitRow = { count: 5, expiresAt: new Date(Date.now() + 60000) };
    await expect(
      consumeSecurityLimit("user", 5, 3600000),
    ).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    expect(updates("account_security_limits")).toEqual([]);
    state.limitRow = { count: 5, expiresAt: new Date(0) };
    await consumeSecurityLimit("user", 5, 3600000);
    expect(updates("account_security_limits")[0].value!.count).toBe(1);
  });
  it("rejects missing server secrets before generating any code", async () => {
    vi.stubEnv("ACCOUNT_CODE_SECRET", "");
    await expect(issueChallenge(user, "reset", {}, "tr")).rejects.toMatchObject(
      { code: "PRECONDITION_FAILED" },
    );
    expect(sendAccountEmail).not.toHaveBeenCalled();
    expect(state.operations).toEqual([]);
  });
  it("preserves the existing salt:key password format", async () => {
    const hash = await hashPassword("original-password");
    expect(hash).toMatch(/^[a-f0-9]{32}:[a-f0-9]{128}$/);
    expect(await verifyPassword("original-password", hash)).toBe(true);
    expect(await verifyPassword("wrong", hash)).toBe(false);
  });
});
