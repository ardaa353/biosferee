import { t as trText } from "@/lib/i18n";
import {
  isVideoFile,
  videoContentType,
  videoExtensions,
} from "@contracts/media";
import { photoAccept, preparePhoto } from "./photos";
export { isVideoFile, isVideoUrl } from "@contracts/media";
export const mediaAccept =
  photoAccept +
  ",video/*," +
  videoExtensions.map((extension) => "." + extension).join(",");
export function prepareMedia(file: File) {
  if (!isVideoFile(file)) return preparePhoto(file);
  if (!file.size) throw new Error(trText("Video dosyası boş."));
  return Promise.resolve(
    file.type === videoContentType(file)
      ? file
      : new File([file], file.name, {
          type: videoContentType(file),
          lastModified: file.lastModified,
        }),
  );
}
const frames = new WeakMap<File, File[]>();
function mediaEvent(
  video: HTMLVideoElement,
  name: string,
  signal: AbortSignal,
) {
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener(name, ready);
      video.removeEventListener("error", failed);
      signal.removeEventListener("abort", stopped);
    };
    const ready = () => {
      cleanup();
      resolve();
    };
    const failed = () => {
      cleanup();
      reject(
        new Error(
          trText(
            "Bu videonun görüntüsü tarayıcıda okunamadı. MP4/H.264 biçimini deneyebilirsin.",
          ),
        ),
      );
    };
    const stopped = () => {
      cleanup();
      reject(
        signal.reason || new DOMException(trText("İptal edildi"), "AbortError"),
      );
    };
    const timer = setTimeout(failed, 20000);
    video.addEventListener(name, ready, { once: true });
    video.addEventListener("error", failed, { once: true });
    signal.addEventListener("abort", stopped, { once: true });
    if (signal.aborted) stopped();
  });
}
export async function extractVideoFrames(
  file: File,
  signal: AbortSignal,
): Promise<File[]> {
  signal.throwIfAborted();
  const cached = frames.get(file);
  if (cached) return cached;
  const video = document.createElement("video"),
    url = URL.createObjectURL(file);
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  try {
    const ready = mediaEvent(video, "loadedmetadata", signal);
    video.src = url;
    video.load();
    await ready;
    if (
      !Number.isFinite(video.duration) ||
      video.duration <= 0 ||
      !video.videoWidth ||
      !video.videoHeight
    )
      throw new Error(trText("Videonun süresi veya görüntüsü okunamadı."));
    const canvas = document.createElement("canvas");
    const scale = Math.min(
      1,
      1024 / Math.max(video.videoWidth, video.videoHeight),
    );
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error(trText("Video kareleri hazırlanamadı."));
    const result: File[] = [];
    for (const fraction of [0.08, 0.35, 0.65, 0.9]) {
      signal.throwIfAborted();
      const seeked = mediaEvent(video, "seeked", signal);
      video.currentTime = Math.min(
        video.duration - 0.001,
        Math.max(0.001, video.duration * fraction),
      );
      await seeked;
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", 0.88),
      );
      signal.throwIfAborted();
      if (!blob) throw new Error(trText("Video karesi oluşturulamadı."));
      result.push(
        new File([blob], file.name + "-kare-" + (result.length + 1) + ".jpg", {
          type: "image/jpeg",
        }),
      );
    }
    frames.set(file, result);
    return result;
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}
export async function identificationFrames(
  files: File[],
  signal: AbortSignal,
  progress: (message: string) => void,
) {
  const result: File[] = [];
  for (const file of files) {
    if (isVideoFile(file)) {
      progress(
        trText(
          "Videonun farklı anlarından tür analizi için kareler hazırlanıyor…",
        ),
      );
      result.push(...(await extractVideoFrames(file, signal)));
    } else result.push(file);
  }
  return result;
}

type VideoSignature = { url: string; fields: Record<string, string> };
type UploadResult = {
  secure_url?: string;
  height?: number;
  done?: boolean;
  error?: { message?: string };
};
type VideoUploadSession = {
  uploadId: string;
  offset: number;
  result?: UploadResult;
  running?: Promise<{
    name: string;
    contentType: string;
    contentBase64: string;
  }>;
};
const videoSessions = new WeakMap<File, Map<string, VideoUploadSession>>();

class VideoUploadError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}
function uploadError(response: Response, result: UploadResult) {
  const message = result.error?.message || "";
  if (
    response.status === 413 ||
    /file size|maximum.*(?:size|duration)|too (?:large|long)|duration.*(?:exceed|limit)|size.*exceed/i.test(
      message,
    )
  )
    return new VideoUploadError(
      trText(
        "Video, medya sağlayıcısının dosya boyutu veya süre sınırını aşıyor. Daha küçük boyutlu bir video deneyin veya Cloudinary hesabının video limitini kontrol edin.",
      ) + (message ? " " + message : ""),
      response.status,
    );
  if (/invalid signature|timestamp|expired/i.test(message))
    return new VideoUploadError(
      trText(
        "Video yükleme oturumunun süresi doldu. Gönderiyi yeniden kaydetmeyi deneyin.",
      ),
      response.status,
    );
  return new VideoUploadError(
    message ||
      trText("Video yüklenemedi. Bağlantını kontrol edip yeniden dene."),
    response.status,
  );
}
async function retryDelay(milliseconds: number, signal?: AbortSignal) {
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => signal?.removeEventListener("abort", abort);
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, milliseconds);
    const abort = () => {
      clearTimeout(timer);
      cleanup();
      reject(signal?.reason || new DOMException("İptal edildi", "AbortError"));
    };
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
  });
}
async function sendVideo(
  file: File,
  signed: VideoSignature,
  progress: (message: string) => void,
  signal: AbortSignal | undefined,
  session: VideoUploadSession,
) {
  const chunkSize = 6000000;
  let result: UploadResult = session.result || {};
  for (let start = session.offset; start < file.size; start += chunkSize) {
    signal?.throwIfAborted();
    const end = Math.min(file.size, start + chunkSize);
    const lastChunk = end === file.size;
    for (let attempt = 0; attempt < 3; attempt++) {
      signal?.throwIfAborted();
      progress(
        trText(
          lastChunk
            ? "Video tamamlanıyor ve oynatım için hazırlanıyor · %{0}"
            : "Video yükleniyor · %{0}",
          [Math.round((start / file.size) * 100)],
        ),
      );
      try {
        const body = new FormData();
        for (const [key, value] of Object.entries(signed.fields))
          body.append(key, value);
        body.append(
          "file",
          file.slice(start, end, videoContentType(file)),
          file.name,
        );
        // The last chunk also waits for the optimized playback copy and poster.
        const timeout = AbortSignal.timeout(lastChunk ? 600000 : 180000);
        const response = await fetch(signed.url, {
          method: "POST",
          body,
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
          headers: {
            "X-Unique-Upload-Id": session.uploadId,
            "Content-Range": `bytes ${start}-${end - 1}/${file.size}`,
          },
        });
        const parsed: UploadResult = await response.json().catch(() => ({}));
        if (!response.ok) throw uploadError(response, parsed);
        if (
          lastChunk &&
          (!parsed.secure_url || !parsed.height || parsed.done === false)
        )
          throw new VideoUploadError(
            trText(
              "Video yüklemesinin tamamlandığı doğrulanamadı. Yeniden kaydetmeyi deneyin.",
            ),
            502,
          );
        result = parsed;
        // Advance only after acknowledgement. A failed final response retains
        // its offset so a retry never skips finalization or its playable URL.
        session.offset = end;
        session.result = result;
        progress(
          trText("Video yükleniyor · %{0}", [
            Math.round((end / file.size) * 100),
          ]),
        );
        break;
      } catch (error) {
        signal?.throwIfAborted();
        const retriable =
          !(error instanceof VideoUploadError) ||
          [408, 420, 423, 429].includes(error.status) ||
          error.status >= 500;
        if (!retriable || attempt === 2) throw error;
        progress(
          trText("Bağlantı bekleniyor. Video parçası yeniden gönderilecek…"),
        );
        await retryDelay(1000 * 2 ** attempt, signal);
      }
    }
  }
  if (!result.secure_url || !result.height)
    throw new Error(
      trText("Video yüklemesi tamamlanamadı veya dosyada görüntü bulunmuyor."),
    );
  return {
    name: file.name,
    contentType: videoContentType(file),
    contentBase64: result.secure_url,
  };
}
export function uploadVideo(
  file: File,
  signed: VideoSignature,
  progress: (message: string) => void,
  signal?: AbortSignal,
) {
  if (!file.size)
    return Promise.reject(new Error(trText("Video dosyası boş.")));
  const key =
    signed.url + "/" + signed.fields.public_id + "/" + signed.fields.timestamp;
  let sessions = videoSessions.get(file);
  if (!sessions) {
    sessions = new Map();
    videoSessions.set(file, sessions);
  }
  let session = sessions.get(key);
  if (!session) {
    session = { uploadId: crypto.randomUUID(), offset: 0 };
    sessions.clear();
    sessions.set(key, session);
  }
  if (session.running) return session.running;
  const state = session;
  state.running = sendVideo(file, signed, progress, signal, state).finally(
    () => {
      state.running = undefined;
    },
  );
  return state.running;
}
