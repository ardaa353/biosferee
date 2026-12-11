import { beforeEach, describe, expect, it, vi } from "vitest";
import { speciesInsightsRouter } from "./speciesInsightsRouter";
import {
  insightTaxonKey,
  packInsights,
  unpackInsights,
} from "./lib/speciesInsightStore";
import { loadGbifInsights } from "./lib/gbifInsights";
import {
  emptyInsightFields,
  insightOverridesSchema,
  storedInsightsSchema,
} from "../contracts/speciesInsights";

const state = vi.hoisted(() => ({
  rows: [] as (unknown[] | (() => unknown[]))[],
  inserts: [] as unknown[],
  updates: [] as unknown[],
}));
vi.mock("./queries/connection", () => {
  const select = () => {
    const result = state.rows.shift() || [];
    const values = typeof result === "function" ? result() : result;
    const q = {
      from: () => q,
      where: () => q,
      limit: () => q,
      for: () => q,
      then: (resolve: (value: unknown[]) => unknown) =>
        Promise.resolve(values).then(resolve),
    };
    return q;
  };
  const db = {
    execute: vi.fn(),
    select,
    transaction: async (fn: (db: unknown) => unknown) => fn(db),
    insert: () => ({
      values: (value: unknown) => {
        state.inserts.push(value);
        return { onDuplicateKeyUpdate: vi.fn() };
      },
    }),
    update: () => ({
      set: (value: unknown) => {
        state.updates.push(value);
        return { where: vi.fn() };
      },
    }),
  };
  return { getDb: () => db };
});
vi.mock("./lib/gbifInsights", () => ({
  loadGbifInsights: vi.fn(),
  GbifBackoff: class extends Error {
    seconds = 3600;
  },
}));
const post = {
  id: 7,
  authorId: 1,
  status: "verified",
  species: "Panthera leo",
  kingdom: "Animalia",
};
const key = insightTaxonKey(post.species, post.kingdom);
const revision = "00000000-0000-4000-8000-000000000001";
const snapshot = {
  state: "ready" as const,
  scientificName: "Panthera leo",
  fetchedAt: "2001-01-01T00:00:00.000Z",
  fields: {
    ...emptyInsightFields,
    summary: "Tür açıklaması",
    total: 9876,
    countries: [{ name: "TR", count: 5 }],
  },
};
const record = {
  postId: 7,
  cacheKey: key,
  payload: packInsights({ snapshot, overrides: { notes: "Kişisel not" } }),
  revision,
  leaseUntil: new Date(0),
  retryAfter: new Date(0),
};
const caller = (user?: { id: number; role: string }) =>
  speciesInsightsRouter.createCaller({
    req: new Request("https://example.com"),
    resHeaders: new Headers(),
    user,
  } as never);
beforeEach(() => {
  state.rows = [];
  state.inserts = [];
  state.updates = [];
  vi.clearAllMocks();
});
describe("permanent post species data", () => {
  it("reads an old successful record without refreshing it or reserving quota", async () => {
    state.rows = [[post], [record]];
    const result = await caller().get({ postId: 7 });
    expect(result.fields.total).toBe(9876);
    expect(result.fields.notes).toBe("Kişisel not");
    expect(result.snapshot?.fetchedAt).toBe("2001-01-01T00:00:00.000Z");
    expect(state.inserts).toEqual([]);
    expect(state.updates).toEqual([]);
    expect(state.rows).toEqual([]);
  });
  it("stores the first source result as a compressed post record", async () => {
    const control = {
      settings: { enabled: true, dailyLimit: 100 },
      budgetDay: "",
      requestsUsed: 0,
      cooldownUntil: new Date(0),
    };
    vi.mocked(loadGbifInsights).mockResolvedValue(snapshot);
    state.rows = [
      [post],
      [],
      [],
      [control],
      [post],
      [],
      () => [state.inserts.at(-1)],
      () => [
        {
          ...(state.inserts.at(-1) as object),
          ...(state.updates.at(-1) as object),
        },
      ],
    ];
    const result = await caller().get({ postId: 7 });
    expect(loadGbifInsights).toHaveBeenCalledOnce();
    expect(result.snapshot).toEqual(snapshot);
    expect(
      unpackInsights((state.updates.at(-1) as { payload: Buffer }).payload)
        .snapshot,
    ).toEqual(snapshot);
  });
  it("serves the waiting state when the daily quota is exhausted", async () => {
    const control = {
      settings: { enabled: true, dailyLimit: 0 },
      budgetDay: "",
      requestsUsed: 0,
      cooldownUntil: new Date(0),
    };
    state.rows = [[post], [], [], [control], [post], [], []];
    expect((await caller().get({ postId: 7 })).status).toBe("waiting");
    expect(loadGbifInsights).not.toHaveBeenCalled();
    expect(state.inserts).toEqual([]);
  });
  it("preserves edits saved while initial source lookup was in flight", async () => {
    const control = {
      settings: { enabled: true, dailyLimit: 100 },
      budgetDay: "",
      requestsUsed: 0,
      cooldownUntil: new Date(0),
    };
    vi.mocked(loadGbifInsights).mockResolvedValue(snapshot);
    state.rows = [
      [post],
      [],
      [],
      [control],
      [post],
      [],
      () => [
        {
          ...(state.inserts.at(-1) as object),
          payload: packInsights({
            snapshot: null,
            overrides: { notes: "Yeni not" },
          }),
        },
      ],
      () => [
        {
          ...(state.inserts.at(-1) as object),
          ...(state.updates.at(-1) as object),
        },
      ],
    ];
    expect((await caller().get({ postId: 7 })).fields.notes).toBe("Yeni not");
  });
  it("requires sign in for editing", async () => {
    await expect(
      caller().save({
        postId: 7,
        cacheKey: key,
        revision,
        overrides: { notes: "x" },
      }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
  it("blocks a different user and moderators", async () => {
    for (const role of ["user", "moderator"]) {
      state.rows = [[post]];
      await expect(
        caller({ id: 2, role }).save({
          postId: 7,
          cacheKey: key,
          revision,
          overrides: { notes: "x" },
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    expect(state.inserts).toEqual([]);
  });
  it("lets owner and admin edit while retaining the permanent source snapshot", async () => {
    for (const user of [
      { id: 1, role: "user" },
      { id: 2, role: "admin" },
    ]) {
      state.rows = [[post], [record]];
      await caller(user).save({
        postId: 7,
        cacheKey: key,
        revision,
        overrides: { total: 0, summary: "Yeni açıklama" },
      });
      const saved = state.inserts.at(-1) as { payload: Buffer };
      expect(unpackInsights(saved.payload)).toEqual({
        snapshot,
        overrides: { total: 0, summary: "Yeni açıklama" },
      });
    }
  });
  it("restores the source fields without deleting the stored snapshot", async () => {
    state.rows = [[post], [record]];
    await caller({ id: 1, role: "user" }).save({
      postId: 7,
      cacheKey: key,
      revision,
      overrides: {},
    });
    expect(
      unpackInsights((state.inserts[0] as { payload: Buffer }).payload),
    ).toEqual({ snapshot, overrides: {} });
  });
  it("rejects stale edits", async () => {
    state.rows = [[post], [record]];
    await expect(
      caller({ id: 1, role: "user" }).save({
        postId: 7,
        cacheKey: key,
        revision: null,
        overrides: { notes: "x" },
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(state.inserts).toEqual([]);
  });
  it("does not apply another species' saved content", async () => {
    state.rows = [[{ ...post, species: null, status: "unknown" }], [record]];
    const result = await caller().get({ postId: 7 });
    expect(result.fields.notes).toBe("");
    expect(result.snapshot).toBeNull();
    expect(result.overridesForOtherTaxon).toBe(true);
  });
  it("does not issue source queries for an unidentified post", async () => {
    state.rows = [[{ ...post, species: null, status: "unknown" }], []];
    expect((await caller().get({ postId: 7 })).status).toBe("unknown");
    expect(state.inserts).toEqual([]);
  });
  it("only admins can change source request settings", async () => {
    await expect(
      caller({ id: 2, role: "moderator" }).saveSettings({
        enabled: true,
        dailyLimit: 100,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it("preserves binary content and zero/empty overrides through compression and transfer", () => {
    const value = {
      snapshot,
      overrides: { total: 0, countries: [], summary: "" },
    };
    expect(unpackInsights(packInsights(value))).toEqual(value);
    expect(storedInsightsSchema.parse(value)).toEqual(value);
    expect(packInsights(value).length).toBeLessThan(
      Buffer.byteLength(JSON.stringify(value)),
    );
  });
  it("rejects duplicate periods and unbounded data", () => {
    expect(
      insightOverridesSchema.safeParse({
        months: [
          { month: 1, count: 3 },
          { month: 1, count: 4 },
        ],
      }).success,
    ).toBe(false);
    expect(
      insightOverridesSchema.safeParse({ summary: "x".repeat(1601) }).success,
    ).toBe(false);
  });
});
