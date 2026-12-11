const videoMimeTypes: Record<string, string> = {
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  qt: "video/quicktime",
  webm: "video/webm",
  mkv: "video/x-matroska",
  avi: "video/x-msvideo",
  "3gp": "video/3gpp",
  "3g2": "video/3gpp2",
  wmv: "video/x-ms-wmv",
  flv: "video/x-flv",
  ogv: "video/ogg",
  mpeg: "video/mpeg",
  mpg: "video/mpeg",
  mts: "video/mp2t",
  m2ts: "video/mp2t",
  ts: "video/mp2t",
  mxf: "video/mxf",
};
export const videoExtensions = Object.keys(videoMimeTypes);
export const VIDEO_PLAYBACK_TRANSFORM = "c_limit,w_1080,q_auto,vc_h264,ac_aac";
export const VIDEO_POSTER_TRANSFORM = "so_0,c_limit,w_720,q_auto";
function extension(name: string) {
  return name.split(/[?#]/, 1)[0].split(".").at(-1)?.toLowerCase() || "";
}
export function isVideoUrl(url: string) {
  return (
    /\/video\/upload\//.test(url) ||
    Object.hasOwn(videoMimeTypes, extension(url))
  );
}
export function isVideoFile(file: { name: string; type: string }) {
  return (
    file.type.toLowerCase().startsWith("video/") ||
    Object.hasOwn(videoMimeTypes, extension(file.name))
  );
}
export function mediaContentType(name: string) {
  return videoMimeTypes[extension(name)] || "application/octet-stream";
}
export function videoContentType(file: { name: string; type: string }) {
  const known = mediaContentType(file.name);
  if (known !== "application/octet-stream") return known;
  return /^video\/[a-z0-9.+-]+$/i.test(file.type) ? file.type : "video/mp4";
}
