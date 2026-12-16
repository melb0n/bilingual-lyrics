"use client";

import { Lexend } from "next/font/google";
import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Bone } from "@/components/Skeleton";
import { beatsPerBar, clockNow, reanchor, useMetronome, useTapTempo, type Anchor } from "@/components/useMetronome";
import { useStandSync } from "@/components/useStandSync";
import { midiSupported, NO_PEDAL, useMidiPedal, type PedalSwitch } from "@/components/useMidiPedal";
import PedalSimulator from "@/components/PedalSimulator";
import { chordSegments, chordedText } from "@/lib/chordpro";
import { friendlyError } from "@/lib/errors";
import type { PcoPlan } from "@/lib/pco";
import type { StandData, StandSong } from "@/lib/standTypes";
import { playOrder } from "@/lib/repeats";
import { keyDistance, transposeChord, transposeKey, usesFlats } from "@/lib/transpose";
import { LANG_NAMES, otherLang, type Lang, type Section, type Song } from "@/lib/types";

/** Lexend was designed to make reading easier, including for readers with dyslexia. */
const lexend = Lexend({ subsets: ["latin", "latin-ext"], variable: "--font-easy", display: "swap" });

/* ----------------------------- Preferences ----------------------------- */

type LangMode = Lang | "both";
interface Prefs {
  lang: LangMode | "main";
  chords: boolean;
  size: number;
  dark: boolean;
  cols: boolean;
  order: boolean;
  /** Long songs turn pages instead of scrolling. */
  paged: boolean;
  /** Metronome clicks out loud (off: silent, visual beat only). */
  click: boolean;
  awake: boolean;
  capo: number;
  /** With both languages: one under the other, or side by side like the Print sheet. */
  layout: "stacked" | "side";
  /** Easier to read (dyslexia): Lexend font, more space between letters, words and lines, softer contrast. */
  easy: boolean;
  /** Reading guide: highlight the line being read, and dim the rest a little. */
  guide: boolean;
  /** Listen for a MIDI foot pedal (e.g. iRig BlueBoard). */
  midi: boolean;
  /** The MIDI device that is the pedal ("" = one named like a pedal; "-" = none). Others are ignored. */
  midiDevice: string;
  /** Show the on-screen pedal simulator. */
  pedalSim: boolean;
  /** Turning pages: repeat a part's name at the top of a column or page it carries on into. */
  contHeads: boolean;
  /** Moves this device's click earlier (−) or later (+), in ms, to line up by ear (e.g. Bluetooth delay). */
  clickNudge: number;
}
const PREFS_KEY = "music-stand";
const defaultPrefs = (): Prefs => {
  const narrow = typeof window !== "undefined" && window.innerWidth < 640;
  return {
    lang: "main",
    chords: true,
    size: narrow ? 17 : 23,
    dark: true,
    cols: !narrow,
    order: true,
    paged: true,
    click: true,
    awake: true,
    capo: 0,
    layout: "stacked",
    easy: false,
    clickNudge: 0,
    guide: false,
    contHeads: true,
    midi: false,
    pedalSim: false,
    midiDevice: "",
  };
};
/** The solo stand (one song from the editor) keeps its own settings, starting side by side. */
const SOLO_DEFAULTS: Partial<Prefs> = { lang: "both", layout: "side" };
function readPrefs(key: string, start: Partial<Prefs> = {}): Prefs {
  const base = { ...defaultPrefs(), ...start };
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null") as Partial<Prefs> | null;
    return saved ? { ...base, ...saved } : base;
  } catch {
    return base;
  }
}
function savePrefs(key: string, p: Prefs) {
  try {
    localStorage.setItem(key, JSON.stringify(p));
  } catch {
    /* storage unavailable: settings last for this visit */
  }
}

/* ------------------------------ Song data ------------------------------ */

/** Short labels for the song order: Verse 1 → V1, Chorus → C, Coro 2 → C2, Bridge → B. */
function shortName(name: string): string {
  const m = /^\s*([^\d]+?)\s*(\d+)?\s*$/.exec(name);
  const word = (m?.[1] ?? name).toLowerCase();
  const n = m?.[2] ?? "";
  const map: [RegExp, string][] = [
    [/^pre[-\s]?(chorus|coro)/, "PC"],
    [/^(verse|verso|estrofa)/, "V"],
    [/^(chorus|coro|estribillo)/, "C"],
    [/^(bridge|puente)/, "B"],
    [/^(instrumental|inst)/, "Inst"],
    [/^(interlude|interludio)/, "Inter"],
    [/^(turnaround)/, "Turn"],
    [/^(tag)/, "Tag"],
    [/^(ending|outro|final)/, "End"],
    [/^(intro)/, "Intro"],
  ];
  const hit = map.find(([re]) => re.test(word));
  return (hit ? hit[1] : name.trim().slice(0, 6)) + n;
}

const sameSet = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((x) => b.has(x));

/** The sung order with back-to-back repeats folded: [{section, times}]. */
function orderChips(song: Song): { section: Section; times: number }[] {
  const out: { section: Section; times: number }[] = [];
  for (const s of playOrder(song)) {
    const last = out[out.length - 1];
    if (last && last.section.id === s.id) last.times++;
    else out.push({ section: s, times: 1 });
  }
  return out;
}

/* ------------------------------- Display ------------------------------- */

/** One line with chords above the syllables they're played on. */
/** Zero-width and wide spaces used by the slide format, shown as normal spaces. */
const cleanSpaces = (t: string) => t.replace(/[\u200b\u2001]/g, " ");

/**
 * Lyrics as they're read, not as they're typed under chords: "incar - nate" → "incarnate" (a chord on
 * either piece stays put), and runs of spaces become one.
 */
function tidyLine(line: string): string {
  return line
    .replace(/(\p{Ll})[ \t\u200b\u2001]*((?:\[[^\]\n]*\])?)[ \t\u200b\u2001]*-[ \t\u200b\u2001]+((?:\[[^\]\n]*\])?)(?=\p{Ll})/gu, "$1$2$3")
    .replace(/(\S)[ \t\u200b\u2001]{2,}(?=\S)/g, "$1 ");
}
/** Page markers left over from imported chord sheets ("Page 1/3"). */
const isPageMarker = (line: string) => /^\s*page\s+\d+\s*(\/|of)\s*\d+\s*$/i.test(line.replace(/\[[^\]]*\]/g, ""));

/**
 * One line with chords above the syllables they're played on. Long lines wrap between words (each
 * chord stays on its word), so text never runs into the next column.
 */
function StandLine({ line, steps, flats, chords }: { line: string; steps: number; flats: boolean; chords: boolean }) {
  const segs = chordSegments(tidyLine(line));
  const hasAny = chords && segs.some((s) => s.chord);
  const plain = cleanSpaces(segs.map((s) => s.text).join(""));
  if (!hasAny)
    return (
      <div className="stand-line mb-2 break-inside-avoid whitespace-pre-wrap leading-snug [overflow-wrap:anywhere]">
        {plain.trim() ? plain : "\u00a0"}
      </div>
    );

  // Split into pieces at spaces, then glue pieces into whole words (a chord can sit mid-word).
  const pieces: { chord?: string; text: string }[] = [];
  for (const s of segs) {
    const parts = cleanSpaces(s.text).split(/(?<=\s)/);
    parts.forEach((t, i) => pieces.push({ chord: i === 0 ? s.chord : undefined, text: t }));
  }
  const words: { chord?: string; text: string }[][] = [];
  let word: { chord?: string; text: string }[] = [];
  for (const p of pieces) {
    if (!p.text && !p.chord) continue;
    word.push(p);
    if (/\s$/.test(p.text)) {
      words.push(word);
      word = [];
    }
  }
  if (word.length) words.push(word);

  return (
    <div className="stand-line mb-2 break-inside-avoid leading-none">
      {words.map((w, i) => (
        <span key={i} className="inline-flex max-w-full align-bottom">
          {w.map((p, j) => (
            <span key={j} className="inline-flex min-w-0 flex-col">
              <span className="h-[1.15em] whitespace-pre font-mono text-[0.82em] font-bold text-[var(--chord)]">
                {p.chord ? `${transposeChord(p.chord, steps, flats)} ` : " "}
              </span>
              <span className="whitespace-pre-wrap leading-tight [overflow-wrap:anywhere]">{p.text || " "}</span>
            </span>
          ))}
        </span>
      ))}
    </div>
  );
}

function SectionBlock({
  section,
  times,
  main,
  mode,
  steps,
  flats,
  chords,
  side = false,
}: {
  section: Section;
  times: number;
  main: Lang;
  mode: LangMode;
  steps: number;
  flats: boolean;
  chords: boolean;
  /** Both languages in two columns, line for line, each with its own chords. */
  side?: boolean;
}) {
  const primary: Lang = mode === "both" ? main : mode;
  const second = otherLang(primary);
  if (side && mode === "both") {
    return (
      <section id={`sec-${section.id}`} data-name={section.name} className="mb-5 break-inside-avoid scroll-mt-16">
        <h3 className="mb-1.5 text-[0.55em] font-bold uppercase tracking-[0.08em] text-accent">
          {section.name}
          {times > 1 && <span className="ml-1.5 font-medium normal-case tracking-normal text-muted">×{times}</span>}
        </h3>
        {section.slides.map((slide) => {
          const left =
            slide[primary].trim() || slide.chords?.[primary]
              ? chordedText(slide, primary)
                  .split("\n")
                  .filter((l) => !isPageMarker(l))
              : [];
          const right =
            slide[second].trim() || slide.chords?.[second]
              ? chordedText(slide, second)
                  .split("\n")
                  .filter((l) => !isPageMarker(l))
              : [];
          return Array.from({ length: Math.max(left.length, right.length) }, (_, i) => (
            <div key={`${slide.id}-${i}`} className="stand-row grid break-inside-avoid grid-cols-2 gap-x-[5%]">
              <div className="min-w-0">
                {left[i] !== undefined && <StandLine line={left[i]} steps={steps} flats={flats} chords={chords} />}
              </div>
              <div className="min-w-0 text-[var(--second)]">
                {right[i] !== undefined && <StandLine line={right[i]} steps={steps} flats={flats} chords={chords} />}
              </div>
            </div>
          ));
        })}
      </section>
    );
  }
  return (
    <section id={`sec-${section.id}`} data-name={section.name} className="mb-5 break-inside-avoid scroll-mt-16">
      <h3 className="mb-1.5 text-[0.55em] font-bold uppercase tracking-[0.08em] text-accent">
        {section.name}
        {times > 1 && <span className="ml-1.5 font-medium normal-case tracking-normal text-muted">×{times}</span>}
      </h3>
      {section.slides.map((slide) => {
        const lines = chordedText(slide, primary)
          .split("\n")
          .filter((l) => !isPageMarker(l));
        const below = mode === "both" ? slide[second].split("\n").filter((l) => !isPageMarker(l)) : [];
        if (!slide[primary].trim() && !slide.chords?.[primary]) {
          // Nothing in this language: show the other one rather than a blank.
          if (!slide[second].trim()) return null;
          return slide[second]
            .split("\n")
            .filter((l) => !isPageMarker(l))
            .map((l, i) => (
              <div key={`${slide.id}-${i}`} className="stand-row stand-line mb-2 text-[0.9em] italic text-[var(--second)]">
                {tidyLine(l)}
              </div>
            ));
        }
        return lines.map((l, i) => (
          <div key={`${slide.id}-${i}`} className="stand-row break-inside-avoid">
            <StandLine line={l} steps={steps} flats={flats} chords={chords} />
            {below[i]?.trim() && (
              <div className="stand-line -mt-1 mb-2.5 text-[0.88em] leading-snug text-[var(--second)]">{tidyLine(below[i])}</div>
            )}
          </div>
        ));
      })}
    </section>
  );
}

/* --------------------------------- Page -------------------------------- */

function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex overflow-hidden rounded-lg border border-border bg-surface text-sm">
      {options.map(([v, l]) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          onClick={() => onChange(v)}
          className={`px-3 py-1.5 ${value === v ? "bg-accent font-semibold text-[var(--accent-fg)]" : "hover:bg-surface-2"} border-l border-border first:border-l-0`}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

function Stepper({
  label,
  value,
  onDown,
  onUp,
  mono = true,
}: {
  label?: string;
  value: string;
  onDown: () => void;
  onUp: () => void;
  mono?: boolean;
}) {
  return (
    <div className="inline-flex items-center overflow-hidden rounded-lg border border-border bg-surface text-sm">
      {label && <span className="pl-2.5 pr-1 text-[10px] font-semibold uppercase tracking-wider text-muted">{label}</span>}
      <button type="button" className="px-2.5 py-1.5 hover:bg-surface-2" onClick={onDown} aria-label={`${label ?? ""} down`}>
        −
      </button>
      <span className={`min-w-8 border-x border-border px-1.5 py-1.5 text-center font-bold ${mono ? "font-mono" : ""}`}>{value}</span>
      <button type="button" className="px-2.5 py-1.5 hover:bg-surface-2" onClick={onUp} aria-label={`${label ?? ""} up`}>
        +
      </button>
    </div>
  );
}

function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 py-1.5 text-sm">
      {label}
      <button
        type="button"
        role="switch"
        aria-checked={on}
        onClick={() => onChange(!on)}
        className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${on ? "bg-accent" : "bg-border"}`}
      >
        <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${on ? "right-0.5" : "left-0.5"}`} />
      </button>
    </label>
  );
}

/** Browser full screen for the whole stand. iPhone Safari has no full screen for web pages. */
type FsDoc = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void>;
};
type FsEl = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> };
function useFullscreen() {
  const [supported, setSupported] = useState(false);
  const [on, setOn] = useState(false);
  useEffect(() => {
    const d = document as FsDoc;
    const el = document.documentElement as FsEl;
    setSupported(Boolean(el.requestFullscreen || el.webkitRequestFullscreen));
    const sync = () => setOn(Boolean(d.fullscreenElement || d.webkitFullscreenElement));
    document.addEventListener("fullscreenchange", sync);
    document.addEventListener("webkitfullscreenchange", sync);
    return () => {
      document.removeEventListener("fullscreenchange", sync);
      document.removeEventListener("webkitfullscreenchange", sync);
    };
  }, []);
  const toggle = useCallback(() => {
    const d = document as FsDoc;
    const el = document.documentElement as FsEl;
    if (d.fullscreenElement || d.webkitFullscreenElement) {
      (d.exitFullscreen ?? d.webkitExitFullscreen)?.call(d)?.catch(() => {});
    } else {
      (el.requestFullscreen ?? el.webkitRequestFullscreen)?.call(el)?.catch(() => {});
    }
  }, []);
  return { supported, on, toggle };
}

/** Band sync: linked stands. */
function SyncIcon() {
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M4 12a8 8 0 0 1 13.7-5.6L20 8.7" />
      <path d="M20 4v4.7h-4.7" />
      <path d="M20 12a8 8 0 0 1-13.7 5.6L4 15.3" />
      <path d="M4 20v-4.7h4.7" />
    </svg>
  );
}

function MetronomeIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      className="h-4 w-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden
    >
      <path d="M6 1.5h4l3 13H3z" />
      <path d="M8 11 12 3.5" />
      <path d="M4.5 9h7" />
    </svg>
  );
}

function FullscreenIcon({ exit }: { exit: boolean }) {
  return (
    <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
      {exit ? <path d="M6 2v4H2M10 2v4h4M6 14v-4H2M10 14v-4h4" /> : <path d="M2 6V2h4M14 6V2h-4M2 10v4h4M14 10v4h-4" />}
    </svg>
  );
}

/** Wrap one site song as a one-song "plan" for the solo stand. */
function soloStand(song: Song): StandData {
  return {
    plan: {
      id: song.id,
      serviceTypeId: "",
      serviceTypeName: song.title,
      title: null,
      seriesTitle: null,
      dates: "",
      sortDate: "",
      itemsCount: 1,
      url: "",
    },
    songs: [
      {
        item: {
          id: song.id,
          type: "song",
          title: song.title,
          length: null,
          description: null,
          songId: null,
          arrangementId: null,
          arrangementName: null,
          key: song.key ?? null,
        },
        song,
        source: "site",
      },
    ],
  };
}

/** The Music Stand for one plan: chord charts for every song, in the keys chosen for the service. */
export default function MusicStand({
  endpoint,
  shared = false,
  link,
  soloSongId,
}: {
  endpoint?: string;
  shared?: boolean;
  /** The public stand link's code, when opened from one (lets band sync work without signing in). */
  link?: string;
  /** Solo stand: just this site song, opened from the editor. */
  soloSongId?: string;
}) {
  const solo = Boolean(soloSongId);
  const prefsKey = solo ? `${PREFS_KEY}-solo` : PREFS_KEY;
  const [plan, setPlan] = useState<PcoPlan | null>(null);
  const [songs, setSongs] = useState<StandSong[] | null>(null);
  const [error, setError] = useState("");
  const [index, setIndex] = useState(0);
  const [prefs, setPrefsState] = useState<Prefs | null>(null);
  const [offsets, setOffsets] = useState<Record<string, number>>({});
  /** Tempo changes per song (plan item) for this visit. */
  const [tempos, setTempos] = useState<Record<string, number>>({});
  /** This stand's own click, when it's running. */
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const [drawer, setDrawer] = useState(false);
  const full = useFullscreen();
  const toggleFull = full.toggle;
  // Band sync: one stand leads; followers' stands go where the leader goes until they move on their own.
  const sync = useStandSync(!solo && plan ? `${plan.serviceTypeId}/${plan.id}` : null, link);
  const following = sync.role === "following";
  const [paused, setPaused] = useState(false);
  const manual = useRef(() => {});
  manual.current = () => {
    if (following) setPaused(true);
    setPinned(null);
  };
  /** The part the leader tapped, so followers go to that part rather than the top of the page. */
  const [pinned, setPinned] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => setPrefsState(readPrefs(prefsKey, solo ? SOLO_DEFAULTS : {})), [prefsKey, solo]);
  const setPrefs = (patch: Partial<Prefs>) =>
    setPrefsState((p) => {
      const next = { ...(p ?? defaultPrefs()), ...patch };
      savePrefs(prefsKey, next);
      return next;
    });

  // Load the plan and its songs (the site's version when there is one, else Planning Center's chart).
  useEffect(() => {
    const url = soloSongId ? `/api/songs/${encodeURIComponent(soloSongId)}` : endpoint!;
    fetch(url, { cache: "no-store" })
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(friendlyError(data.error, r.status));
        const { plan, songs: loaded } = soloSongId ? soloStand(data as Song) : (data as StandData);
        setPlan(plan);
        setSongs(loaded);
        // Start each song in the key chosen for this service.
        const start: Record<string, number> = {};
        for (const s of loaded) if (s.song?.key && s.item.key) start[s.item.id] = keyDistance(s.song.key, s.item.key);
        setOffsets(start);
      })
      .catch((e) => setError((e as Error).message));
  }, [endpoint, soloSongId]);

  const current = songs?.[index] ?? null;
  // Pages: the chart flows into columns of the screen's height; each page is one screen wide.
  const [page, setPage] = useState(0);
  const [pages, setPages] = useState(1);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const pagerRef = useRef<HTMLDivElement>(null);
  const flowRef = useRef<HTMLDivElement>(null);
  const GAP = 40;
  const step = box.w + GAP;
  const paged = Boolean(prefs?.paged);
  const go = useCallback(
    (i: number) => {
      if (!songs) return;
      manual.current();
      setIndex(Math.max(0, Math.min(songs.length - 1, i)));
      setPage(0);
      scroller.current?.scrollTo({ top: 0 });
    },
    [songs],
  );

  /** Next/previous page, moving on to the next/previous song at either end. */
  const turn = useCallback(
    (dir: 1 | -1) => {
      manual.current();
      if (paged && dir === 1 && page < pages - 1) return setPage(page + 1);
      if (paged && dir === -1 && page > 0) return setPage(page - 1);
      go(index + dir);
    },
    [paged, page, pages, go, index],
  );

  // MIDI foot pedal: A previous page, B next page, C previous song, D next song.
  const pedalPress = useRef<(s: PedalSwitch) => void>(() => {});
  pedalPress.current = (s) => {
    if (s === "A") turn(-1);
    else if (s === "B") turn(1);
    else if (s === "C") go(index - 1);
    else go(index + 1);
  };
  const pedal = useMidiPedal(Boolean(prefs?.midi), prefs?.midiDevice ?? "", (s) => pedalPress.current(s));
  const guideKeys = useRef(false);
  const guideStep = useRef<(d: 1 | -1) => void>(() => {});
  // Arrow keys / Page keys turn pages, then change songs.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest("input, select, textarea")) return;
      // Reading guide: Down and Up move it a line.
      if (guideKeys.current && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault();
        guideStep.current(e.key === "ArrowDown" ? 1 : -1);
        return;
      }
      // Page turner pedals usually send arrows or Page Up/Down.
      const fwd = ["ArrowRight", "PageDown"].concat(paged ? ["ArrowDown", " "] : []);
      const back = ["ArrowLeft", "PageUp"].concat(paged ? ["ArrowUp"] : []);
      if (fwd.includes(e.key)) {
        e.preventDefault();
        turn(1);
      }
      if (back.includes(e.key)) {
        e.preventDefault();
        turn(-1);
      }
      if (e.key === "Escape") setDrawer(false);
      if (e.key === "f" || e.key === "F") toggleFull();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [turn, paged, toggleFull]);

  // Keep the screen awake while the stand is open (where the browser allows it).
  useEffect(() => {
    if (!prefs?.awake || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    const request = () =>
      navigator.wakeLock
        .request("screen")
        .then((l) => (lock = l))
        .catch(() => {});
    request();
    const onVisible = () => document.visibilityState === "visible" && request();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      lock?.release().catch(() => {});
    };
  }, [prefs?.awake]);

  const view = useMemo(() => {
    if (!current?.song || !prefs) return null;
    const song = current.song;
    const offset = offsets[current.item.id] ?? 0;
    const baseKey = song.key || current.item.key || "";
    const key = baseKey ? transposeKey(baseKey, offset) : "";
    const shapes = key && prefs.capo ? transposeKey(key, -prefs.capo) : key;
    const steps = offset - prefs.capo;
    const flats = usesFlats(shapes || key);
    const mode: LangMode = prefs.lang === "main" ? song.sourceLang : prefs.lang;
    const chips = orderChips(song);
    const times = new Map<string, number>();
    for (const s of playOrder(song)) times.set(s.id, (times.get(s.id) ?? 0) + 1);
    const hasSecond = song.sections.some((s) => s.slides.some((sl) => sl[otherLang(song.sourceLang)].trim()));
    return {
      song,
      key,
      shapes,
      steps,
      flats,
      mode,
      chips,
      times,
      hasSecond,
      offset,
    };
  }, [current, prefs, offsets]);

  // Measure the page area, and how many pages the chart needs at this size.
  useLayoutEffect(() => {
    const el = pagerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setBox({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, [paged, view]);
  // A web font arriving after the first layout changes how much fits on a page: measure again.
  const [fontsLoaded, setFontsLoaded] = useState(0);
  useEffect(() => {
    if (!prefs?.easy || typeof document === "undefined" || !document.fonts) return;
    let live = true;
    document.fonts.ready.then(() => live && setFontsLoaded((n) => n + 1));
    return () => {
      live = false;
    };
  }, [prefs?.easy]);
  /**
   * Continuation headers: a part that carries on into the next column or page gets its name repeated at
   * the top there. Adding a header can push lines along, so repeat until the layout settles.
   */
  const markContinued = (flow: HTMLElement) => {
    flow.querySelectorAll("[data-cont]").forEach((el) => el.removeAttribute("data-cont"));
    if (!prefs?.contHeads) return;
    const colW = twoCols ? (box.w - GAP) / 2 : box.w;
    const pitch = colW + GAP;
    for (let pass = 0; pass < 4; pass++) {
      const left = flow.getBoundingClientRect().left;
      const want = new Map<Element, string>();
      for (const sec of Array.from(flow.querySelectorAll<HTMLElement>("section[data-name]"))) {
        let col = -1;
        for (const row of Array.from(sec.querySelectorAll<HTMLElement>(".stand-row"))) {
          const r = row.getClientRects()[0];
          if (!r) continue;
          const c = Math.floor((r.left + r.width / 2 - left) / pitch);
          if (col >= 0 && c !== col) want.set(row, sec.dataset.name ?? "");
          col = c;
        }
      }
      const have = Array.from(flow.querySelectorAll("[data-cont]"));
      if (have.length === want.size && have.every((el) => want.has(el))) return;
      have.forEach((el) => el.removeAttribute("data-cont"));
      want.forEach((name, el) => el.setAttribute("data-cont", name));
    }
  };
  useLayoutEffect(() => {
    const flow = flowRef.current;
    if (!paged || !flow || !box.w) return setPages(1);
    markContinued(flow);
    // The chart's own box moves with the page shift, so this is a position from the chart's start.
    const left = flow.getBoundingClientRect().left;
    let right = 0;
    for (const child of Array.from(flow.children))
      for (const r of Array.from(child.getClientRects())) right = Math.max(right, r.right - left);
    const n = Math.max(1, Math.ceil((right - 1) / step));
    setPages(n);
    if (page > n - 1) setPage(n - 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paged, view, box, prefs?.size, prefs?.chords, prefs?.cols, prefs?.easy, prefs?.layout, prefs?.contHeads, fontsLoaded]);

  // Which parts of the song are on screen now, to light up their song order buttons.
  const [onScreen, setOnScreen] = useState<Set<string>>(new Set());
  const [pageStart, setPageStart] = useState<string | null>(null);
  useLayoutEffect(() => {
    const flow = flowRef.current;
    if (!paged || !flow || !step) return;
    const origin = flow.getBoundingClientRect().left;
    const ids = new Set<string>();
    let start: string | null = null;
    for (const child of Array.from(flow.children)) {
      const rects = Array.from(child.getClientRects()).filter((r) => r.width > 0);
      const id = child.id.replace(/^sec-/, "");
      for (const r of rects) if (Math.floor((r.left - origin + 1) / step) === page) ids.add(id);
      // The first part that begins on this page (not one carried over from the page before).
      if (!start && rects[0] && Math.floor((rects[0].left - origin + 1) / step) === page) start = id;
    }
    setOnScreen((old) => (sameSet(old, ids) ? old : ids));
    setPageStart(start);
  }, [paged, page, pages, step, view, prefs?.easy, fontsLoaded]);
  useEffect(() => {
    const root = scroller.current;
    if (paged || !root || !view) return;
    const shown = new Set<string>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const id = e.target.id.replace(/^sec-/, "");
          if (e.isIntersecting) shown.add(id);
          else shown.delete(id);
        }
        setOnScreen(new Set(shown));
      },
      // Ignore the strip under the sticky song order buttons.
      { root, rootMargin: "-56px 0px 0px 0px" },
    );
    root.querySelectorAll("section[id^='sec-']").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [paged, view, prefs?.size, prefs?.cols]);

  /** Show a section: its page when paged, else scroll to it. */
  const showSection = (id: string) => {
    const el = document.getElementById(`sec-${id}`);
    const flow = flowRef.current;
    if (!el) return;
    if (!paged || !flow) return el.scrollIntoView({ behavior: "smooth", block: "start" });
    const x = el.getClientRects()[0]?.left - flow.getBoundingClientRect().left;
    setPage(Math.max(0, Math.min(pages - 1, Math.floor((x + 1) / step))));
  };

  // Leading: share the song, the part on screen, the key and the tempo.
  const leaderSection = (() => {
    if (!view) return undefined;
    if (pinned && onScreen.has(pinned)) return pinned;
    if (paged && pageStart) return pageStart;
    return view.song.sections.find((s) => onScreen.has(s.id))?.id;
  })();
  const publish = sync.publish;
  const syncBpm = (current && tempos[current.item.id]) || Math.round(parseFloat(view?.song.bpm ?? "")) || undefined;
  useEffect(() => {
    if (!current) return;
    // The leader's click is shared too: followers linked on the Wi-Fi click on the same beat.
    const metro = anchor ? { startAt: anchor.startAt, bpm: anchor.bpm } : null;
    publish({ item: current.item.id, section: leaderSection, offset: offsets[current.item.id] ?? 0, bpm: syncBpm, metro });
  }, [publish, current, leaderSection, offsets, syncBpm, sync.role, anchor]);

  // Following: go where the leader is. A key or tempo the leader changes overrides your own; one they
  // didn't change stays as you set it.
  const applied = useRef<{ item?: string; offset?: number; bpm?: number }>({});
  useEffect(() => {
    applied.current = {};
    setPaused(false);
  }, [sync.role]);
  useEffect(() => {
    if (!paused) applied.current = {};
  }, [paused]);
  const lead = sync.state;
  useEffect(() => {
    if (!following || paused || !lead?.leader || !lead.item || !songs) return;
    const item = lead.item;
    const was = applied.current;
    if (item !== was.item) {
      const i = songs.findIndex((s) => s.item.id === item);
      if (i >= 0 && i !== index) {
        setIndex(i);
        setPage(0);
        scroller.current?.scrollTo({ top: 0 });
      }
    }
    if (lead.offset !== undefined && (lead.offset !== was.offset || item !== was.item)) {
      const off = lead.offset;
      setOffsets((o) => (o[item] === off ? o : { ...o, [item]: off }));
    }
    if (lead.bpm && (lead.bpm !== was.bpm || item !== was.item)) {
      const b = lead.bpm;
      setTempos((t) => (t[item] === b ? t : { ...t, [item]: b }));
    }
    applied.current = { item, offset: lead.offset, bpm: lead.bpm };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [following, paused, sync.rev, lead?.leader?.id, songs]);
  // ...and to the leader's part, once that song is laid out (and again if the screen changes size).
  useLayoutEffect(() => {
    if (!following || paused || !lead?.leader || !lead.section || current?.item.id !== lead.item) return;
    showSection(lead.section);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [following, paused, sync.rev, lead?.section, current?.item.id, pages, step]);

  /* Reading guide: one line (with its translation) highlighted at a time. */
  const guideOn = Boolean(prefs?.guide);
  guideKeys.current = guideOn;
  const [guide, setGuide] = useState(0);
  const chartRoot = () => (paged ? flowRef.current : scroller.current);
  const guideRows = () => Array.from(chartRoot()?.querySelectorAll<HTMLElement>(".stand-row") ?? []).filter((r) => r.textContent?.trim());
  const rowPage = (el: HTMLElement) => {
    const flow = flowRef.current;
    const r = el.getClientRects()[0];
    if (!flow || !r || !step) return 0;
    // By its middle: the highlight's padding reaches a little past the column's edge.
    return Math.floor((r.left + r.width / 2 - flow.getBoundingClientRect().left) / step);
  };
  /** Put the guide on row i, turning to its page (or scrolling to it) when it's out of view. */
  const placeGuide = (i: number) => {
    const rows = guideRows();
    if (!rows.length) return;
    const n = Math.max(0, Math.min(rows.length - 1, i));
    setGuide(n);
    const el = rows[n];
    if (paged) {
      const p = rowPage(el);
      if (p !== page) {
        manual.current();
        setPage(Math.max(0, Math.min(pages - 1, p)));
      }
    } else el.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };
  const moveGuide = (d: 1 | -1) => placeGuide(guide + d);
  guideStep.current = moveGuide;
  /** A tap on a line moves the guide there. Returns true when it did. */
  const pickGuide = (target: EventTarget) => {
    if (!guideOn) return false;
    const row = (target as HTMLElement).closest?.(".stand-row");
    const i = row ? guideRows().indexOf(row as HTMLElement) : -1;
    if (i < 0) return false;
    setGuide(i);
    return true;
  };
  // A new song starts the guide at its first line.
  useEffect(() => setGuide(0), [index]);
  // Turning a page some other way (a tap, a pedal, the leader) puts the guide on that page's first line.
  useLayoutEffect(() => {
    if (!guideOn || !paged) return;
    const rows = guideRows();
    if (rows[guide] && rowPage(rows[guide]) === page) return;
    const first = rows.findIndex((r) => rowPage(r) === page);
    if (first >= 0) setGuide(first);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, guideOn, paged, pages, step]);
  // Mark the guided line (after every render, since the chart re-renders as settings change).
  useEffect(() => {
    const root = chartRoot();
    if (!root) return;
    root.querySelectorAll("[data-guide]").forEach((el) => el.removeAttribute("data-guide"));
    if (guideOn) guideRows()[guide]?.setAttribute("data-guide", "");
  });

  // Tap the left or right side of the chart, or swipe, to turn pages.
  const touch = useRef<{ x: number; y: number } | null>(null);
  const onChartClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button, a")) return;
    if (pickGuide(e.target)) return;
    const r = e.currentTarget.getBoundingClientRect();
    const f = (e.clientX - r.left) / r.width;
    if (f < 0.33) turn(-1);
    else if (f > 0.67) turn(1);
  };
  const onTouchStart = (e: React.TouchEvent) => (touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY });
  const onTouchEnd = (e: React.TouchEvent) => {
    const t = touch.current;
    touch.current = null;
    if (!t) return;
    const dx = e.changedTouches[0].clientX - t.x;
    const dy = e.changedTouches[0].clientY - t.y;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) turn(dx < 0 ? 1 : -1);
    // Reading guide: swipe up for the next line, down for the one before.
    else if (guideOn && paged && Math.abs(dy) > 40 && Math.abs(dy) > Math.abs(dx) * 1.5) moveGuide(dy < 0 ? 1 : -1);
  };
  const partsNav = view && prefs?.order && view.chips.length > 1 && (
    <nav
      aria-label="Song parts"
      className={`flex flex-wrap items-center gap-1.5 ${paged ? "sm:justify-end" : "sticky -top-4 z-10 -mx-4 mt-3 bg-background px-4 py-2 sm:-mx-6 sm:px-6"}`}
    >
      {view.chips.map((c, i) => {
        const here = onScreen.has(c.section.id);
        return (
          <button
            key={i}
            type="button"
            title={`${here ? "On screen: " : "Go to "}${c.section.name}`}
            aria-current={here ? "location" : undefined}
            onClick={() => {
              manual.current();
              setPinned(c.section.id);
              showSection(c.section.id);
            }}
            className={`rounded-md border px-2 py-1 text-xs font-semibold transition-colors ${
              here ? "border-accent bg-accent text-[var(--accent-fg)]" : "border-border text-muted hover:border-accent hover:text-accent"
            }`}
          >
            {shortName(c.section.name)}
            {c.times > 1 && ` ×${c.times}`}
          </button>
        );
      })}
    </nav>
  );
  // Side by side: both languages in two columns, so the page itself is one column.
  const side = view?.mode === "both" && prefs?.layout === "side";
  const twoCols = Boolean(prefs?.cols) && box.w >= 700 && !side;
  type View = "en" | "es" | "both" | "side";
  const langView: View = side ? "side" : ((prefs?.lang === "main" ? (view?.song.sourceLang ?? "en") : prefs?.lang) ?? "en");
  const viewOptions: [View, string][] = [
    ["en", "EN"],
    ["es", "ES"],
    ["both", "Both"],
    ["side", "Side by side"],
  ];
  const chooseView = (v: View) =>
    setPrefs(v === "side" ? { lang: "both", layout: "side" } : v === "both" ? { lang: "both", layout: "stacked" } : { lang: v });

  // Metronome: the song's BPM, adjustable per song for this visit. It stops when the song changes.
  const songBpm = Math.round(parseFloat(view?.song.bpm ?? "")) || 0;
  const bpm = (current && tempos[current.item.id]) || songBpm;
  const beats = beatsPerBar(view?.song.timeSignature);
  // Following on a direct Wi-Fi link: the leader's click, moved onto this stand's clock. Joining takes
  // one tap (browsers only allow sound after a tap); after that it starts and stops with the leader's.
  const [joined, setJoined] = useState(false);
  const leaderClick = following && sync.clockOffset !== null && sync.state?.metro ? sync.state.metro : null;
  const sharedClick =
    leaderClick && sync.clockOffset !== null ? { startAt: leaderClick.startAt - sync.clockOffset, bpm: leaderClick.bpm } : null;
  const metro = useMetronome(sharedClick && joined ? sharedClick : anchor, beats, prefs?.click ?? true, prefs?.clickNudge ?? 0);
  const unlockClick = metro.unlock;
  /** The metronome button: join or leave the leader's click while it's playing, else start or stop this stand's own. */
  const toggleClick = () => {
    unlockClick();
    if (sharedClick) {
      setJoined((j) => !j);
      setAnchor(null);
      return;
    }
    setAnchor((a) => (a ? null : { startAt: clockNow() + 120, bpm: bpm || 100 }));
  };
  // A new song stops the click; a tempo change keeps it going, from the next beat.
  useEffect(() => setAnchor(null), [index]);
  // A new song opens in its own main language: EN or ES picked for one song doesn't carry over.
  // (Both and Side by side stay, since they show the main language first anyway.)
  useEffect(
    () =>
      setPrefsState((p) => {
        if (!p || (p.lang !== "en" && p.lang !== "es")) return p;
        const next = { ...p, lang: "main" as const };
        savePrefs(prefsKey, next);
        return next;
      }),
    [index, prefsKey],
  );
  useEffect(() => setAnchor((a) => (a && bpm && a.bpm !== bpm ? reanchor(a, bpm) : a)), [bpm]);
  const tap = useTapTempo();
  const setBpm = (v: number) => current && setTempos((t) => ({ ...t, [current.item.id]: Math.min(Math.max(Math.round(v), 30), 300) }));
  const sectionBlocks =
    view &&
    prefs &&
    view.song.sections.map((s) => (
      <SectionBlock
        key={s.id}
        section={s}
        times={view.times.get(s.id) ?? 1}
        main={view.song.sourceLang}
        mode={view.mode}
        steps={view.steps}
        flats={view.flats}
        chords={prefs.chords}
        side={side}
      />
    ));

  const next = songs?.[index + 1];
  const theme = `stand ${prefs?.dark ? "stand-dark" : ""} ${prefs?.easy ? `stand-easy ${lexend.variable}` : ""}`;

  const setOffset = (d: number) =>
    current &&
    setOffsets((o) => {
      let v = (o[current.item.id] ?? 0) + d;
      if (v > 6) v -= 12;
      if (v < -5) v += 12;
      return { ...o, [current.item.id]: v };
    });

  /* ------------------------------ Render ------------------------------ */

  if (error) {
    return (
      <main className="mx-auto max-w-xl space-y-3 px-4 py-10">
        {!shared && (
          <Link href="/plans" className="text-sm text-muted hover:text-foreground">
            ← Plans
          </Link>
        )}
        <p className="rounded-lg bg-red-500/10 p-3 text-sm text-red-600">{error}</p>
      </main>
    );
  }

  return (
    <div className={`${theme} flex h-dvh flex-col bg-background text-foreground`}>
      {/* Top bar */}
      <header className="flex flex-wrap items-center gap-2 border-b border-border bg-surface px-3 py-2 sm:px-4">
        {!shared && (
          <Link
            href={solo ? `/songs/${soloSongId}` : "/plans"}
            className="shrink-0 text-sm text-muted hover:text-foreground"
            title={solo ? "Back to the song" : "Back to Plans"}
          >
            ← <span className="hidden sm:inline">{solo ? "Song" : "Plans"}</span>
          </Link>
        )}
        <div className="min-w-0 flex-1">
          {plan ? (
            <>
              <div className="truncate text-[15px] font-semibold tracking-tight">{plan.serviceTypeName}</div>
              <div className="truncate text-xs text-muted">
                {solo ? "Solo Music Stand" : plan.dates}
                {songs && !solo && ` · ${songs.length} song${songs.length === 1 ? "" : "s"}`}
              </div>
            </>
          ) : (
            <div className="space-y-1.5">
              <Bone className="h-4 w-36" />
              <Bone className="h-3 w-48" />
            </div>
          )}
        </div>
        {view && prefs && (
          <>
            {bpm > 0 && (
              <button
                type="button"
                onClick={toggleClick}
                aria-pressed={metro.running}
                aria-label={metro.running ? `Stop metronome (${bpm} BPM)` : `Start metronome at ${bpm} BPM`}
                title={metro.running ? "Stop metronome" : "Start metronome"}
                className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-sm font-semibold transition-colors ${
                  metro.running ? "border-accent bg-accent/15" : "border-border bg-surface hover:bg-surface-2"
                }`}
              >
                <MetronomeIcon />
                <span className="font-mono tabular-nums">{bpm}</span>
                {metro.running && (
                  <span className="ml-0.5 hidden gap-1 sm:flex" aria-hidden>
                    {Array.from({ length: beats }, (_, i) => (
                      <span
                        key={i}
                        className={`h-2 w-2 rounded-full transition-colors duration-75 ${
                          i === metro.beat ? (i === 0 ? "bg-[var(--chord)]" : "bg-accent") : "bg-border"
                        }`}
                      />
                    ))}
                  </span>
                )}
              </button>
            )}
            <Stepper label="Key" value={view.key || "—"} onDown={() => setOffset(-1)} onUp={() => setOffset(1)} />
            <div className="hidden md:block">
              <Segmented label="Language" value={langView} options={viewOptions} onChange={chooseView} />
            </div>
            <div className="hidden lg:block">
              <Segmented
                label="Show"
                value={prefs.chords ? "chords" : "lyrics"}
                options={[
                  ["chords", "Chords"],
                  ["lyrics", "Lyrics"],
                ]}
                onChange={(v) => setPrefs({ chords: v === "chords" })}
              />
            </div>
            <div className="hidden md:inline-flex overflow-hidden rounded-lg border border-border bg-surface text-sm">
              <button
                type="button"
                className="px-3 py-1.5 hover:bg-surface-2"
                onClick={() => setPrefs({ size: Math.max(12, prefs.size - 2) })}
                aria-label="Smaller text"
              >
                A−
              </button>
              <button
                type="button"
                className="border-l border-border px-3 py-1.5 hover:bg-surface-2"
                onClick={() => setPrefs({ size: Math.min(48, prefs.size + 2) })}
                aria-label="Larger text"
              >
                A+
              </button>
            </div>
          </>
        )}
        {sync.enabled && (
          <button
            type="button"
            onClick={() => (sync.role === "off" && sync.otherLeader ? sync.follow() : setDrawer(true))}
            title={
              sync.role === "leading"
                ? "You're leading the band"
                : following
                  ? `Following ${sync.leader?.name ?? "the leader"} (${sync.conn === "direct" ? "linked on the Wi-Fi" : "not linked yet"})`
                  : sync.otherLeader
                    ? `Follow ${sync.otherLeader.name}: go where they go`
                    : "Band sync: lead or follow"
            }
            className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-sm font-semibold transition-colors ${
              sync.role !== "off"
                ? "border-accent bg-accent/15"
                : sync.otherLeader
                  ? "border-accent text-accent hover:bg-accent/10"
                  : "border-border bg-surface hover:bg-surface-2"
            }`}
          >
            {sync.role !== "off" ? (
              <span
                className={`h-2 w-2 rounded-full ${sync.role === "leading" || (sync.conn === "direct" && !paused) ? "bg-emerald-400" : "bg-amber-400"}`}
                aria-hidden
              />
            ) : (
              <SyncIcon />
            )}
            <span className={sync.role === "off" && !sync.otherLeader ? "hidden xl:inline" : "max-w-[9rem] truncate"}>
              {sync.role === "leading"
                ? "Leading"
                : following
                  ? sync.leader
                    ? `Following ${sync.leader.name}`
                    : "Following"
                  : sync.otherLeader
                    ? `Follow ${sync.otherLeader.name}`
                    : "Sync"}
            </span>
          </button>
        )}
        {full.supported && (
          <button
            type="button"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-border bg-surface hover:bg-surface-2"
            aria-label={full.on ? "Exit full screen" : "Full screen"}
            title={full.on ? "Exit full screen (Esc)" : "Full screen (F)"}
            onClick={full.toggle}
          >
            <FullscreenIcon exit={full.on} />
          </button>
        )}
        <button
          type="button"
          className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-border bg-surface hover:bg-surface-2"
          aria-label="Setlist and display settings"
          aria-expanded={drawer}
          onClick={() => setDrawer(true)}
        >
          ☰
        </button>
      </header>

      {/* Band sync notices */}
      {following && paused && sync.leader && (
        <div className="flex shrink-0 items-center justify-center gap-3 border-b border-border bg-amber-400/12 px-3 py-1.5 text-sm">
          <span>You moved on your own.</span>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => setPaused(false)}>
            Back to {sync.leader.name}
          </button>
        </div>
      )}
      {sharedClick && !joined && (
        <div className="flex shrink-0 items-center justify-center gap-3 border-b border-border bg-accent/12 px-3 py-1.5 text-sm">
          <span>
            {sync.leader?.name ?? "The leader"} started the click ({sharedClick.bpm} BPM).
          </span>
          <button type="button" className="btn btn-sm btn-primary" onClick={toggleClick}>
            Join the click
          </button>
        </div>
      )}
      {following && sync.leader && sync.conn === "connecting" && (
        <div className="shrink-0 border-b border-border bg-surface-2 px-3 py-1.5 text-center text-sm text-muted">
          Linking to {sync.leader.name}&apos;s stand on the Wi-Fi…
        </div>
      )}
      {following && sync.leader && sync.conn === "unlinked" && (
        <div className="flex shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-border bg-amber-400/12 px-3 py-1.5 text-center text-sm">
          <span>
            Can&apos;t link to {sync.leader.name}&apos;s stand. Both need to be on the same Wi-Fi, and it has to let devices reach each
            other (guest networks often don&apos;t).
          </span>
          <button type="button" className="btn btn-sm" onClick={sync.retryLink}>
            Try again
          </button>
        </div>
      )}
      {following && !sync.leader && (
        <div className="shrink-0 border-b border-border bg-surface-2 px-3 py-1.5 text-center text-sm text-muted">
          Waiting for someone to lead… Your stand will follow as soon as they do.
        </div>
      )}
      {sync.role === "off" && sync.error && !drawer && (
        <div className="shrink-0 border-b border-border bg-amber-400/12 px-3 py-1.5 text-center text-sm">{sync.error}</div>
      )}

      {/* Metronome pulse: a bar the whole band can see, restarting its fade on every beat */}
      {metro.running && (
        <div
          aria-hidden
          key={metro.beat < 0 ? "idle" : `beat-${metro.beat}-${metro.count}`}
          className={`h-1 shrink-0 ${metro.beat === 0 ? "bg-[var(--chord)]" : "bg-accent"} ${metro.beat < 0 ? "opacity-0" : ""}`}
          style={metro.beat < 0 ? undefined : { animation: "stand-pulse 0.3s ease-out forwards" }}
        />
      )}

      {/* Song tabs */}
      {songs && songs.length > 0 && !solo && (
        <nav aria-label="Songs" className="flex gap-1.5 overflow-x-auto border-b border-border bg-surface px-3 py-2 sm:px-4">
          {songs.map((s, i) => {
            const k = s.song?.key ? transposeKey(s.song.key, offsets[s.item.id] ?? 0) : s.item.key;
            return (
              <button
                key={s.item.id}
                type="button"
                aria-current={i === index ? "true" : undefined}
                onClick={() => go(i)}
                className={`inline-flex shrink-0 items-center gap-2 rounded-full border px-3 py-1 text-[13px] transition-colors ${
                  i === index
                    ? "border-accent bg-accent/12 font-semibold text-foreground"
                    : "border-border text-muted hover:text-foreground"
                }`}
              >
                <span className="font-mono text-[11px]">{i + 1}</span>
                {s.item.title}
                {k && <span className="rounded bg-surface-2 px-1.5 font-mono text-[11px] font-bold text-foreground">{k}</span>}
              </button>
            );
          })}
        </nav>
      )}

      {/* Chart */}
      <main
        ref={scroller}
        onClick={(e) => !paged && pickGuide(e.target)}
        className={`min-h-0 flex-1 px-4 py-4 sm:px-6 ${paged && view ? "flex flex-col overflow-hidden" : "overflow-y-auto"} ${guideOn ? "stand-guide" : ""}`}
      >
        {!songs || !prefs ? (
          <div className="space-y-3" role="status" aria-label="Loading the Music Stand">
            <Bone className="h-7 w-72 max-w-full" />
            <div className="flex gap-2">
              <Bone className="h-6 w-20 rounded-full" />
              <Bone className="h-6 w-16 rounded-full" />
              <Bone className="h-6 w-28 rounded-full" />
            </div>
            <div className="grid gap-8 pt-3 md:grid-cols-2">
              {[0, 1].map((c) => (
                <div key={c} className="space-y-4">
                  {[0, 1, 2, 3].map((i) => (
                    <div key={i} className="space-y-1.5">
                      <Bone className="h-3 w-40" />
                      <Bone className="h-5 w-full" />
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
        ) : songs.length === 0 ? (
          <div className="card mx-auto mt-10 max-w-md text-center text-muted">This plan has no songs yet.</div>
        ) : !view ? (
          <div className="card mx-auto mt-10 max-w-md space-y-1 text-center">
            <div className="font-semibold">{current?.item.title}</div>
            <p className="text-sm text-muted">
              {current?.error ?? "No chord chart or lyrics for this song in Planning Center or on the site."}
            </p>
          </div>
        ) : (
          <article className={paged ? "flex min-h-0 flex-1 flex-col" : ""}>
            {/* Title on the left; details and song parts on the right when there's room, else below. */}
            <div className="flex flex-wrap items-start gap-x-6 gap-y-2">
              <div className="min-w-0">
                <h1 className="text-2xl font-semibold leading-tight tracking-tight sm:text-[26px]">{view.song.title}</h1>
                {view.song.translatedTitle && <div className="mt-0.5 text-sm text-muted">{view.song.translatedTitle}</div>}
              </div>
              <div className="flex min-w-[min(100%,18rem)] flex-1 flex-col gap-2 sm:items-end">
                <div className="flex flex-wrap gap-1.5 text-xs sm:justify-end">
                  {view.key && (
                    <span className="rounded-full bg-surface-2 px-2 py-0.5 font-semibold">
                      Key of <span className="font-mono">{view.key}</span>
                      {prefs.capo > 0 && ` · capo ${prefs.capo} (${view.shapes} shapes)`}
                    </span>
                  )}
                  {view.song.bpm && <span className="rounded-full bg-surface-2 px-2 py-0.5 text-muted">{view.song.bpm} BPM</span>}
                  {view.song.timeSignature && (
                    <span className="rounded-full bg-surface-2 px-2 py-0.5 text-muted">{view.song.timeSignature}</span>
                  )}
                  {view.song.artist && <span className="rounded-full bg-surface-2 px-2 py-0.5 text-muted">{view.song.artist}</span>}
                  {current?.item.arrangementName && (
                    <span className="rounded-full bg-surface-2 px-2 py-0.5 text-muted">Arrangement: {current.item.arrangementName}</span>
                  )}
                  {current?.source === "pco" && !shared && (
                    <span className="rounded-full bg-warning/12 px-2 py-0.5 font-medium text-warning">
                      Planning Center chart · not on the site
                    </span>
                  )}
                  {view.mode !== view.song.sourceLang && !view.hasSecond && (
                    <span className="rounded-full bg-warning/12 px-2 py-0.5 font-medium text-warning">No translation yet</span>
                  )}
                </div>
                {paged && partsNav}
              </div>
            </div>
            {!paged && partsNav}

            {side && (
              <div className="mt-4 grid grid-cols-2 gap-x-[5%] border-b border-border pb-1 text-[11px] font-bold uppercase tracking-[0.08em] text-muted">
                <div>{LANG_NAMES[view.song.sourceLang]}</div>
                <div>{LANG_NAMES[otherLang(view.song.sourceLang)]}</div>
              </div>
            )}
            {paged ? (
              <div
                ref={pagerRef}
                className="relative mt-4 min-h-0 flex-1 cursor-default select-none overflow-hidden"
                onClick={onChartClick}
                onTouchStart={onTouchStart}
                onTouchEnd={onTouchEnd}
              >
                <div
                  ref={flowRef}
                  className="transition-transform duration-200 ease-out"
                  style={{
                    fontSize: `${prefs.size}px`,
                    width: box.w || "100%",
                    height: Math.max(box.h - 28, 100),
                    columnCount: twoCols ? 2 : 1,
                    columnGap: GAP,
                    columnFill: "auto",
                    transform: `translateX(${-page * step}px)`,
                  }}
                >
                  {sectionBlocks}
                </div>
                {pages > 1 && (
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 flex h-7 items-center justify-center gap-2 text-xs text-muted">
                    {Array.from({ length: pages }, (_, i) => (
                      <span key={i} className={`h-1.5 w-1.5 rounded-full ${i === page ? "bg-accent" : "bg-border"}`} />
                    ))}
                    <span className="ml-1 font-medium">
                      Page {page + 1} of {pages}
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <div className={`mt-5 ${prefs.cols && !side ? "md:columns-2 md:gap-10" : ""}`} style={{ fontSize: `${prefs.size}px` }}>
                {view.song.sections.map((s) => (
                  <SectionBlock
                    key={s.id}
                    section={s}
                    times={view.times.get(s.id) ?? 1}
                    main={view.song.sourceLang}
                    mode={view.mode}
                    steps={view.steps}
                    flats={view.flats}
                    chords={prefs.chords}
                    side={side}
                  />
                ))}
              </div>
            )}
          </article>
        )}
      </main>

      {/* Footer */}
      {songs && songs.length > 0 && (
        <footer className="flex items-center gap-2 border-t border-border bg-surface px-3 py-2 text-sm sm:px-4">
          <button
            type="button"
            className="btn"
            disabled={index === 0 && page === 0}
            onClick={() => turn(-1)}
            aria-label={paged && page > 0 ? "Previous page" : "Previous song"}
          >
            ‹ <span className="hidden sm:inline">{paged && page > 0 ? "Back" : "Prev"}</span>
          </button>
          {!solo && (
            <span className="hidden text-muted sm:inline">
              Song {index + 1} of {songs.length}
            </span>
          )}
          <div className={`mx-auto hidden gap-1.5 ${solo ? "" : "md:flex"}`} aria-hidden>
            {songs.map((s, i) => (
              <span key={s.item.id} className={`h-1.5 w-1.5 rounded-full ${i === index ? "bg-accent" : "bg-border"}`} />
            ))}
          </div>
          <span className="mx-auto min-w-0 truncate text-muted md:mx-0">
            {solo ? null : next ? (
              <>
                Next: <b className="text-foreground">{next.item.title}</b>
                {(next.song?.key || next.item.key) &&
                  ` · ${next.song?.key ? transposeKey(next.song.key, offsets[next.item.id] ?? 0) : next.item.key}`}
              </>
            ) : (
              "Last song"
            )}
          </span>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!next && !(paged && page < pages - 1)}
            onClick={() => turn(1)}
            aria-label={paged && page < pages - 1 ? "Next page" : "Next song"}
          >
            <span className="hidden sm:inline">{paged && page < pages - 1 ? "Next page" : solo ? "End" : "Next song"}</span> ›
          </button>
        </footer>
      )}

      {prefs?.pedalSim && <PedalSimulator send={pedal.simulate} log={pedal.log} onClose={() => setPrefs({ pedalSim: false })} />}

      {/* Setlist and settings drawer */}
      {drawer && prefs && (
        <>
          <div className="fixed inset-0 z-40 bg-black/45" onClick={() => setDrawer(false)} aria-hidden />
          <aside
            role="dialog"
            aria-label="Setlist and display settings"
            className="fixed inset-y-0 left-0 z-50 flex w-[min(360px,88vw)] flex-col gap-3 overflow-y-auto border-r border-border bg-surface p-4 shadow-[var(--shadow-lg)]"
          >
            <div className="flex items-center gap-2">
              <h2 className="min-w-0 flex-1 truncate text-base font-semibold">
                {plan ? (solo ? plan.serviceTypeName : `${plan.serviceTypeName} · ${plan.dates}`) : "Music Stand"}
              </h2>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDrawer(false)} aria-label="Close">
                ✕
              </button>
            </div>
            {!solo && <div className="text-[11px] font-bold uppercase tracking-wider text-muted">Setlist</div>}
            {!solo &&
              songs?.map((s, i) => {
                const k = s.song?.key ? transposeKey(s.song.key, offsets[s.item.id] ?? 0) : s.item.key;
                return (
                  <button
                    key={s.item.id}
                    type="button"
                    onClick={() => {
                      go(i);
                      setDrawer(false);
                    }}
                    className={`flex items-center gap-3 rounded-xl border p-2.5 text-left ${i === index ? "border-accent bg-accent/10" : "border-border hover:bg-surface-2"}`}
                  >
                    <span className="w-5 text-center font-mono font-bold">{i + 1}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{s.item.title}</span>
                      <span className="block truncate text-xs text-muted">
                        {[s.song?.artist, s.item.arrangementName, s.source === "pco" && !shared ? "Planning Center chart" : null]
                          .filter(Boolean)
                          .join(" · ") || " "}
                      </span>
                    </span>
                    {k && <span className="rounded-full bg-surface-2 px-2 py-0.5 font-mono text-xs font-bold">{k}</span>}
                  </button>
                );
              })}

            {view && (
              <>
                <div className="mt-2 text-[11px] font-bold uppercase tracking-wider text-muted">Metronome</div>
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <span>
                      Tempo
                      {songBpm > 0 && bpm !== songBpm && (
                        <button
                          type="button"
                          className="ml-2 text-xs text-accent underline"
                          onClick={() => current && setTempos((t) => ({ ...t, [current.item.id]: 0 }))}
                        >
                          reset to {songBpm}
                        </button>
                      )}
                    </span>
                    <Stepper
                      value={bpm ? String(bpm) : "—"}
                      mono={false}
                      onDown={() => setBpm((bpm || 100) - 1)}
                      onUp={() => setBpm((bpm || 100) + 1)}
                    />
                  </div>
                  <div className="flex gap-2">
                    <button type="button" className={`btn btn-sm flex-1 ${metro.running ? "btn-primary" : ""}`} onClick={toggleClick}>
                      {metro.running ? "■ Stop" : `▶ Start${bpm ? "" : " at 100"}`}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm flex-1"
                      onClick={() => {
                        const t = tap();
                        if (t) setBpm(t);
                      }}
                    >
                      Tap tempo
                    </button>
                  </div>
                  <p className="text-xs text-muted">
                    {beats} beats per bar{view.song.timeSignature ? ` (${view.song.timeSignature})` : ""}, first beat accented.
                    {!songBpm && " This song has no BPM saved."}
                  </p>
                  {sync.role !== "off" && (
                    <div className="flex items-center justify-between gap-3 text-sm">
                      <span>
                        Click timing on this device
                        <span className="block text-xs text-muted">
                          If this click sounds ahead of or behind the band&apos;s, move it until they match.
                        </span>
                      </span>
                      <Stepper
                        value={prefs.clickNudge ? `${prefs.clickNudge > 0 ? "+" : ""}${prefs.clickNudge} ms` : "0 ms"}
                        mono={false}
                        onDown={() => setPrefs({ clickNudge: Math.max(-400, prefs.clickNudge - 10) })}
                        onUp={() => setPrefs({ clickNudge: Math.min(400, prefs.clickNudge + 10) })}
                      />
                    </div>
                  )}
                  {following && sync.conn === "direct" && sync.clockRtt !== null && (
                    <p className="text-xs text-muted">
                      Clock matched with the leader&apos;s to within {Math.max(1, Math.round(sync.clockRtt / 2))} ms.
                    </p>
                  )}
                  {following && (
                    <p className="text-xs text-muted">
                      {sync.conn === "direct"
                        ? sharedClick
                          ? joined
                            ? `Playing ${sync.leader?.name ?? "the leader"}'s click, on the same beat as the band. Stop to leave it.`
                            : `${sync.leader?.name ?? "The leader"}'s click is playing. Start to join it on the same beat.`
                          : "When the leader starts the click, linked stands can join it on the same beat."
                        : "The leader's click is shared once this stand is linked on the Wi-Fi."}
                    </p>
                  )}
                  <Toggle label="Click sound (off: flash only)" on={prefs.click} onChange={(v) => setPrefs({ click: v })} />
                </div>
              </>
            )}

            {sync.enabled && (
              <>
                <div className="mt-2 text-[11px] font-bold uppercase tracking-wider text-muted">Band sync</div>
                <div className="space-y-2 rounded-xl border border-border p-3 text-sm">
                  {sync.role === "leading" ? (
                    <>
                      <p>
                        <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-emerald-400" aria-hidden />
                        <b>You&apos;re leading.</b> Everyone following sees your song, the part you&apos;re on, your key and tempo.
                      </p>
                      <p className="text-xs text-muted">
                        {sync.followers > 0
                          ? `${sync.followers} stand${sync.followers === 1 ? "" : "s"} linked on the Wi-Fi.`
                          : "Stands that follow link straight to yours on the Wi-Fi. They need to be on the same network."}
                      </p>
                      <button type="button" className="btn btn-sm w-full" onClick={sync.stop}>
                        Stop leading
                      </button>
                    </>
                  ) : following ? (
                    <>
                      <p>
                        {sync.leader ? (
                          <>
                            Following <b>{sync.leader.name}</b>. Your stand goes where they go. Turning a page yourself pauses it.
                            <span className="mt-1 block text-xs text-muted">
                              {sync.conn === "direct"
                                ? "Linked directly on the Wi-Fi: changes arrive instantly."
                                : sync.conn === "connecting"
                                  ? "Linking on the Wi-Fi…"
                                  : "Not linked: band sync works only between stands on the same Wi-Fi."}
                            </span>
                          </>
                        ) : (
                          "Following. Waiting for someone to lead."
                        )}
                      </p>
                      {paused && sync.leader && (
                        <button type="button" className="btn btn-sm btn-primary w-full" onClick={() => setPaused(false)}>
                          Back to {sync.leader.name}
                        </button>
                      )}
                      <button type="button" className="btn btn-sm w-full" onClick={sync.stop}>
                        Stop following
                      </button>
                    </>
                  ) : (
                    <>
                      <p className="text-muted">
                        {sync.otherLeader ? (
                          <>
                            <b className="text-foreground">{sync.otherLeader.name}</b> is leading. Follow to see their song, part, key and
                            tempo.
                          </>
                        ) : (
                          "One person leads, and everyone who follows sees the same song, part, key and tempo."
                        )}
                      </p>
                      {sync.otherLeader && (
                        <button type="button" className="btn btn-sm btn-primary w-full" onClick={sync.follow}>
                          Follow {sync.otherLeader.name}
                        </button>
                      )}
                      <label className="block">
                        <span className="label">Your name (shown to the band when you lead)</span>
                        <input
                          className="input"
                          value={sync.name}
                          maxLength={40}
                          placeholder="e.g. Ana (keys)"
                          onChange={(e) => sync.setName(e.target.value)}
                        />
                      </label>
                      <button
                        type="button"
                        className={`btn btn-sm w-full ${sync.otherLeader ? "" : "btn-primary"}`}
                        onClick={() => {
                          if (sync.otherLeader && !confirm(`Take over leading from ${sync.otherLeader.name}?`)) return;
                          sync.lead(Boolean(sync.otherLeader));
                        }}
                      >
                        {sync.otherLeader ? "Take over leading" : "Lead the band"}
                      </button>
                      {!sync.otherLeader && (
                        <button type="button" className="btn btn-sm w-full" onClick={sync.follow}>
                          Follow (wait for a leader)
                        </button>
                      )}
                    </>
                  )}
                  {sync.error && <p className="text-xs text-warning">{sync.error}</p>}
                </div>
              </>
            )}

            <div className="mt-2 text-[11px] font-bold uppercase tracking-wider text-muted">Display</div>
            <div className="space-y-2">
              <Segmented label="Language" value={langView} options={viewOptions} onChange={chooseView} />
              <div>
                <Segmented
                  label="Show"
                  value={prefs.chords ? "chords" : "lyrics"}
                  options={[
                    ["chords", "Chords"],
                    ["lyrics", "Lyrics only"],
                  ]}
                  onChange={(v) => setPrefs({ chords: v === "chords" })}
                />
              </div>
              <div className="flex items-center justify-between gap-3 text-sm">
                Text size
                <Stepper
                  value={String(prefs.size)}
                  mono={false}
                  onDown={() => setPrefs({ size: Math.max(12, prefs.size - 2) })}
                  onUp={() => setPrefs({ size: Math.min(48, prefs.size + 2) })}
                />
              </div>
            </div>
            <div>
              <Toggle label="Easy reading (dyslexia-friendly font and spacing)" on={prefs.easy} onChange={(v) => setPrefs({ easy: v })} />
              <Toggle
                label="Repeat a part's name where it continues on a new column or page"
                on={prefs.contHeads}
                onChange={(v) => setPrefs({ contHeads: v })}
              />
              <Toggle label="Reading guide (highlight the current line)" on={prefs.guide} onChange={(v) => setPrefs({ guide: v })} />
              {prefs.guide && (
                <p className="-mt-1 pb-1.5 text-xs text-muted">
                  Tap a line to move the guide there. ↓ and ↑ keys, or a swipe up or down, go line by line.
                </p>
              )}
              <Toggle label="Dark stage mode" on={prefs.dark} onChange={(v) => setPrefs({ dark: v })} />
              <Toggle label="Two columns (tablet and larger)" on={prefs.cols} onChange={(v) => setPrefs({ cols: v })} />
              <Toggle label="Show song order" on={prefs.order} onChange={(v) => setPrefs({ order: v })} />
              <Toggle
                label="Turn pages instead of scrolling"
                on={prefs.paged}
                onChange={(v) => {
                  setPage(0);
                  setPrefs({ paged: v });
                }}
              />
              <Toggle label="Keep screen awake" on={prefs.awake} onChange={(v) => setPrefs({ awake: v })} />
              <Toggle label="MIDI foot pedal (e.g. iRig BlueBoard)" on={prefs.midi} onChange={(v) => setPrefs({ midi: v })} />
              <Toggle
                label="Pedal simulator (an on-screen BlueBoard)"
                on={prefs.pedalSim}
                onChange={(v) => {
                  setPrefs({ pedalSim: v });
                  if (v) setDrawer(false);
                }}
              />
              {prefs.midi && (
                <div className="-mt-1 space-y-1 pb-1.5 text-xs text-muted">
                  {pedal.status === "unsupported" || !midiSupported() ? (
                    <p>
                      This browser can&apos;t hear MIDI pedals. Chrome or Edge on a computer or Android can. On iPad and iPhone, no browser
                      can (Apple doesn&apos;t allow it); there, a pedal that types arrow keys works, or a MIDI browser app such as Web MIDI
                      Browser.
                    </p>
                  ) : pedal.status === "denied" ? (
                    <p>MIDI was blocked for this page. Allow it in the browser&apos;s site settings, then turn this off and on.</p>
                  ) : pedal.status === "asking" ? (
                    <p>Allow MIDI when the browser asks.</p>
                  ) : (
                    <>
                      {pedal.devices.length ? (
                        <>
                          <label className="flex items-center justify-between gap-2 text-sm text-foreground">
                            Pedal
                            <select
                              className="input w-auto max-w-[60%] py-1 text-sm"
                              value={pedal.active ?? NO_PEDAL}
                              onChange={(e) => setPrefs({ midiDevice: e.target.value })}
                            >
                              <option value={NO_PEDAL}>None</option>
                              {pedal.devices.map((d) => (
                                <option key={d} value={d}>
                                  {d}
                                </option>
                              ))}
                            </select>
                          </label>
                          <p>
                            {pedal.active
                              ? `Only ${pedal.active} turns pages. Other MIDI devices, like a keyboard, are ignored and left free for other apps.`
                              : "Choose which device is the pedal. The others, like a keyboard, are ignored."}
                          </p>
                        </>
                      ) : (
                        <p>No MIDI device yet. Switch the pedal on and pair it (on a computer, in its Bluetooth MIDI settings).</p>
                      )}
                      <p>
                        A ‹ page · B page › · C ‹ song · D song ›
                        {pedal.last && <b className="ml-1 text-foreground">· pressed {pedal.last}</b>}
                      </p>
                    </>
                  )}
                </div>
              )}
              {full.supported ? (
                <Toggle label="Full screen" on={full.on} onChange={full.toggle} />
              ) : (
                <p className="py-1.5 text-xs text-muted">
                  Full screen on iPhone: tap Share, then <b>Add to Home Screen</b>, and open the Music Stand from that icon.
                </p>
              )}
              <div className="flex items-center justify-between gap-3 py-1.5 text-sm">
                Capo
                <Stepper
                  value={String(prefs.capo)}
                  mono={false}
                  onDown={() => setPrefs({ capo: Math.max(0, prefs.capo - 1) })}
                  onUp={() => setPrefs({ capo: Math.min(9, prefs.capo + 1) })}
                />
              </div>
            </div>
            <p className="mt-auto text-xs text-muted">
              These settings are saved on this device only. Key changes reset when you reopen the stand. Tap the sides of the chart, swipe,
              or use ← → (or a page turner pedal) to turn pages.
            </p>
          </aside>
        </>
      )}
    </div>
  );
}
