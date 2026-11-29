import Header from "@/components/Header";

/**
 * Placeholder shapes shown while content loads, laid out like the real page so nothing jumps
 * when it arrives. They pulse gently (not for people who ask for reduced motion).
 */
export function Bone({ className = "" }: { className?: string }) {
  return <div aria-hidden className={`animate-pulse rounded-md bg-surface-2 motion-reduce:animate-none ${className}`} />;
}

/** Screen readers hear one short status instead of the placeholder shapes. */
function Loading({ label }: { label: string }) {
  return (
    <span role="status" className="sr-only">
      {label}
    </span>
  );
}

/** Song library: a grid of song cards. */
export function LibrarySkeleton({ count = 9 }: { count?: number }) {
  return (
    <>
      <Loading label="Loading songs…" />
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: count }, (_, i) => (
          <li key={i} className="flex flex-col justify-between gap-4 rounded-xl border border-border bg-surface p-4 shadow-[var(--shadow-sm)]">
            <div className="space-y-2.5">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1 space-y-2">
                  <Bone className={`h-4 ${["w-3/4", "w-1/2", "w-2/3"][i % 3]}`} />
                  <Bone className={`h-3.5 ${["w-1/2", "w-2/5", "w-3/5"][i % 3]}`} />
                </div>
                <Bone className="h-5 w-6" />
              </div>
              <Bone className="h-3.5 w-2/5" />
              <div className="flex gap-1.5">
                <Bone className="h-5 w-16 rounded-full" />
                <Bone className="h-5 w-20 rounded-full" />
              </div>
            </div>
            <div className="flex items-center gap-2 border-t border-border pt-3">
              <Bone className="h-3 w-24" />
              <Bone className="ml-auto h-3 w-16" />
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Rows of a plan's order of service: a header, then songs and items. */
export function PlanItemsSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div>
      <Loading label="Loading the order of service…" />
      <div className="bg-surface-2/60 px-4 py-2">
        <Bone className="h-3 w-20 bg-border" />
      </div>
      <div className="divide-y divide-border">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex items-center gap-2">
                <Bone className={`h-4 ${["w-40", "w-28", "w-48", "w-32"][i % 4]}`} />
                <Bone className="h-5 w-5" />
              </div>
              <Bone className="h-3 w-20" />
            </div>
            <Bone className="hidden h-5 w-16 rounded-full sm:block" />
            <Bone className="hidden h-5 w-20 rounded-full sm:block" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Plans list: the first plan open with its items, then closed plans. */
export function PlansSkeleton() {
  return (
    <ul className="space-y-3">
      <Loading label="Loading plans…" />
      {[0, 1, 2].map((i) => (
        <li key={i} className="overflow-hidden rounded-xl border border-border bg-surface shadow-[var(--shadow-sm)]">
          <div className="flex items-center gap-3 px-4 py-3">
            <Bone className="h-3 w-3" />
            <div className="flex-1 space-y-2">
              <Bone className="h-4 w-40" />
              <Bone className="h-3.5 w-56 max-w-full" />
            </div>
            <Bone className="hidden h-5 w-16 rounded-full sm:block" />
          </div>
          {i === 0 && (
            <div className="border-t border-border">
              <PlanItemsSkeleton rows={3} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Song page: title area, toolbar, section cards with two columns, and the side panel. */
export function SongSkeleton() {
  return (
    <>
      <Header />
      <Loading label="Loading the song…" />
      <main className="mx-auto grid max-w-6xl gap-6 px-4 py-6 lg:grid-cols-[1fr_340px]">
        <section className="min-w-0 space-y-4">
          <div className="space-y-2">
            <Bone className="h-7 w-2/3" />
            <Bone className="h-4 w-1/3" />
          </div>
          <div className="flex flex-wrap gap-2">
            {["w-24", "w-32", "w-28", "w-40"].map((w) => (
              <Bone key={w} className={`h-8 ${w}`} />
            ))}
          </div>
          {[3, 2].map((slides, s) => (
            <div key={s} className="card space-y-3 p-4">
              <div className="flex items-center gap-2">
                <Bone className="h-8 w-36" />
                <Bone className="ml-auto h-7 w-20" />
              </div>
              {Array.from({ length: slides }, (_, i) => (
                <div key={i} className="grid grid-cols-2 gap-3">
                  <Bone className="h-16" />
                  <Bone className="h-16" />
                </div>
              ))}
            </div>
          ))}
        </section>
        <aside className="space-y-4">
          <Bone className="aspect-video w-full rounded-lg" />
          <div className="card space-y-3 p-4">
            <Bone className="h-4 w-16" />
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="space-y-1.5">
                <Bone className="h-3 w-24" />
                <Bone className="h-9 w-full" />
              </div>
            ))}
          </div>
        </aside>
      </main>
    </>
  );
}

/** Team table rows: person (name and email), role menu, last active, remove button. */
export function TeamRowsSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <>
      {Array.from({ length: rows }, (_, i) => (
        <tr key={i} aria-hidden>
          <td className="px-4 py-2.5">
            <div className="space-y-1.5">
              <Bone className={`h-4 ${["w-36", "w-28", "w-40", "w-32"][i % 4]}`} />
              <Bone className={`h-3 ${["w-44", "w-36", "w-48", "w-40"][i % 4]}`} />
            </div>
          </td>
          <td className="px-3 py-2.5">
            <Bone className="h-8 w-24 rounded-lg" />
          </td>
          <td className="px-3 py-2.5">
            <Bone className="h-3.5 w-20" />
          </td>
          <td className="px-4 py-2.5">
            <Bone className="ml-auto h-7 w-16 rounded-lg" />
          </td>
        </tr>
      ))}
    </>
  );
}
