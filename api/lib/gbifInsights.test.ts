import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadGbifInsights } from "./gbifInsights";
const matched = {
  usageKey: 42,
  matchType: "EXACT",
  confidence: 100,
  rank: "SPECIES",
  canonicalName: "Panthera leo",
  kingdom: "Animalia",
  family: "Felidae",
};
const fetcher = vi.fn();
let clock = Date.now();
beforeEach(() => {
  fetcher.mockReset();
  vi.stubGlobal("fetch", fetcher);
  vi.spyOn(Date, "now").mockImplementation(() => (clock += 1000000));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
describe("GBIF aggregate source", () => {
  it("uses counts-only queries and orders periods chronologically", async () => {
    fetcher
      .mockResolvedValueOnce(Response.json(matched))
      .mockResolvedValueOnce(
        Response.json({
          count: 99,
          facets: [
            { field: "COUNTRY", counts: [{ name: "TR", count: 5 }] },
            {
              field: "MONTH",
              counts: [
                { name: "8", count: 9 },
                { name: "1", count: 3 },
              ],
            },
            {
              field: "YEAR",
              counts: [
                { name: "2025", count: 4 },
                { name: "2020", count: 2 },
              ],
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          query: {
            pages: [
              { title: "Aslan", extract: "Panthera leo, bir kedi türüdür." },
            ],
          },
        }),
      );
    const result = await loadGbifInsights("Panthera leo", "Animalia");
    expect(result.fields.total).toBe(99);
    expect(result.fields.months.map((row) => row.month)).toEqual([1, 8]);
    expect(result.fields.years.map((row) => row.year)).toEqual([2020, 2025]);
    const query = new URL(fetcher.mock.calls[1][0]);
    expect(query.searchParams.get("limit")).toBe("0");
    expect(query.searchParams.getAll("facet")).toEqual([
      "country",
      "month",
      "year",
    ]);
    expect(result.descriptionSource?.url).toBe(
      "https://tr.wikipedia.org/wiki/Aslan",
    );
  });
  it("rejects a higher rank or fuzzy match before requesting occurrences", async () => {
    fetcher.mockResolvedValueOnce(Response.json({ ...matched, rank: "GENUS" }));
    expect((await loadGbifInsights("Panthera", "Animalia")).state).toBe(
      "unmatched",
    );
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it("keeps observations if Wikipedia is unavailable", async () => {
    fetcher
      .mockResolvedValueOnce(Response.json(matched))
      .mockResolvedValueOnce(Response.json({ count: 0, facets: [] }))
      .mockRejectedValueOnce(new Error("offline"));
    const result = await loadGbifInsights("Panthera leo", "Animalia");
    expect(result.state).toBe("ready");
    expect(result.fields.total).toBe(0);
    expect(result.fields.summary).toContain("Felidae");
  });
  it("backs off on rate limiting", async () => {
    fetcher.mockResolvedValueOnce(
      new Response("", { status: 429, headers: { "Retry-After": "7200" } }),
    );
    await expect(
      loadGbifInsights("Panthera leo", "Animalia"),
    ).rejects.toMatchObject({ seconds: 7200 });
    expect(fetcher).toHaveBeenCalledOnce();
  });
});
