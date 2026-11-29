"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import Header from "@/components/Header";
import { ChordsBadge, TranslationStatus } from "@/components/SongBadges";
import { friendlyError } from "@/lib/errors";
import type { PcoPlan, PcoPlanItem, PcoSongForImport } from "@/lib/pco";
import { pcoToSong } from "@/lib/pcoSong";
import type { SongSummary } from "@/lib/types";
import { canEdit, useMe } from "@/lib/useMe";

type When = "future" | "past";
type ItemsState = { items?: PcoPlanItem[]; error?: string; loading?: boolean };

const planKey = (p: PcoPlan) => `${p.serviceTypeId}/${p.id}`;

function minutes(sec: number | null) {
  if (!sec) return "";
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** Compare keys loosely: "Bb" = "bb", "A#m" ≠ "Am". */
const sameKey = (a?: string | null, b?: string | null) =>
  (a ?? "").replace(/\s+/g, "").toLowerCase() === (b ?? "").replace(/\s+/g, "").toLowerCase();

export default function PlansPage() {
  const me = useMe();
  const editor = canEdit(me);
  const [when, setWhen] = useState<When>("future");
  const [plans, setPlans] = useState<PcoPlan[] | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [items, setItems] = useState<Record<string, ItemsState>>({});
  const [local, setLocal] = useState<SongSummary[]>([]);
  const [importing, setImporting] = useState<Record<string, string>>({});

  useEffect(() => {
    fetch("/api/songs")
      .then((r) => (r.ok ? r.json() : []))
      .then(setLocal)
      .catch(() => setLocal([]));
  }, []);

  const loadItems = useCallback(async (p: PcoPlan) => {
    const k = planKey(p);
    setItems((s) => ({ ...s, [k]: { ...s[k], loading: true, error: undefined } }));
    try {
      const res = await fetch(`/api/pco/plans/${p.serviceTypeId}/${p.id}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(friendlyError(data.error, res.status));
      setItems((s) => ({ ...s, [k]: { items: data as PcoPlanItem[] } }));
    } catch (e) {
      setItems((s) => ({ ...s, [k]: { error: (e as Error).message } }));
    }
  }, []);

  useEffect(() => {
    setPlans(null);
    setError("");
    fetch(`/api/pco/plans?when=${when}`)
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(friendlyError(data.error, r.status));
        return data as PcoPlan[];
      })
      .then((list) => {
        setPlans(list);
        // Open the next (or most recent) service straight away.
        if (list[0]) {
          setOpen(new Set([planKey(list[0])]));
          loadItems(list[0]);
        }
      })
      .catch((e) => setError((e as Error).message));
  }, [when, loadItems]);

  function toggle(p: PcoPlan) {
    const k = planKey(p);
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
    if (!items[k]?.items && !items[k]?.loading) loadItems(p);
  }

  /** The site's copy of a Planning Center song: linked by id, else same title. */
  const findLocal = useMemo(() => {
    const byId = new Map(local.filter((s) => s.pcoSongId).map((s) => [s.pcoSongId!, s]));
    const byTitle = new Map(local.map((s) => [s.title.trim().toLowerCase(), s]));
    return (item: PcoPlanItem) =>
      (item.songId && byId.get(item.songId)) || byTitle.get(item.title.trim().toLowerCase()) || null;
  }, [local]);

  async function importSong(item: PcoPlanItem) {
    if (!item.songId) return;
    setImporting((s) => ({ ...s, [item.id]: "Importing…" }));
    try {
      const q = new URLSearchParams({ songId: item.songId, ...(item.arrangementId ? { arrangementId: item.arrangementId } : {}) });
      const res = await fetch(`/api/pco/import?${q}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(friendlyError(data.error, res.status));
      const song = pcoToSong(data as PcoSongForImport, "auto", 2);
      if (!song) throw new Error("No lyrics or chord chart in Planning Center");
      const save = await fetch("/api/songs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(song) });
      if (!save.ok) throw new Error(`Couldn't save (${save.status})`);
      const slides = song.sections.flatMap((s) => s.slides);
      const other = song.sourceLang === "en" ? "es" : "en";
      setLocal((l) => [
        ...l,
        {
          id: song.id,
          title: song.title,
          updatedAt: song.updatedAt,
          artist: song.artist,
          key: song.key,
          bpm: song.bpm,
          sourceLang: song.sourceLang,
          sectionCount: song.sections.length,
          slideCount: slides.length,
          hasChords: slides.some((sl) => sl.chords && Object.values(sl.chords).some(Boolean)),
          untranslatedSlides: slides.filter((sl) => sl[song.sourceLang].trim() && !sl[other].trim()).length,
          pcoSongId: item.songId!,
        },
      ]);
      setImporting((s) => {
        const n = { ...s };
        delete n[item.id];
        return n;
      });
    } catch (e) {
      setImporting((s) => ({ ...s, [item.id]: `⚠ ${(e as Error).message}` }));
    }
  }

  return (
    <>
      <Header />
      <main className="mx-auto max-w-4xl space-y-4 px-4 py-6">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">Plans</h1>
          <span className="text-sm text-muted">Services from Planning Center</span>
          <div role="radiogroup" aria-label="Which plans" className="ml-auto inline-flex overflow-hidden rounded-lg border border-border text-xs">
            {(
              [
                ["future", "Upcoming"],
                ["past", "Past"],
              ] as const
            ).map(([v, label]) => (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={when === v}
                className={`px-3 py-2 font-medium ${when === v ? "bg-accent text-[var(--accent-fg)]" : "bg-surface hover:bg-surface-2"}`}
                onClick={() => setWhen(v)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {error && <p className="rounded-lg bg-red-500/10 p-3 text-sm text-red-600">{error}</p>}
        {plans === null && !error && <p className="text-muted">Loading plans…</p>}
        {plans && plans.length === 0 && (
          <div className="card text-center text-muted">No {when === "future" ? "upcoming" : "past"} plans in Planning Center.</div>
        )}

        <ul className="space-y-3">
          {plans?.map((p) => {
            const k = planKey(p);
            const isOpen = open.has(k);
            const state = items[k];
            const songs = state?.items?.filter((i) => i.type === "song") ?? [];
            const missing = songs.filter((i) => !findLocal(i)).length;
            const pending = songs.filter((i) => (findLocal(i)?.untranslatedSlides ?? 0) > 0).length;
            return (
              <li key={k} className="overflow-hidden rounded-xl border border-border bg-surface shadow-[var(--shadow-sm)]">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => toggle(p)}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
                >
                  <svg viewBox="0 0 12 12" aria-hidden className={`h-3 w-3 shrink-0 text-muted transition-transform ${isOpen ? "rotate-90" : ""}`}>
                    <path d="M4.5 2.5 8 6l-3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold tracking-tight">{p.dates}</div>
                    <div className="truncate text-sm text-muted">
                      {[p.serviceTypeName, p.title, p.seriesTitle].filter(Boolean).join(" · ")}
                    </div>
                  </div>
                  {state?.items && (
                    <div className="hidden shrink-0 flex-wrap justify-end gap-1.5 text-[11px] sm:flex">
                      <span className="rounded-full bg-surface-2 px-2 py-0.5 font-medium text-muted">
                        {songs.length} song{songs.length === 1 ? "" : "s"}
                      </span>
                      {missing > 0 && (
                        <span className="rounded-full bg-accent/12 px-2 py-0.5 font-medium text-accent">{missing} not on site</span>
                      )}
                      {pending > 0 && (
                        <span className="rounded-full bg-warning/12 px-2 py-0.5 font-medium text-warning">{pending} need translation</span>
                      )}
                    </div>
                  )}
                </button>

                {isOpen && (
                  <div className="border-t border-border">
                    {state?.loading && <p className="px-4 py-3 text-sm text-muted">Loading the order of service…</p>}
                    {state?.error && <p className="px-4 py-3 text-sm text-red-600">{state.error}</p>}
                    {state?.items && state.items.length === 0 && <p className="px-4 py-3 text-sm text-muted">This plan has no items yet.</p>}
                    {state?.items && state.items.length > 0 && (
                      <ol className="divide-y divide-border">
                        {state.items.map((item) => {
                          if (item.type === "header") {
                            return (
                              <li key={item.id} className="bg-surface-2/60 px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">
                                {item.title}
                              </li>
                            );
                          }
                          if (item.type !== "song") {
                            return (
                              <li key={item.id} className="flex items-center gap-3 px-4 py-2 text-sm text-muted">
                                <span className="min-w-0 flex-1 truncate">{item.title}</span>
                                <span className="shrink-0 font-mono text-xs tabular-nums">{minutes(item.length)}</span>
                              </li>
                            );
                          }
                          const site = findLocal(item);
                          const status = importing[item.id];
                          const keyDiffers = site?.key && item.key && !sameKey(site.key, item.key);
                          return (
                            <li key={item.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5">
                              <div className="min-w-0 flex-1 basis-48">
                                <div className="flex items-center gap-2">
                                  {site ? (
                                    <Link href={`/songs/${site.id}`} className="truncate font-medium hover:text-accent hover:underline">
                                      {item.title}
                                    </Link>
                                  ) : (
                                    <span className="truncate font-medium">{item.title}</span>
                                  )}
                                  {item.key && (
                                    <span
                                      title={`Key chosen for this service${keyDiffers ? ` (the site has ${site!.key})` : ""}`}
                                      className="shrink-0 rounded-md border border-border bg-surface-2 px-1.5 py-0.5 font-mono text-xs font-semibold tabular-nums"
                                    >
                                      {item.key}
                                    </span>
                                  )}
                                </div>
                                <div className="truncate text-xs text-muted">
                                  {[item.arrangementName, keyDiffers ? `site key ${site!.key}` : null].filter(Boolean).join(" · ") || " "}
                                </div>
                              </div>
                              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                                {site ? (
                                  <>
                                    {site.hasChords ? (
                                      <ChordsBadge />
                                    ) : (
                                      <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-muted">No chords</span>
                                    )}
                                    <TranslationStatus s={site} />
                                  </>
                                ) : status ? (
                                  <span className={`text-xs ${status.startsWith("⚠") ? "text-red-600" : "text-muted"}`}>{status}</span>
                                ) : editor && item.songId ? (
                                  <button type="button" className="btn btn-sm" onClick={() => importSong(item)}>
                                    Import to site
                                  </button>
                                ) : (
                                  <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-muted">Not on site</span>
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ol>
                    )}
                    <div className="flex justify-end border-t border-border px-4 py-2">
                      <a href={p.url} target="_blank" rel="noreferrer" className="text-xs font-medium text-accent hover:underline">
                        Open in Planning Center ↗
                      </a>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </main>
    </>
  );
}
