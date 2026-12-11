import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prepareMedia, uploadVideo, mediaAccept } from "./media";
import {
  isVideoFile,
  isVideoUrl,
  videoContentType,
} from "../../contracts/media";
vi.mock("./photos", () => ({ photoAccept: "image/*", preparePhoto: vi.fn() }));
vi.mock("./i18n", () => ({
  t: (value: string, values?: unknown[]) =>
    value.replace(/\{(\d+)\}/g, (_, index) =>
      String(values?.[Number(index)] ?? ""),
    ),
}));
const fetcher = vi.fn();
const signed = {
  url: "https://api.cloudinary.com/v1_1/example/video/upload",
  fields: {
    public_id: "biosfere/posts/example",
    timestamp: "123",
    signature: "test",
  },
};
const completed = () =>
  Response.json({
    done: true,
    height: 1080,
    secure_url: "https://res.cloudinary.com/example/video/upload/v1/test.mp4",
  });
beforeEach(() => {
  fetcher.mockReset();
  vi.stubGlobal("fetch", fetcher);
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
async function settle<T>(promise: Promise<T>) {
  const handled = promise.then(
    (value) => ({ value, error: undefined }),
    (error) => ({ value: undefined, error }),
  );
  await vi.runAllTimersAsync();
  return handled;
}
describe("video upload", () => {
  it("normalizes binary and incorrect MIME types while keeping the original video bytes", async () => {
    const file = new File(["sample"], "recording.MKV", {
      type: "application/octet-stream",
    });
    const prepared = await prepareMedia(file);
    expect(prepared.type).toBe("video/x-matroska");
    expect(await prepared.text()).toBe("sample");
    expect(isVideoFile({ name: "camera.MTS", type: "" })).toBe(true);
    expect(isVideoUrl("./photos/clip.wmv?download=1")).toBe(true);
    expect(
      videoContentType({
        name: "camera.mp4",
        type: "application/octet-stream",
      }),
    ).toBe("video/mp4");
    expect(mediaAccept).toContain(".mxf");
  });
  it("uploads several chunks with one upload identity and reports completion", async () => {
    const file = new File([new Uint8Array(13000000)], "long.mp4", {
      type: "video/mp4",
    });
    fetcher
      .mockResolvedValueOnce(Response.json({ done: false }))
      .mockResolvedValueOnce(Response.json({ done: false }))
      .mockResolvedValueOnce(completed());
    const progress = vi.fn();
    const result = await uploadVideo(file, signed, progress);
    expect(result.contentType).toBe("video/mp4");
    const headers = fetcher.mock.calls.map((call) => call[1].headers);
    expect(new Set(headers.map((h) => h["X-Unique-Upload-Id"])).size).toBe(1);
    expect(headers.map((h) => h["Content-Range"])).toEqual([
      "bytes 0-5999999/13000000",
      "bytes 6000000-11999999/13000000",
      "bytes 12000000-12999999/13000000",
    ]);
    expect(progress.mock.calls.at(-1)?.[0]).toContain("100");
  });
  it("retries a temporary failure with the same chunk range and identity", async () => {
    const file = new File(["sample"], "clip.mp4", { type: "video/mp4" });
    fetcher
      .mockRejectedValueOnce(new TypeError("network"))
      .mockResolvedValueOnce(completed());
    const result = await settle(uploadVideo(file, signed, () => {}));
    expect(result.error).toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[0][1].headers).toEqual(
      fetcher.mock.calls[1][1].headers,
    );
  });
  it("retains acknowledged chunks when the user retries the same upload", async () => {
    const file = new File([new Uint8Array(7000000)], "long.mp4", {
      type: "video/mp4",
    });
    fetcher
      .mockResolvedValueOnce(Response.json({ done: false }))
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockRejectedValueOnce(new TypeError("offline"));
    expect(
      (await settle(uploadVideo(file, signed, () => {}))).error,
    ).toBeInstanceOf(Error);
    fetcher.mockClear();
    fetcher.mockResolvedValueOnce(completed());
    await uploadVideo(file, signed, () => {});
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0][1].headers["Content-Range"]).toBe(
      "bytes 6000000-6999999/7000000",
    );
  });
  it("explains provider size limits without repeatedly sending a rejected file", async () => {
    fetcher.mockResolvedValueOnce(
      Response.json(
        { error: { message: "File size exceeds maximum allowed" } },
        { status: 413 },
      ),
    );
    await expect(
      uploadVideo(new File(["sample"], "clip.mp4"), signed, () => {}),
    ).rejects.toThrow("Cloudinary");
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it("retains the final chunk offset when completion cannot be verified", async () => {
    const file = new File(["sample"], "clip.mp4");
    fetcher.mockResolvedValue(Response.json({ done: false }));
    const first = await settle(uploadVideo(file, signed, () => {}));
    expect(first.error).toBeInstanceOf(Error);
    fetcher.mockClear();
    fetcher.mockResolvedValueOnce(completed());
    expect((await uploadVideo(file, signed, () => {})).contentBase64).toContain(
      ".mp4",
    );
    expect(fetcher.mock.calls[0][1].headers["Content-Range"]).toBe(
      "bytes 0-5/6",
    );
  });
  it("honors cancellation before sending a chunk", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      uploadVideo(
        new File(["sample"], "clip.mp4"),
        signed,
        () => {},
        controller.signal,
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(fetcher).not.toHaveBeenCalled();
  });
});
