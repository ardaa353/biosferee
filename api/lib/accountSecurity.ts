import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { and, eq, inArray, lt, ne, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import {
  accountSecurityChallenges as challenges,
  accountSecurityLimits as limits,
  sessions,
  users,
  type User,
} from "../../db/schema";
import type { PendingAccountChanges } from "../../contracts/accountSecurity";
import { getDb } from "../queries/connection";
import {
  accountEmailConfig,
  sendAccountEmail,
  type MailLanguage,
} from "./accountEmail";
import { hashPassword } from "./passwords";
import { log } from "./logger";

const CODE_LIFETIME = 10 * 60_000;
let ready: Promise<void> | undefined;
export function prepareAccountSecurity() {
  if (!ready)
    ready = (async () => {
      const db = getDb();
      await db.execute(
        sql.raw(
          "CREATE TABLE IF NOT EXISTS account_security_challenges (id varchar(36) PRIMARY KEY, user_id bigint unsigned NOT NULL, purpose varchar(12) NOT NULL, state varchar(12) NOT NULL, proof_hash varchar(64) NOT NULL, email_snapshot varchar(320) NOT NULL, password_snapshot varchar(255) NOT NULL, changes JSON NOT NULL, attempts int NOT NULL DEFAULT 0, expires_at timestamp NOT NULL, created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX security_challenge_user_idx(user_id), INDEX security_challenge_expiry_idx(expires_at), CONSTRAINT security_challenge_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE) ENGINE=InnoDB",
        ),
      );
      await db.execute(
        sql.raw(
          "CREATE TABLE IF NOT EXISTS account_security_limits (limit_key varchar(64) PRIMARY KEY, `count` int NOT NULL, expires_at timestamp NOT NULL, INDEX security_limit_expiry_idx(expires_at)) ENGINE=InnoDB",
        ),
      );
    })().catch((error) => {
      ready = undefined;
      throw error;
    });
  return ready;
}
function secret() {
  const value = process.env.ACCOUNT_CODE_SECRET?.trim();
  if (!value || value.length < 32)
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "E-posta doğrulama ayarları eksik. Site yöneticisine başvurun.",
    });
  return value;
}
export function proofHash(id: string, value: string) {
  return createHmac("sha256", secret())
    .update(id + "\0" + value)
    .digest("hex");
}
export function proofMatches(id: string, value: string, stored: string) {
  const actual = Buffer.from(stored, "hex");
  const expected = Buffer.from(proofHash(id, value), "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
export function maskEmail(email: string) {
  const [local, domain = ""] = email.split("@");
  const suffix = domain.includes(".")
    ? domain.slice(domain.lastIndexOf("."))
    : "";
  return local.slice(0, 1) + "***@" + domain.slice(0, 1) + "***" + suffix;
}
export function phoneCandidates(identifier: string) {
  if (!/^[+\d\s().-]+$/.test(identifier)) return [];
  const digits = identifier.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) return [];
  const national = digits.replace(
    /^0090(?=\d{10}$)|^90(?=\d{10}$)|^0(?=\d{10}$)/,
    "",
  );
  const variants = new Set([digits, digits.replace(/^00/, "")]);
  if (national.length === 10)
    for (const prefix of ["", "0", "90", "0090"])
      variants.add(prefix + national);
  return [...variants];
}
type LimitReservation = { key: string; expiresAt: Date };
function rateLimitDetails(name: string, seconds: number) {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  if (name.startsWith("send:cooldown:"))
    return {
      scope: "send_cooldown",
      message: `Yeni kod istemek için ${seconds} saniye bekleyin.`,
    };
  if (name.startsWith("send:accepted:v2:user:"))
    return {
      scope: "send_account_hour",
      message: `Bu hesap için saatlik kod gönderme sınırına ulaşıldı. ${minutes} dakika sonra yeniden deneyin.`,
    };
  if (name === "send:global")
    return {
      scope: "send_daily_budget",
      message: `Günlük e-posta gönderim sınırına ulaşıldı. ${minutes} dakika sonra yeniden deneyin.`,
    };
  if (name.startsWith("requests:ip:"))
    return {
      scope: "request_ip",
      message: `Kısa sürede çok fazla istek gönderildi. ${minutes} dakika sonra yeniden deneyin.`,
    };
  if (name === "requests:global")
    return {
      scope: "request_global",
      message: `Doğrulama servisi geçici olarak yoğun. ${minutes} dakika sonra yeniden deneyin.`,
    };
  return {
    scope: "other",
    message: "Çok fazla deneme yapıldı. Lütfen daha sonra yeniden deneyin.",
  };
}
export async function consumeSecurityLimit(
  name: string,
  maximum: number,
  windowMs: number,
): Promise<LimitReservation> {
  const db = getDb();
  const key = createHash("sha256").update(name).digest("hex");
  const now = new Date();
  // The SQL column uses second precision. Keep the reservation identical to
  // the stored value so releasing an old reservation cannot affect a new window.
  const expiresAt = new Date(
    Math.floor(
      (windowMs === 86400000
        ? Math.floor(now.getTime() / windowMs) * windowMs + windowMs
        : now.getTime() + windowMs) / 1000,
    ) * 1000,
  );
  const result = await db.transaction(async (tx) => {
    await tx
      .insert(limits)
      .values({ key, count: 0, expiresAt })
      .onDuplicateKeyUpdate({ set: { key } });
    const [row] = await tx
      .select()
      .from(limits)
      .where(eq(limits.key, key))
      .for("update");
    const expired = row.expiresAt <= now;
    const count = expired ? 0 : row.count;
    const windowEnd = expired ? expiresAt : row.expiresAt;
    if (count >= maximum) return { allowed: false, expiresAt: windowEnd };
    await tx
      .update(limits)
      .set({ count: count + 1, expiresAt: windowEnd })
      .where(eq(limits.key, key));
    return { allowed: true, expiresAt: windowEnd };
  });
  if (!result.allowed) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((result.expiresAt.getTime() - Date.now()) / 1000),
    );
    const details = rateLimitDetails(name, retryAfterSeconds);
    // No account identifier, IP address, code, or key is recorded here.
    log.warn("account security rate limit", {
      scope: details.scope,
      retryAfterSeconds,
    });
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message: details.message,
    });
  }
  return { key, expiresAt: result.expiresAt };
}
async function releaseSendReservation(reservation: LimitReservation) {
  await getDb()
    .update(limits)
    .set({ count: sql`greatest(${limits.count} - 1, 0)` })
    .where(
      and(
        eq(limits.key, reservation.key),
        eq(limits.expiresAt, reservation.expiresAt),
      ),
    );
}
export async function limitSecurityRequest(request: Request) {
  await prepareAccountSecurity();
  // The per-account and per-challenge limits remain effective independently
  // of client-address headers supplied by the deployment's reverse proxy.
  await consumeSecurityLimit("requests:global", 1000, 3600000);
  const address =
    request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() ||
    "unattributed";
  await consumeSecurityLimit(
    "requests:ip:" + address.slice(0, 100),
    60,
    600000,
  );
  await getDb().delete(limits).where(lt(limits.expiresAt, new Date()));
  await getDb()
    .delete(challenges)
    .where(lt(challenges.expiresAt, new Date(Date.now() - 3600000)));
}
export async function findRecoveryUser(identifier: string): Promise<User> {
  const db = getDb();
  const normalized = identifier.trim().toLowerCase();
  const [direct] = await db
    .select()
    .from(users)
    .where(
      normalized.includes("@")
        ? eq(users.email, normalized)
        : eq(users.username, normalized),
    )
    .limit(1);
  if (direct) return direct;
  const variants = phoneCandidates(identifier);
  if (variants.length) {
    const compact = sql<string>`replace(replace(replace(replace(replace(replace(replace(${users.phone}, ' ', ''), '+', ''), '-', ''), '(', ''), ')', ''), '.', ''), '\t', '')`;
    const matches = await db
      .select()
      .from(users)
      .where(inArray(compact, variants))
      .limit(2);
    if (matches.length === 1) return matches[0];
    if (matches.length > 1)
      throw new TRPCError({
        code: "BAD_REQUEST",
        message:
          "Bu telefon numarası birden fazla hesapta kullanılıyor. E-posta veya kullanıcı adınızla deneyin.",
      });
  }
  throw new TRPCError({
    code: "NOT_FOUND",
    message: "Bu bilgilerle eşleşen bir hesap bulunamadı.",
  });
}
export async function issueChallenge(
  user: User,
  purpose: "reset" | "settings",
  changes: PendingAccountChanges,
  language: MailLanguage,
) {
  accountEmailConfig();
  secret();
  const dailyBudget = Number(process.env.ACCOUNT_EMAIL_DAILY_LIMIT || 200);
  if (!Number.isInteger(dailyBudget) || dailyBudget < 1 || dailyBudget > 10000)
    throw new Error("Invalid ACCOUNT_EMAIL_DAILY_LIMIT");
  await consumeSecurityLimit("send:cooldown:" + user.id, 1, 60000);
  // v1 counted rejected provider calls. A separate bucket now tracks sends
  // accepted by the provider; legacy counters expire through normal cleanup.
  const reservation = await consumeSecurityLimit(
    "send:accepted:v2:user:" + user.id,
    5,
    3600000,
  );
  const id = randomUUID();
  const code = String(randomInt(0, 100000)).padStart(5, "0");
  const expiresAt = new Date(Date.now() + CODE_LIFETIME);
  let accepted = false;
  try {
    // This global budget counts outbound attempts, including provider errors,
    // to keep a broken configuration from producing unlimited API traffic.
    await consumeSecurityLimit("send:global", dailyBudget, 86400000);
    await getDb().transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(users)
        .where(eq(users.id, user.id))
        .for("update");
      if (
        !current ||
        current.email !== user.email ||
        current.passwordHash !== user.passwordHash
      )
        throw new TRPCError({
          code: "CONFLICT",
          message: "Hesap bilgileri değişmiş. İşlemi yeniden başlatın.",
        });
      await tx.insert(challenges).values({
        id,
        userId: user.id,
        purpose,
        state: "pending",
        proofHash: proofHash(id, code),
        emailSnapshot: user.email,
        passwordSnapshot: user.passwordHash,
        changes,
        attempts: 0,
        expiresAt,
      });
    });
    await sendAccountEmail({
      to: user.email,
      name: user.firstName,
      language,
      purpose,
      code,
      id,
    });
    accepted = true;
    await getDb().transaction(async (tx) => {
      // All account-changing paths acquire the user before its challenge.
      const [current] = await tx
        .select()
        .from(users)
        .where(eq(users.id, user.id))
        .for("update");
      if (
        !current ||
        current.email !== user.email ||
        current.passwordHash !== user.passwordHash
      )
        throw new TRPCError({
          code: "CONFLICT",
          message: "Hesap bilgileri değişmiş. İşlemi yeniden başlatın.",
        });
      await tx
        .update(challenges)
        .set({ state: "used" })
        .where(
          and(
            eq(challenges.userId, user.id),
            eq(challenges.purpose, purpose),
            ne(challenges.id, id),
          ),
        );
      await tx
        .update(challenges)
        .set({ state: "ready" })
        .where(eq(challenges.id, id));
    });
  } catch (error) {
    // The hourly slot is returned only until the provider accepts the send.
    // Keep the cooldown, IP limits, global request and daily attempt budgets.
    if (!accepted) {
      try {
        await releaseSendReservation(reservation);
      } catch {
        log.warn("account send quota refund unavailable");
      }
    }
    try {
      await getDb().delete(challenges).where(eq(challenges.id, id));
    } catch {
      log.warn("account pending challenge cleanup unavailable");
    }
    throw error;
  }
  return {
    challengeId: id,
    destination: maskEmail(user.email),
    expiresAt: expiresAt.toISOString(),
    resendAfter: 60,
  };
}
const invalidCode =
  "Kod geçersiz, süresi dolmuş veya deneme hakkı bitmiş. Yeni bir kod isteyin.";
type Transaction = Parameters<
  Parameters<ReturnType<typeof getDb>["transaction"]>[0]
>[0];
async function lockedChallenge(
  tx: Transaction,
  id: string,
  purpose: "reset" | "settings",
  userId?: number,
) {
  // Discover the owner without locking, then consistently lock user -> challenge.
  const [reference] = await tx
    .select({ userId: challenges.userId })
    .from(challenges)
    .where(eq(challenges.id, id))
    .limit(1);
  if (!reference || (userId !== undefined && reference.userId !== userId))
    return null;
  const [user] = await tx
    .select()
    .from(users)
    .where(eq(users.id, reference.userId))
    .for("update");
  const [challenge] = await tx
    .select()
    .from(challenges)
    .where(eq(challenges.id, id))
    .for("update");
  if (
    !user ||
    !challenge ||
    challenge.purpose !== purpose ||
    challenge.state === "used" ||
    challenge.expiresAt <= new Date() ||
    challenge.attempts >= 5 ||
    user.email !== challenge.emailSnapshot ||
    user.passwordHash !== challenge.passwordSnapshot
  )
    return null;
  return { user, challenge };
}
export async function checkChallengeProof(
  tx: Transaction,
  challenge: typeof challenges.$inferSelect,
  proof: string,
) {
  if (proofMatches(challenge.id, proof, challenge.proofHash)) return true;
  // Return the failure instead of throwing inside the transaction so attempts
  // are committed even when the caller receives a validation error.
  await tx
    .update(challenges)
    .set({ attempts: challenge.attempts + 1 })
    .where(eq(challenges.id, challenge.id));
  return false;
}
export async function verifyRecoveryCode(id: string, code: string) {
  const token = randomBytes(32).toString("hex");
  const ok = await getDb().transaction(async (tx) => {
    const row = await lockedChallenge(tx, id, "reset");
    if (!row || row.challenge.state !== "ready") return false;
    if (!(await checkChallengeProof(tx, row.challenge, code))) return false;
    await tx
      .update(challenges)
      .set({ state: "verified", proofHash: proofHash(id, token), attempts: 0 })
      .where(eq(challenges.id, id));
    return true;
  });
  if (!ok) throw new TRPCError({ code: "BAD_REQUEST", message: invalidCode });
  return { token };
}
async function notifyAccountChange(user: User, language: MailLanguage) {
  try {
    await consumeSecurityLimit(
      "send:global",
      Number(process.env.ACCOUNT_EMAIL_DAILY_LIMIT || 200),
      86400000,
    );
    await sendAccountEmail({
      to: user.email,
      name: user.firstName,
      language,
      purpose: "changed",
      id: randomUUID(),
    });
  } catch {
    log.warn("account change notification unavailable");
  }
}
export async function finishRecovery(
  id: string,
  token: string,
  password: string,
  language: MailLanguage,
) {
  const result = await getDb().transaction(async (tx) => {
    const row = await lockedChallenge(tx, id, "reset");
    if (!row || row.challenge.state !== "verified") return null;
    if (!(await checkChallengeProof(tx, row.challenge, token))) return null;
    const passwordHash = await hashPassword(password);
    await tx
      .update(users)
      .set({ passwordHash })
      .where(eq(users.id, row.user.id));
    await tx.delete(sessions).where(eq(sessions.userId, row.user.id));
    await tx.delete(challenges).where(eq(challenges.userId, row.user.id));
    return row.user;
  });
  if (!result)
    throw new TRPCError({ code: "BAD_REQUEST", message: invalidCode });
  await notifyAccountChange(result, language);
  return { ok: true };
}
export async function requestAccountChanges(
  userId: number,
  input: { email?: string; phone?: string; password?: string },
  language: MailLanguage,
) {
  const db = getDb();
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user) throw new TRPCError({ code: "UNAUTHORIZED" });
  const changes: PendingAccountChanges = {};
  if (input.email && input.email !== user.email) {
    const [other] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, input.email))
      .limit(1);
    if (other)
      throw new TRPCError({
        code: "CONFLICT",
        message:
          "Bu e-posta adresi başka bir kullanıcı tarafından kullanılıyor.",
      });
    changes.email = input.email;
  }
  if (input.phone && input.phone !== user.phone) changes.phone = input.phone;
  if (input.password) changes.passwordHash = await hashPassword(input.password);
  if (!Object.keys(changes).length)
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Kaydedilecek yeni bir değişiklik bulunmuyor.",
    });
  return issueChallenge(user, "settings", changes, language);
}
export async function finishAccountChanges(
  userId: number,
  id: string,
  code: string,
  sessionToken: string | undefined,
  language: MailLanguage,
) {
  const result = await getDb().transaction(async (tx) => {
    const row = await lockedChallenge(tx, id, "settings", userId);
    if (!row || row.challenge.state !== "ready") return { error: invalidCode };
    if (!(await checkChallengeProof(tx, row.challenge, code)))
      return { error: invalidCode };
    const changes = row.challenge.changes;
    if (changes.email) {
      const [other] = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.email, changes.email), ne(users.id, userId)))
        .limit(1);
      if (other)
        return {
          error:
            "Bu e-posta adresi başka bir kullanıcı tarafından kullanılıyor.",
        };
    }
    await tx.update(users).set(changes).where(eq(users.id, userId));
    // Email and password changes invalidate other devices' existing sessions.
    if (changes.passwordHash || changes.email)
      await tx
        .delete(sessions)
        .where(
          sessionToken
            ? and(eq(sessions.userId, userId), ne(sessions.token, sessionToken))
            : eq(sessions.userId, userId),
        );
    await tx.delete(challenges).where(eq(challenges.userId, userId));
    return { user: row.user };
  });
  if (result.error)
    throw new TRPCError({ code: "BAD_REQUEST", message: result.error });
  if (result.user) await notifyAccountChange(result.user, language);
  return { ok: true };
}

export async function resendAccountChanges(
  userId: number,
  id: string,
  language: MailLanguage,
) {
  const [row] = await getDb()
    .select()
    .from(challenges)
    .where(
      and(
        eq(challenges.id, id),
        eq(challenges.userId, userId),
        eq(challenges.purpose, "settings"),
        eq(challenges.state, "ready"),
      ),
    )
    .limit(1);
  const [user] = await getDb()
    .select()
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (
    !row ||
    !user ||
    row.expiresAt.getTime() < Date.now() - 3600000 ||
    row.emailSnapshot !== user.email ||
    row.passwordSnapshot !== user.passwordHash
  )
    throw new TRPCError({ code: "BAD_REQUEST", message: invalidCode });
  return issueChallenge(user, "settings", row.changes, language);
}
