import { toPcoChordChart } from "./chordpro";
import { friendlyError } from "./errors";
import { playOrder } from "./repeats";
import type { Song } from "./types";

export interface SendOptions {
  pro: boolean;
  chart: boolean;
  lyricPdf: boolean;
  chordPdf: boolean;
  details: boolean;
}
export const SEND_ALL: SendOptions = { pro: true, chart: true, lyricPdf: true, chordPdf: true, details: true };

export interface SendResult {
  songId: string;
  arrangementId: string;
  url: string;
  done: string[];
  warnings: string[];
}

const safeName = (t: string) => t.replace(/[\\/:*?"<>|]/g, "").trim() || "Song";

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export const songHasChords = (song: Song) =>
  song.sections.some((s) => s.slides.some((sl) => sl.chords && Object.values(sl.chords).some(Boolean)));

/**
 * Send a song to Planning Center: the .pro, PDFs, chord chart, song order and key/BPM.
 * `pcoSongId` null creates a new Planning Center song; `arrangementId` null creates a "Bilingual" arrangement.
 */
export async function sendSongToPco(
  song: Song,
  pcoSongId: string | null,
  arrangementId: string | null,
  send: SendOptions = SEND_ALL,
  onStep: (step: string) => void = () => {},
): Promise<SendResult> {
  const files: { name: string; contentType: string; base64: string }[] = [];
  const base = `${safeName(song.title)} - Bilingual`;
  if (send.pro) {
    onStep("Building the .pro file…");
    const { exportPro } = await import("./pro");
    files.push({ name: `${base}.pro`, contentType: "application/octet-stream", base64: toBase64(exportPro(song)) });
  }
  if (send.lyricPdf || send.chordPdf) {
    onStep("Making PDFs…");
    const { songPdf } = await import("./pdf");
    if (send.lyricPdf) files.push({ name: `${base} - Lyrics.pdf`, contentType: "application/pdf", base64: toBase64(await songPdf(song, false)) });
    if (send.chordPdf && songHasChords(song))
      files.push({ name: `${base} - Chords.pdf`, contentType: "application/pdf", base64: toBase64(await songPdf(song, true)) });
  }
  onStep("Sending to Planning Center…");
  const res = await fetch("/api/pco/send", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      pcoSongId,
      arrangementId: pcoSongId ? arrangementId : null,
      newSong: pcoSongId ? undefined : { title: song.title, author: song.artist },
      details: send.details ? { bpm: song.bpm, meter: song.timeSignature, key: song.key } : undefined,
      chordChart: send.chart ? toPcoChordChart(song) : undefined,
      sequence: send.chart && song.order?.length ? playOrder(song).map((s) => s.name) : undefined,
      files,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const partial = Array.isArray(data.done) && data.done.length ? ` (Done before the error: ${data.done.join(", ")}.)` : "";
    throw new Error(friendlyError(data.error, res.status) + partial);
  }
  return data as SendResult;
}
