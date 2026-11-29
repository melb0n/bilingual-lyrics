import type { SongSummary } from "@/lib/types";

/** Key and tempo as crisp, tabular badges musicians can scan. */
export function MusicBadges({ s, className = "" }: { s: SongSummary; className?: string }) {
  if (!s.key && !s.bpm) return null;
  return (
    <div className={`flex shrink-0 items-center gap-1 ${className}`}>
      {s.key && (
        <span
          title={`Key of ${s.key}`}
          className="rounded-md border border-border bg-surface-2 px-1.5 py-0.5 font-mono text-xs font-semibold tabular-nums text-foreground"
        >
          {s.key}
        </span>
      )}
      {s.bpm && (
        <span
          title={`${s.bpm} BPM`}
          className="rounded-md border border-border px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-muted"
        >
          {s.bpm}
          <span className="ml-0.5 text-[10px] uppercase">bpm</span>
        </span>
      )}
    </div>
  );
}

export function ChordsBadge() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-accent/12 px-2 py-0.5 text-[11px] font-medium text-accent">
      <svg viewBox="0 0 12 12" aria-hidden className="h-3 w-3">
        <path d="M4.5 9.5V2.5l5-1v7" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
        <circle cx="3.3" cy="9.5" r="1.3" fill="currentColor" />
        <circle cx="8.3" cy="8.5" r="1.3" fill="currentColor" />
      </svg>
      Chords
    </span>
  );
}

/** Translation progress: a green check when every slide is bilingual, otherwise how many are pending. */
export function TranslationStatus({ s, bar = false }: { s: SongSummary; bar?: boolean }) {
  const total = s.slideCount;
  const done = Math.max(0, total - s.untranslatedSlides);
  const complete = s.untranslatedSlides === 0;
  const pct = total ? Math.round((done / total) * 100) : 100;
  return (
    <div className="flex min-w-0 items-center gap-2" title={`${done} of ${total} slides translated`}>
      {complete ? (
        <span className="inline-flex items-center gap-1 rounded-full bg-success/12 px-2 py-0.5 text-[11px] font-medium text-success">
          <svg viewBox="0 0 12 12" aria-hidden className="h-3 w-3">
            <path d="m2.5 6.2 2.3 2.3 4.7-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Bilingual
        </span>
      ) : (
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-warning/12 px-2 py-0.5 text-[11px] font-medium text-warning">
          <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-current" />
          {s.untranslatedSlides} pending
        </span>
      )}
      {bar && !complete && (
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <div
            role="progressbar"
            aria-label="Slides translated"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={done}
            className="h-1.5 min-w-8 flex-1 overflow-hidden rounded-full bg-surface-2"
          >
            <div className="h-full rounded-full bg-warning transition-[width]" style={{ width: `${pct}%` }} />
          </div>
          <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted">
            {done}/{total}
          </span>
        </div>
      )}
    </div>
  );
}
