import { Hono } from "hono";
import type { HttpBindings } from "@hono/node-server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { registerPublicSeo } from "./publicSeo";

const state = vi.hoisted(() => ({ rows: [] as unknown[], fail: false, get: vi.fn(), discover: vi.fn() }));
vi.mock("../queries/connection", () => ({
  getDb: () => {
    if (state.fail) throw new Error("offline");
    const query = {
      from: () => query, where: () => query, orderBy: () => query,
      limit: () => query, offset: () => query,
      then: (resolve: (value: unknown[]) => unknown, reject: (error: unknown) => unknown) => Promise.resolve(state.rows).then(resolve, reject),
    };
    return { select: () => query };
  },
}));
vi.mock("../biosfereRouter", () => ({ biosfereRouter: { createCaller: () => ({ posts: { get: state.get } }) }, getPublicObservationPage: state.discover }));
vi.mock("./logger", () => ({ log: { error: vi.fn() } }));

function app() {
  const app = new Hono<{Bindings: HttpBindings}>();
  registerPublicSeo(app, '<html><head></head><body><div id="root">App</div></body></html>');
  return app;
}

beforeEach(() => { state.rows = []; state.fail = false; state.get.mockReset(); state.discover.mockReset(); state.discover.mockResolvedValue({ items: [], nextPage: null }); });

describe("public SEO routes", () => {
  it("serves the static sitemap without a database connection", async () => {
    state.fail = true;
    const response = await app().request("/sitemaps/pages.xml");
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("biosfere.html");
  });
  it("includes all observation sitemap pages in the index", async () => {
    state.rows = [{ count: 10001 }];
    const response = await app().request("/sitemap.xml");
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("posts-2.xml");
  });
  it("matches real observation sitemap URLs", async () => {
    state.rows = [{ id: 7, updatedAt: new Date("2026-11-24T10:00:00Z") }];
    const response = await app().request("/sitemaps/posts-1.xml");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/xml");
    expect(await response.text()).toContain("/gonderi/7");
  });
  it("returns 404 for invalid and empty sitemap pages", async () => {
    for (const path of ["/sitemaps/posts-0.xml", "/sitemaps/posts-abc.xml", "/sitemaps/posts-1.xml"]) {
      expect((await app().request(path)).status).toBe(404);
    }
  });
  it("returns 503 during database failures", async () => {
    state.fail = true;
    const response = await app().request("/sitemap.xml");
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("60");
  });
  it("returns 404 and noindex for removed observations", async () => {
    state.get.mockRejectedValue(Object.assign(new Error("removed"), { code: "NOT_FOUND" }));
    const response = await app().request("/gonderi/7");
    expect(response.status).toBe(404);
    expect(response.headers.get("x-robots-tag")).toBe("noindex");
  });
  it("uses the existing anonymous public post query", async () => {
    state.get.mockResolvedValue({ id: 7, description: "Gözlem", city: "Giresun", status: "unknown",
      createdAt: new Date(), updatedAt: new Date(), images: [], author: { firstName: "Arda", lastName: "Köse" } });
    const response = await app().request("/gonderi/7");
    expect(response.status).toBe(200);
    expect(state.get).toHaveBeenCalledWith({ id: 7 });
    expect(await response.text()).toContain("Tanımlanmamış canlı");
  });
});

describe("public visitor discovery and RSS routes", () => {
  const observation = { id: 7, commonName: "Elma", species: "Malus baccata", kingdom: "Plantae",
    description: "Gözlem", city: "Erzincan", status: "verified",
    createdAt: new Date("2026-11-23T10:00:00Z"), updatedAt: new Date("2026-11-24T10:00:00Z"), images: [] };
  it("serves the app at the root for every browser language", async () => {
    for (const language of ["tr-TR", "en-GB"]) {
      const response = await app().request("/", { headers: { "Accept-Language": language } });
      expect(response.status).toBe(200);
      expect(await response.text()).toContain('id="root"');
      expect(response.headers.get("cache-control")).toContain("no-store");
    }
    expect(state.discover).not.toHaveBeenCalled();
  });
  it("redirects obsolete discovery links to the homepage without a loop", async () => {
    for (const path of ["/kesfet", "/kesfet?page=2", "/kesfet/eski", "/explore", "/explore/old"]) {
      const response = await app().request(path);
      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toBe("/");
      expect(response.headers.get("cache-control")).toContain("no-store");
    }
    expect(state.discover).not.toHaveBeenCalled();
  });
  it("returns a retryable error when the RSS database is unavailable", async () => {
    state.discover.mockRejectedValue(new Error("database secret"));
    const response = await app().request("/gozlemler.rss");
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("60");
    expect(await response.text()).not.toContain("database secret");
  });
  it("serves an anonymous RSS feed and its conventional alias", async () => {
    state.discover.mockResolvedValue({ items: [observation], nextPage: null });
    const response = await app().request("/gozlemler.rss");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/rss+xml");
    expect(await response.text()).toContain("https://biosferee.onrender.com/gonderi/7");
    expect((await app().request("/rss.xml")).headers.get("location")).toBe("/gozlemler.rss");
  });
  it("omits obsolete discovery links from the static sitemap during a database outage", async () => {
    state.fail = true;
    const response = await app().request("/sitemaps/pages.xml");
    const xml = await response.text();
    expect(response.status).toBe(200);
    expect(xml).not.toContain("https://biosferee.onrender.com/kesfet");
    expect(xml).not.toContain("https://biosferee.onrender.com/explore");
  });
});

