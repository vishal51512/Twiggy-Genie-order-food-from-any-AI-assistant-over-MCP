// Audio is forwarded only for transcription, never stored or passed to chat.
export const audioLimit = 384 * 1024;
const formats = new Map([
  ["audio/webm", ["webm", (b) => b.readUInt32BE(0) === 0x1a45dfa3]],
  ["audio/ogg", ["ogg", (b) => b.toString("ascii", 0, 4) === "OggS"]],
  ["audio/mp4", ["mp4", (b) => b.toString("ascii", 4, 8) === "ftyp"]],
  [
    "audio/wav",
    [
      "wav",
      (b) =>
        b.toString("ascii", 0, 4) === "RIFF" &&
        b.toString("ascii", 8, 12) === "WAVE",
    ],
  ],
]);
export function audioFormat(type) {
  return formats.get(type?.split(";")[0].trim().toLowerCase());
}
let inflight = 0;
export async function transcribeAudio(bytes, mediaType, key, fetcher = fetch) {
  const baseType = mediaType?.split(";")[0].trim().toLowerCase();
  const format = audioFormat(mediaType);
  const failure = (status, error) => ({ status, body: { error } });
  if (!format)
    return failure(
      415,
      "This browser’s recording format is unsupported. Try Chrome or type instead.",
    );
  if (!Buffer.isBuffer(bytes) || bytes.length < 128 || !format[1](bytes))
    return failure(400, "No usable audio was captured. Try recording again.");
  if (bytes.length > audioLimit)
    return failure(413, "Recording is too large. Try a shorter phrase.");
  if (!key)
    return failure(
      503,
      "Voice transcription is unavailable. You can still type.",
    );
  if (inflight >= 3)
    return failure(429, "Voice is busy. Try again in a moment.");
  const form = new FormData();
  form.set("file", new Blob([bytes], { type: baseType }), "clip." + format[0]);
  form.set("model", "whisper-large-v3-turbo");
  form.set("response_format", "verbose_json");
  form.set("temperature", "0");
  inflight++;
  try {
    const upstream = await fetcher(
      "https://api.groq.com/openai/v1/audio/transcriptions",
      {
        method: "POST",
        headers: { Authorization: "Bearer " + key },
        body: form,
        signal: AbortSignal.timeout(12000),
      },
    );
    if (!upstream.ok) {
      console.warn(
        "Twiggy transcription provider HTTP status:",
        upstream.status,
      );
      if (upstream.status === 429)
        return failure(
          429,
          "Voice is busy. Try again shortly or type instead.",
        );
      return failure(
        502,
        "Voice transcription couldn’t finish. Try again or type instead.",
      );
    }
    const { text, segments } = await upstream.json();
    const transcript =
      typeof text === "string" ? text.trim().slice(0, 500) : "";
    if (
      !transcript ||
      (Array.isArray(segments) &&
        segments.length &&
        segments.every((s) => s.no_speech_prob >= 0.7))
    )
      return failure(
        422,
        "No speech detected. Try a short phrase close to your mic.",
      );
    return { status: 200, body: { text: transcript } };
  } catch {
    return failure(
      502,
      "Voice transcription couldn’t finish. Try again or type instead.",
    );
  } finally {
    inflight--;
  }
}
