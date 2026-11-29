import { detectLang } from "./lang";
import { parseSong } from "./parse";
import type { PcoSongForImport } from "./pco";
import { DEFAULT_STYLE, newId, type Lang, type Song } from "./types";

/** Turn a Planning Center song (chord chart or lyrics) into a site song. */
export function pcoToSong(p: PcoSongForImport, langChoice: Lang | "auto", linesPerSlide: number): Song | null {
  if (!p.text.trim()) return null;
  const lang: Lang = langChoice === "auto" ? (detectLang(p.text.replace(/\[[^\]]*\]/g, "")) ?? "en") : langChoice;
  const parsed = parseSong(p.text, lang, linesPerSlide);
  if (!parsed.sections.length) return null;
  const now = new Date().toISOString();
  return {
    id: newId(),
    title: p.title,
    artist: p.author ?? undefined,
    key: p.key || parsed.key,
    bpm: p.bpm ? String(p.bpm) : parsed.bpm,
    timeSignature: p.meter || parsed.timeSignature,
    sourceLang: lang,
    sections: parsed.sections,
    style: { ...DEFAULT_STYLE },
    pco: p.arrangementId
      ? { songId: p.songId, arrangementId: p.arrangementId, url: `https://services.planningcenteronline.com/songs/${p.songId}`, importedAt: now }
      : undefined,
    updatedAt: now,
  };
}
