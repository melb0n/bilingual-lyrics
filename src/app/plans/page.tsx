"use client";

import { PlanItemsSkeleton, PlansSkeleton } from "@/components/Skeleton";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import Header from "@/components/Header";
import { ChordsBadge, TranslationStatus } from "@/components/SongBadges";
import { friendlyError } from "@/lib/errors";
import type { PcoPlan, PcoPlanItem, PcoSongForImport } from "@/lib/pco";
import { sendSongToPco } from "@/lib/pcoSend";
import { pcoToSong } from "@/lib/pcoSong";
import type { Song, SongSummary } from "@/lib/types";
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

async function loadSong(id: string): Promise<Song> {
  const res = await fetch(`/api/songs/${id}`);
  if (!res.ok) throw new Error(`Couldn't load the song (${res.status})`);
  return (await res.json()) as Song;
}

async function saveSong(song: Song) {
  const res = await fetch(`/api/songs/${song.id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(song),
  });
  if (!res.ok) throw new Error(`Sent, but couldn't save the link on the site (${res.status})`);
}

/** Send a site song to Planning Center and remember the link on the site. */
async function sendAndLink(song: Song, pcoSongId: string | null, arrangementId: string | null, onStep: (s: string) => void) {
  const data = await sendSongToPco(song, pcoSongId, arrangementId, undefined, onStep);
  const pco = { songId: data.songId, arrangementId: data.arrangementId, url: data.url, sentAt: new Date().toISOString() };
  await saveSong({ ...song, pco });
  return { ...data, pco };
}

/** Pick a site song and where it goes in the plan, then add it in Planning Center. */
function AddSongForm({
  plan,
  items,
  local,
  onAdded,
}: {
  plan: PcoPlan;
  items: PcoPlanItem[];
  local: SongSummary[];
  onAdded: (pcoSongId: string, siteId: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<SongSummary | null>(null);
  const lastSong = [...items].reverse().find((i) => i.type === "song");
  const [after, setAfter] = useState<string>(lastSong?.id ?? items[items.length - 1]?.id ?? "");
  // If the chosen item was removed from the plan, fall back to the end.
  const afterId = items.some((i) => i.id === after) ? after : "";
  const [sendToo, setSendToo] = useState(true);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return local
      .filter((s) => [s.title, s.translatedTitle, s.artist].some((t) => t?.toLowerCase().includes(q)))
      .sort((a, b) => a.title.localeCompare(b.title))
      .slice(0, 8);
  }, [query, local]);

  async function add() {
    if (!chosen) return;
    setMessage(null);
    try {
      setBusy("Loading the song…");
      const song = await loadSong(chosen.id);
      let link = song.pco;
      if (!link || sendToo) {
        // Not in Planning Center yet (creates it), or send the latest files and chord chart first.
        const sent = await sendAndLink(song, link?.songId ?? null, link?.arrangementId ?? null, setBusy);
        link = sent.pco;
      }
      setBusy("Adding it to the plan…");
      const res = await fetch(`/api/pco/plans/${plan.serviceTypeId}/${plan.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ songId: link.songId, arrangementId: link.arrangementId, key: song.key ?? null, afterItemId: afterId || null }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(friendlyError(data.error, res.status));
      setMessage({ ok: true, text: data.warning ? `Added “${song.title}”. ${data.warning}` : `Added “${song.title}” to the plan.` });
      setChosen(null);
      setQuery("");
      onAdded(link.songId, song.id);
    } catch (e) {
      setMessage({ ok: false, text: (e as Error).message });
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="space-y-3 border-t border-border bg-surface-2/40 px-4 py-3">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-muted">Add a song to this plan</div>
      <div className="grid gap-3 sm:grid-cols-[1fr_1fr]">
        <div className="relative">
          <label className="label" htmlFor={`add-${plan.id}`}>
            Song from the site
          </label>
          {chosen ? (
            <div className="flex items-center gap-2 rounded-lg border border-accent bg-surface px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate font-medium">{chosen.title}</span>
              {chosen.key && <span className="font-mono text-xs font-semibold">{chosen.key}</span>}
              <button type="button" className="text-xs text-muted hover:text-foreground" onClick={() => setChosen(null)} aria-label="Choose another song">
                ✕
              </button>
            </div>
          ) : (
            <>
              <input
                id={`add-${plan.id}`}
                className="input"
                placeholder="Search title or artist…"
                value={query}
                autoComplete="off"
                onChange={(e) => setQuery(e.target.value)}
              />
              {matches.length > 0 && (
                <ul className="absolute z-20 mt-1 w-full overflow-hidden rounded-lg border border-border bg-surface shadow-[var(--shadow-lg)]">
                  {matches.map((m) => (
                    <li key={m.id}>
                      <button
                        type="button"
                        className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-surface-2"
                        onClick={() => {
                          setChosen(m);
                          setQuery("");
                        }}
                      >
                        <span className="min-w-0 flex-1 truncate">
                          {m.title}
                          {m.translatedTitle && <span className="text-muted"> · {m.translatedTitle}</span>}
                        </span>
                        {!m.pcoSongId && <span className="shrink-0 text-[10px] text-muted">new in PCO</span>}
                        {m.key && <span className="shrink-0 font-mono text-xs font-semibold">{m.key}</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {query.trim() && matches.length === 0 && <p className="mt-1 text-xs text-muted">No site songs match.</p>}
            </>
          )}
        </div>
        <div>
          <label className="label" htmlFor={`after-${plan.id}`}>
            Place it
          </label>
          <select id={`after-${plan.id}`} className="input" value={afterId} onChange={(e) => setAfter(e.target.value)}>
            <option value="">At the end</option>
            {items.map((i) => (
              <option key={i.id} value={i.id}>
                After {i.type === "header" ? `── ${i.title} ──` : i.title}
              </option>
            ))}
          </select>
        </div>
      </div>
      <label className="flex items-center gap-2 text-xs text-muted">
        <input type="checkbox" checked={sendToo} onChange={(e) => setSendToo(e.target.checked)} />
        Also send the latest .pro, PDFs and chord chart (always done for songs not in Planning Center yet)
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn btn-primary btn-sm" disabled={!chosen || Boolean(busy)} onClick={add}>
          {busy || "Add to plan"}
        </button>
        {message && <span className={`text-xs ${message.ok ? "text-success" : "text-red-600"}`}>{message.text}</span>}
      </div>
    </div>
  );
}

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
  const [ordering, setOrdering] = useState<Record<string, { busy: boolean; error?: string }>>({});
  const [sending, setSending] = useState<Record<string, { busy: boolean; text: string; ok?: boolean }>>({});
  /** Service type filter: a service type id, or "all". Remembered on this device. */
  const [typeFilter, setTypeFilter] = useState("all");
  useEffect(() => {
    try {
      setTypeFilter(localStorage.getItem("plans-service-type") || "all");
    } catch {
      /* storage unavailable */
    }
  }, []);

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
        setOpen(new Set());
      })
      .catch((e) => setError((e as Error).message));
  }, [when, loadItems]);

  const serviceTypes = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of plans ?? []) m.set(p.serviceTypeId, p.serviceTypeName);
    return [...m].sort((a, b) => a[1].localeCompare(b[1]));
  }, [plans]);
  const activeType = serviceTypes.some(([id]) => id === typeFilter) ? typeFilter : "all";
  const shown = useMemo(() => (plans ?? []).filter((p) => activeType === "all" || p.serviceTypeId === activeType), [plans, activeType]);

  // Open the next (or most recent) service of the chosen type straight away.
  const first = shown[0];
  useEffect(() => {
    if (!first) return;
    const k = planKey(first);
    setOpen((s) => (s.size ? s : new Set([k])));
    if (!items[k]) loadItems(first);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first, loadItems]);

  const [copied, setCopied] = useState("");
  const [shareError, setShareError] = useState("");
  /** Copy the public link (no sign-in) that always opens this service type's current service. */
  async function shareStand(p: PcoPlan, reset = false) {
    if (reset && !window.confirm(`Make a new ${p.serviceTypeName} link? The old link will stop working for everyone who has it.`)) return;
    setShareError("");
    try {
      const res = await fetch(
        reset ? "/api/stand-links" : `/api/stand-links?serviceTypeId=${p.serviceTypeId}`,
        reset ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ serviceTypeId: p.serviceTypeId }) } : undefined,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(friendlyError(data.error, res.status));
      const url = `${window.location.origin}/s/${data.token}`;
      try {
        await navigator.clipboard.writeText(url);
      } catch {
        window.prompt("Copy this link:", url);
      }
      setCopied(p.serviceTypeId);
      setTimeout(() => setCopied((c) => (c === p.serviceTypeId ? "" : c)), 8000);
    } catch (e) {
      setShareError((e as Error).message);
    }
  }

  function chooseType(id: string) {
    setTypeFilter(id);
    setOpen(new Set());
    try {
      localStorage.setItem("plans-service-type", id);
    } catch {
      /* storage unavailable */
    }
  }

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

  /** Send the site's version of a plan song to the song and arrangement used in this plan. */
  async function sendItem(plan: PcoPlan, item: PcoPlanItem, site: SongSummary) {
    const set = (v: { busy: boolean; text: string; ok?: boolean }) => setSending((s) => ({ ...s, [item.id]: v }));
    set({ busy: true, text: "Loading…" });
    try {
      const song = await loadSong(site.id);
      const out = await sendAndLink(song, item.songId, item.arrangementId, (step) => set({ busy: true, text: step }));
      setLocal((l) => l.map((s) => (s.id === site.id ? { ...s, pcoSongId: out.songId } : s)));
      set({ busy: false, ok: true, text: out.warnings.length ? `Sent ✓ ${out.warnings.join(" ")}` : "Sent ✓" });
      loadItems(plan); // the key list may have changed
    } catch (e) {
      set({ busy: false, ok: false, text: `⚠ ${(e as Error).message}` });
    }
  }

  /** Move a plan item one place up or down and save the new order in Planning Center. */
  async function moveItem(plan: PcoPlan, item: PcoPlanItem, delta: -1 | 1) {
    const k = planKey(plan);
    const before = items[k]?.items;
    if (!before) return;
    const from = before.findIndex((i) => i.id === item.id);
    const to = from + delta;
    if (from === -1 || to < 0 || to >= before.length) return;
    const next = [...before];
    [next[from], next[to]] = [next[to], next[from]];
    setItems((s) => ({ ...s, [k]: { items: next } }));
    setOrdering((s) => ({ ...s, [k]: { busy: true } }));
    try {
      const res = await fetch(`/api/pco/plans/${plan.serviceTypeId}/${plan.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ order: next.map((i) => i.id) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(friendlyError(data.error, res.status));
      setOrdering((s) => ({ ...s, [k]: { busy: false } }));
    } catch (e) {
      // Put it back the way Planning Center has it.
      setItems((s) => ({ ...s, [k]: { items: before } }));
      setOrdering((s) => ({ ...s, [k]: { busy: false, error: `Couldn't save the new order: ${(e as Error).message}` } }));
    }
  }

  /** Take a song out of this plan (it stays in Planning Center's song library and on the site). */
  async function removeItem(plan: PcoPlan, item: PcoPlanItem) {
    if (!confirm(`Remove “${item.title}” from the ${plan.dates} plan?\n\nThe song stays in Planning Center's song library and on this site.`)) return;
    const set = (v: { busy: boolean; text: string; ok?: boolean }) => setSending((s) => ({ ...s, [item.id]: v }));
    set({ busy: true, text: "Removing…" });
    try {
      const res = await fetch(`/api/pco/plans/${plan.serviceTypeId}/${plan.id}?itemId=${item.id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(friendlyError(data.error, res.status));
      const k = planKey(plan);
      setItems((s) => ({ ...s, [k]: { items: s[k]?.items?.filter((i) => i.id !== item.id) } }));
      setSending((s) => {
        const n = { ...s };
        delete n[item.id];
        return n;
      });
    } catch (e) {
      set({ busy: false, ok: false, text: `⚠ ${(e as Error).message}` });
    }
  }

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

        {serviceTypes.length > 1 && (
          <div role="radiogroup" aria-label="Service type" className="flex flex-wrap gap-1.5">
            {[["all", "All services"] as [string, string], ...serviceTypes].map(([id, name]) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={activeType === id}
                onClick={() => chooseType(id)}
                className={`rounded-full border px-3 py-1 text-sm transition-colors ${
                  activeType === id ? "border-accent bg-accent text-[var(--accent-fg)] font-medium" : "border-border bg-surface text-muted hover:text-foreground"
                }`}
              >
                {name}
                {plans && <span className="ml-1.5 text-xs opacity-75">{id === "all" ? plans.length : plans.filter((p) => p.serviceTypeId === id).length}</span>}
              </button>
            ))}
          </div>
        )}

        {error && <p className="rounded-lg bg-red-500/10 p-3 text-sm text-red-600">{error}</p>}
        {plans === null && !error && <PlansSkeleton />}
        {plans && plans.length === 0 && (
          <div className="card text-center text-muted">No {when === "future" ? "upcoming" : "past"} plans in Planning Center.</div>
        )}

        <ul className="space-y-3">
          {shown.map((p) => {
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
                    {state?.items?.some((i) => i.type === "song") && (
                      <div className="flex items-center justify-between gap-3 border-b border-border bg-accent/5 px-4 py-2">
                        <span className="text-xs text-muted">
                          {shareError ? (
                            <span className="text-red-600">{shareError}</span>
                          ) : copied === p.serviceTypeId ? (
                            <>
                              Public link copied: no sign-in needed. It always shows the next {p.serviceTypeName}, through the day of the service.{" "}
                              <button type="button" className="underline hover:text-foreground" onClick={() => shareStand(p, true)}>
                                Reset link
                              </button>
                            </>
                          ) : (
                            "Chords and lyrics for the whole set, in this plan's keys."
                          )}
                        </span>
                        <div className="flex shrink-0 gap-2">
                          {editor && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              title={`Copy a public link that always opens the next ${p.serviceTypeName}`}
                              onClick={() => shareStand(p)}
                            >
                              {copied === p.serviceTypeId ? "✓ Copied" : `🔗 Share ${p.serviceTypeName}`}
                            </button>
                          )}
                          <Link href={`/plans/${p.serviceTypeId}/${p.id}/stand`} className="btn btn-primary btn-sm">
                            ♫ Music Stand
                          </Link>
                        </div>
                      </div>
                    )}
                    {state?.loading && !state.items && <PlanItemsSkeleton rows={Math.min(Math.max(p.itemsCount, 3), 8)} />}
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
                              {editor && (
                                <div className="-ml-2 flex shrink-0 flex-col" role="group" aria-label={`Move ${item.title}`}>
                                  {([-1, 1] as const).map((d) => {
                                    const at = state.items!.findIndex((i) => i.id === item.id);
                                    const edge = d === -1 ? at === 0 : at === state.items!.length - 1;
                                    return (
                                      <button
                                        key={d}
                                        type="button"
                                        className="grid h-5 w-6 place-items-center rounded text-muted transition-colors hover:bg-surface-2 hover:text-foreground disabled:opacity-30 disabled:hover:bg-transparent"
                                        disabled={edge || ordering[k]?.busy}
                                        title={d === -1 ? "Move up" : "Move down"}
                                        aria-label={`Move ${item.title} ${d === -1 ? "up" : "down"}`}
                                        onClick={() => moveItem(p, item, d)}
                                      >
                                        <svg viewBox="0 0 12 12" aria-hidden className={`h-3 w-3 ${d === 1 ? "rotate-180" : ""}`}>
                                          <path d="M2.5 7.5 6 4l3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                                        </svg>
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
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
                                {sending[item.id] && !sending[item.id].busy && (
                                  <div className={`text-xs ${sending[item.id].ok ? "text-success" : "text-red-600"}`}>{sending[item.id].text}</div>
                                )}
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
                                    {editor && item.songId && (
                                      <button
                                        type="button"
                                        className="btn btn-sm"
                                        disabled={sending[item.id]?.busy}
                                        title="Send this song's .pro, PDFs, chord chart and key to the arrangement used in this plan"
                                        onClick={() => sendItem(p, item, site)}
                                      >
                                        {sending[item.id]?.busy ? sending[item.id].text : "Send to Planning Center"}
                                      </button>
                                    )}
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
                                {editor && (
                                  <button
                                    type="button"
                                    className="btn btn-ghost btn-sm px-1.5 hover:text-red-600"
                                    disabled={sending[item.id]?.busy}
                                    title="Remove from this plan"
                                    aria-label={`Remove ${item.title} from this plan`}
                                    onClick={() => removeItem(p, item)}
                                  >
                                    <svg viewBox="0 0 16 16" aria-hidden className="h-4 w-4">
                                      <path
                                        d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5M7 7v4M9 7v4"
                                        fill="none"
                                        stroke="currentColor"
                                        strokeWidth="1.3"
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                      />
                                    </svg>
                                  </button>
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ol>
                    )}
                    {(ordering[k]?.busy || ordering[k]?.error) && (
                      <p className={`border-t border-border px-4 py-2 text-xs ${ordering[k]?.error ? "text-red-600" : "text-muted"}`}>
                        {ordering[k]?.error ?? "Saving the new order…"}
                      </p>
                    )}
                    {editor && state?.items && (
                      <AddSongForm
                        plan={p}
                        items={state.items}
                        local={local}
                        onAdded={(pcoSongId, siteId) => {
                          setLocal((l) => l.map((s) => (s.id === siteId ? { ...s, pcoSongId } : s)));
                          loadItems(p);
                        }}
                      />
                    )}
                    <div className="flex justify-between gap-3 border-t border-border px-4 py-2">
                      <Link href={`/plans/${p.serviceTypeId}/${p.id}/stand`} className="text-xs font-medium text-accent hover:underline">
                        Open Music Stand
                      </Link>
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
