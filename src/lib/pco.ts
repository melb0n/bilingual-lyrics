import "server-only";

/**
 * Planning Center Services API (v2, JSON:API), authenticated with a Personal Access Token
 * (PCO_APP_ID + PCO_SECRET in the environment). Used only on the server.
 */
const API = "https://api.planningcenteronline.com/services/v2";
const UPLOAD = "https://upload.planningcenteronline.com/v2/files";

export class PcoError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export function pcoConfigured(): boolean {
  return Boolean(process.env.PCO_APP_ID && process.env.PCO_SECRET);
}

function authHeader(): string {
  if (!pcoConfigured()) {
    throw new PcoError("Planning Center isn't connected. Add PCO_APP_ID and PCO_SECRET in Netlify's environment variables.", 500);
  }
  return "Basic " + Buffer.from(`${process.env.PCO_APP_ID}:${process.env.PCO_SECRET}`).toString("base64");
}

async function explain(res: Response): Promise<PcoError> {
  const body = (await res.json().catch(() => null)) as { errors?: { title?: string; detail?: string }[] } | null;
  const detail = body?.errors?.map((e) => e.detail || e.title).filter(Boolean).join("; ");
  if (res.status === 401) return new PcoError("Planning Center rejected the token. Check PCO_APP_ID and PCO_SECRET.", 401);
  if (res.status === 403)
    return new PcoError(
      `Planning Center says this account can't do that${detail ? ` (${detail})` : ""}. The token's person needs Editor (or higher) access to Services songs.`,
      403,
    );
  if (res.status === 429) return new PcoError("Planning Center rate limit reached. Wait a few seconds and try again.", 429);
  return new PcoError(`Planning Center error (${res.status})${detail ? `: ${detail}` : ""}`, 502);
}

async function pco<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: authHeader(), "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
  if (!res.ok) throw await explain(res);
  return (res.status === 204 ? null : await res.json()) as T;
}

interface Resource<A> {
  id: string;
  type: string;
  attributes: A;
}

export interface PcoArrangement {
  id: string;
  name: string;
  bpm: number | null;
  meter: string | null;
  chordChartKey: string | null;
}
export interface PcoSong {
  id: string;
  title: string;
  author: string | null;
  ccliNumber: number | null;
  arrangements: PcoArrangement[];
}

export async function organizationName(): Promise<string> {
  const r = await pco<{ data: Resource<{ name: string }> }>("");
  return r.data.attributes.name;
}

async function arrangementsOf(songId: string): Promise<PcoArrangement[]> {
  const r = await pco<{ data: Resource<{ name: string; bpm: number | null; meter: string | null; chord_chart_key: string | null }>[] }>(
    `/songs/${songId}/arrangements?per_page=25`,
  );
  return r.data.map((a) => ({
    id: a.id,
    name: a.attributes.name,
    bpm: a.attributes.bpm,
    meter: a.attributes.meter,
    chordChartKey: a.attributes.chord_chart_key,
  }));
}

/** Songs whose title contains `title` (up to 8), each with its arrangements. */
export async function searchSongs(title: string): Promise<PcoSong[]> {
  const r = await pco<{ data: Resource<{ title: string; author: string | null; ccli_number: number | null }>[] }>(
    `/songs?where[title]=${encodeURIComponent(title)}&per_page=8&order=title`,
  );
  return Promise.all(
    r.data.map(async (s) => ({
      id: s.id,
      title: s.attributes.title,
      author: s.attributes.author,
      ccliNumber: s.attributes.ccli_number,
      arrangements: await arrangementsOf(s.id),
    })),
  );
}

export async function createSong(title: string, author?: string): Promise<string> {
  const r = await pco<{ data: Resource<unknown> }>("/songs", {
    method: "POST",
    body: JSON.stringify({ data: { type: "Song", attributes: { title, ...(author ? { author } : {}) } } }),
  });
  return r.data.id;
}

export interface ArrangementFields {
  name?: string;
  /** Section names in the order they're sung (Planning Center "sequence"). */
  sequence?: string[];
  bpm?: number;
  meter?: string;
  chord_chart?: string;
  chord_chart_key?: string;
}

export async function saveArrangement(songId: string, arrangementId: string | null, fields: ArrangementFields): Promise<string> {
  if (arrangementId) {
    await pco(`/songs/${songId}/arrangements/${arrangementId}`, {
      method: "PATCH",
      body: JSON.stringify({ data: { type: "Arrangement", id: arrangementId, attributes: fields } }),
    });
    return arrangementId;
  }
  const r = await pco<{ data: Resource<unknown> }>(`/songs/${songId}/arrangements`, {
    method: "POST",
    body: JSON.stringify({ data: { type: "Arrangement", attributes: { name: "Bilingual", ...fields } } }),
  });
  return r.data.id;
}

/**
 * Make sure the arrangement has a Key with this starting key: those are what a plan's "Choose a key" lists
 * (the arrangement's chord-chart key alone doesn't show up there). Returns its id and whether it was added.
 */
export async function ensureKey(songId: string, arrangementId: string, key: string): Promise<{ id: string; added: boolean }> {
  const base = `/songs/${songId}/arrangements/${arrangementId}/keys`;
  const norm = (k: string | null | undefined) => (k ?? "").replace(/\s+/g, "").toLowerCase();
  const existing = await pco<{ data: Resource<{ name: string | null; starting_key: string | null }>[] }>(`${base}?per_page=100`);
  const found = existing.data.find((k) => norm(k.attributes.starting_key) === norm(key));
  if (found) return { id: found.id, added: false };
  const r = await pco<{ data: Resource<unknown> }>(base, {
    method: "POST",
    body: JSON.stringify({ data: { type: "Key", attributes: { name: key, starting_key: key } } }),
  });
  return { id: r.data.id, added: true };
}

/** Upload a file to Planning Center's file service; returns the upload identifier. */
async function upload(filename: string, bytes: Uint8Array, contentType: string): Promise<string> {
  const form = new FormData();
  form.append("file", new Blob([bytes as BlobPart], { type: contentType }), filename);
  const res = await fetch(UPLOAD, { method: "POST", headers: { Authorization: authHeader() }, body: form });
  if (!res.ok) throw await explain(res);
  const body = (await res.json()) as { data: { id: string }[] | { id: string } };
  const id = Array.isArray(body.data) ? body.data[0]?.id : body.data?.id;
  if (!id) throw new PcoError("Planning Center's file upload didn't return an id.", 502);
  return id;
}

/**
 * Attach a file to an arrangement. If the arrangement already has a file with this name, its contents
 * are replaced in place, keeping the same attachment, so ProPresenter's Planning Center sync sees an
 * updated file rather than a new one (a new attachment shows up there as "name-1", "name-2"...).
 * Returns a warning when that wasn't possible.
 */
export async function attachFile(
  songId: string,
  arrangementId: string,
  filename: string,
  bytes: Uint8Array,
  contentType: string,
): Promise<string | null> {
  const base = `/songs/${songId}/arrangements/${arrangementId}/attachments`;
  let same: Resource<{ filename: string }>[] = [];
  try {
    const existing = await pco<{ data: Resource<{ filename: string }>[] }>(`${base}?per_page=100`);
    same = existing.data.filter((a) => a.attributes.filename === filename);
  } catch {
    /* can't list: just add the file */
  }
  const uploadId = await upload(filename, bytes, contentType);
  const [keep, ...extras] = same;
  let warning: string | null = null;

  // Remove leftover duplicates from earlier sends.
  for (const a of extras) {
    try {
      await pco(`${base}/${a.id}`, { method: "DELETE" });
    } catch {
      warning = `Couldn't remove an extra copy of "${filename}" in Planning Center.`;
    }
  }

  if (keep) {
    try {
      await pco(`${base}/${keep.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          data: { type: "Attachment", id: keep.id, attributes: { file_upload_identifier: uploadId, filename } },
        }),
      });
      return warning;
    } catch (e) {
      console.warn(`[pco] replacing attachment ${keep.id} in place failed:`, e instanceof Error ? e.message : e);
      try {
        await pco(`${base}/${keep.id}`, { method: "DELETE" });
      } catch {
        return `Couldn't replace "${filename}" in Planning Center, so there may be two copies.`;
      }
      warning = `Planning Center wouldn't update "${filename}" in place, so it was re-attached; ProPresenter may add it as a new copy.`;
    }
  }
  await pco(base, {
    method: "POST",
    body: JSON.stringify({ data: { type: "Attachment", attributes: { file_upload_identifier: uploadId, filename } } }),
  });
  return warning;
}

export const songUrl = (songId: string) => `https://services.planningcenteronline.com/songs/${songId}`;

export interface PcoLibraryPage {
  songs: { id: string; title: string; author: string | null; ccliNumber: number | null }[];
  total: number;
}

/** One page of the Services song library (optionally filtered by title), alphabetical. */
export async function libraryPage(offset: number, title?: string): Promise<PcoLibraryPage> {
  const q = new URLSearchParams({ per_page: "50", offset: String(Math.max(0, offset)), order: "title" });
  if (title) q.set("where[title]", title);
  const r = await pco<{
    data: Resource<{ title: string; author: string | null; ccli_number: number | null; hidden?: boolean }>[];
    meta?: { total_count?: number };
  }>(`/songs?${q.toString()}`);
  return {
    songs: r.data
      .filter((s) => !s.attributes.hidden)
      .map((s) => ({ id: s.id, title: s.attributes.title, author: s.attributes.author, ccliNumber: s.attributes.ccli_number })),
    total: r.meta?.total_count ?? r.data.length,
  };
}

export interface PcoSongForImport {
  songId: string;
  title: string;
  author: string | null;
  ccliNumber: number | null;
  arrangementId: string | null;
  arrangementName: string | null;
  /** The arrangement's chord chart (lyrics with chords), or its plain lyrics, or "". */
  text: string;
  hasChords: boolean;
  bpm: number | null;
  meter: string | null;
  key: string | null;
}

/**
 * A song with the best arrangement to import: one named "Bilingual" if present (sent from this site),
 * else the first with a chord chart, else the first with lyrics.
 */
export async function songForImport(songId: string, arrangementId?: string): Promise<PcoSongForImport> {
  const song = await pco<{ data: Resource<{ title: string; author: string | null; ccli_number: number | null }> }>(`/songs/${songId}`);
  const arrs = await pco<{
    data: Resource<{
      name: string;
      chord_chart: string | null;
      lyrics: string | null;
      bpm: number | null;
      meter: string | null;
      chord_chart_key: string | null;
    }>[];
  }>(`/songs/${songId}/arrangements?per_page=25`);
  const has = (s: string | null | undefined) => Boolean(s && s.trim());
  const pick =
    (arrangementId ? arrs.data.find((a) => a.id === arrangementId) : undefined) ??
    arrs.data.find((a) => /biling/i.test(a.attributes.name) && has(a.attributes.chord_chart)) ??
    arrs.data.find((a) => has(a.attributes.chord_chart)) ??
    arrs.data.find((a) => has(a.attributes.lyrics)) ??
    arrs.data[0];
  const a = pick?.attributes;
  const text = has(a?.chord_chart) ? a!.chord_chart! : has(a?.lyrics) ? a!.lyrics! : "";
  return {
    songId,
    title: song.data.attributes.title,
    author: song.data.attributes.author,
    ccliNumber: song.data.attributes.ccli_number,
    arrangementId: pick?.id ?? null,
    arrangementName: a?.name ?? null,
    text,
    hasChords: has(a?.chord_chart),
    bpm: a?.bpm ?? null,
    meter: a?.meter ?? null,
    key: a?.chord_chart_key ?? null,
  };
}

// ---------- Plans (service orders) ----------

export interface PcoPlan {
  id: string;
  serviceTypeId: string;
  serviceTypeName: string;
  title: string | null;
  seriesTitle: string | null;
  dates: string;
  sortDate: string;
  itemsCount: number;
  url: string;
}

export interface PcoPlanItem {
  id: string;
  type: "song" | "header" | "media" | "item";
  title: string;
  /** Length in seconds. */
  length: number | null;
  description: string | null;
  songId: string | null;
  arrangementId: string | null;
  arrangementName: string | null;
  /** The key chosen for this service, e.g. "G" (from the arrangement's Keys). */
  key: string | null;
}

type Rel = { data: { id: string; type: string } | null } | undefined;

/** Upcoming (or recent) plans across every service type, soonest first (most recent first for past). */
export async function listPlans(when: "future" | "past", perType = 6): Promise<PcoPlan[]> {
  const types = await pco<{ data: Resource<{ name: string }>[] }>("/service_types?per_page=50");
  const lists = await Promise.all(
    types.data.map(async (t) => {
      const order = when === "future" ? "sort_date" : "-sort_date";
      const r = await pco<{
        data: Resource<{
          title: string | null;
          series_title: string | null;
          dates: string;
          sort_date: string;
          items_count: number;
          planning_center_url: string;
        }>[];
      }>(`/service_types/${t.id}/plans?filter=${when}&order=${order}&per_page=${perType}`);
      return r.data.map((p) => ({
        id: p.id,
        serviceTypeId: t.id,
        serviceTypeName: t.attributes.name,
        title: p.attributes.title,
        seriesTitle: p.attributes.series_title,
        dates: p.attributes.dates,
        sortDate: p.attributes.sort_date,
        itemsCount: p.attributes.items_count,
        url: p.attributes.planning_center_url,
      }));
    }),
  );
  const all = lists.flat();
  return all.sort((a, b) => (when === "future" ? a.sortDate.localeCompare(b.sortDate) : b.sortDate.localeCompare(a.sortDate)));
}

/** A plan's items in order, with each song's arrangement and chosen key. */
export async function planItems(serviceTypeId: string, planId: string): Promise<PcoPlanItem[]> {
  const r = await pco<{
    data: (Resource<{
      title: string;
      item_type: string;
      length: number | null;
      description: string | null;
      key_name: string | null;
      sequence: number;
    }> & { relationships?: { song?: Rel; arrangement?: Rel; key?: Rel } })[];
    included?: Resource<{ name?: string | null; starting_key?: string | null }>[];
  }>(`/service_types/${serviceTypeId}/plans/${planId}/items?include=arrangement,key&per_page=100`);
  const included = new Map((r.included ?? []).map((x) => [`${x.type}:${x.id}`, x.attributes]));
  const ref = (rel: Rel) => (rel?.data ? included.get(`${rel.data.type}:${rel.data.id}`) : undefined);
  return r.data
    .sort((a, b) => a.attributes.sequence - b.attributes.sequence)
    .map((i) => {
      const type = (["song", "header", "media"].includes(i.attributes.item_type) ? i.attributes.item_type : "item") as PcoPlanItem["type"];
      const key = ref(i.relationships?.key);
      return {
        id: i.id,
        type,
        title: i.attributes.title,
        length: i.attributes.length,
        description: i.attributes.description,
        songId: i.relationships?.song?.data?.id ?? null,
        arrangementId: i.relationships?.arrangement?.data?.id ?? null,
        arrangementName: ref(i.relationships?.arrangement)?.name ?? null,
        key: i.attributes.key_name || key?.starting_key || key?.name || null,
      };
    });
}

/**
 * Add a song to a plan (with its arrangement and key), placed after `afterItemId` or at the end.
 * Returns a warning if it was added but couldn't be moved into place.
 */
export async function addSongToPlan(
  serviceTypeId: string,
  planId: string,
  song: { songId: string; arrangementId: string | null; key?: string | null },
  afterItemId?: string | null,
): Promise<{ itemId: string; warning: string | null }> {
  const base = `/service_types/${serviceTypeId}/plans/${planId}`;
  let keyId: string | null = null;
  if (song.key && song.arrangementId) {
    try {
      keyId = (await ensureKey(song.songId, song.arrangementId, song.key)).id;
    } catch {
      keyId = null; // still add the song; the key can be picked in Planning Center
    }
  }
  // Without a title Planning Center names the item "New Item"; use the song's own title.
  let title: string | undefined;
  try {
    title = (await pco<{ data: Resource<{ title: string }> }>(`/songs/${song.songId}`)).data.attributes.title || undefined;
  } catch {
    title = undefined;
  }
  const attrs = {
    ...(title ? { title } : {}),
    song_id: song.songId,
    ...(song.arrangementId ? { arrangement_id: song.arrangementId } : {}),
    ...(keyId ? { key_id: keyId } : {}),
  };
  let created: { data: Resource<unknown> };
  try {
    created = await pco(`${base}/items`, { method: "POST", body: JSON.stringify({ data: { type: "Item", attributes: attrs } }) });
  } catch (e) {
    if (e instanceof PcoError && [401, 403, 429].includes(e.status)) throw e;
    // Some accounts want the links as JSON:API relationships instead of *_id attributes.
    const rel = (type: string, id: string | null | undefined) => (id ? { data: { type, id } } : undefined);
    created = await pco(`${base}/items`, {
      method: "POST",
      body: JSON.stringify({
        data: {
          type: "Item",
          attributes: title ? { title } : {},
          relationships: {
            song: rel("Song", song.songId),
            ...(song.arrangementId ? { arrangement: rel("Arrangement", song.arrangementId) } : {}),
            ...(keyId ? { key: rel("Key", keyId) } : {}),
          },
        },
      }),
    });
  }
  const itemId = created.data.id;
  if (!afterItemId) return { itemId, warning: null };

  // New items go to the end; move it to just after the chosen item.
  try {
    const order = (await planItems(serviceTypeId, planId)).map((i) => i.id).filter((id) => id !== itemId);
    const at = order.indexOf(afterItemId);
    if (at === -1) return { itemId, warning: null };
    order.splice(at + 1, 0, itemId);
    await reorderPlanItems(serviceTypeId, planId, order);
    return { itemId, warning: null };
  } catch {
    return { itemId, warning: "Added at the end of the plan; drag it into place in Planning Center." };
  }
}

/** Remove one item (e.g. a song) from a plan. The song itself stays in the song library. */
export async function removePlanItem(serviceTypeId: string, planId: string, itemId: string): Promise<void> {
  await pco(`/service_types/${serviceTypeId}/plans/${planId}/items/${itemId}`, { method: "DELETE" });
}

/** Put a plan's items in this order (every item id, first to last). */
export async function reorderPlanItems(serviceTypeId: string, planId: string, order: string[]): Promise<void> {
  await pco(`/service_types/${serviceTypeId}/plans/${planId}/item_reorder`, {
    method: "POST",
    body: JSON.stringify({ data: { type: "PlanItemReorder", attributes: { sequence: order } } }),
  });
}

/** One plan's date, titles and service type name. */
export async function planInfo(serviceTypeId: string, planId: string): Promise<PcoPlan> {
  const [t, p] = await Promise.all([
    pco<{ data: Resource<{ name: string }> }>(`/service_types/${serviceTypeId}`),
    pco<{
      data: Resource<{
        title: string | null;
        series_title: string | null;
        dates: string;
        sort_date: string;
        items_count: number;
        planning_center_url: string;
      }>;
    }>(`/service_types/${serviceTypeId}/plans/${planId}`),
  ]);
  const a = p.data.attributes;
  return {
    id: p.data.id,
    serviceTypeId,
    serviceTypeName: t.data.attributes.name,
    title: a.title,
    seriesTitle: a.series_title,
    dates: a.dates,
    sortDate: a.sort_date,
    itemsCount: a.items_count,
    url: a.planning_center_url,
  };
}

/** The church's time zone, for deciding which day a service is on. */
const CHURCH_TZ = process.env.CHURCH_TIME_ZONE || "America/New_York";
const dayIn = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: CHURCH_TZ });

/**
 * The service a shared Music Stand link should show for a service type: today's service until the end
 * of its day, otherwise the next one. So a Sunday link shows that Sunday's set all week, through Sunday,
 * and moves to the next Sunday on Monday.
 */
export async function currentPlan(serviceTypeId: string): Promise<{ planId: string } | null> {
  type P = { data: Resource<{ sort_date: string }>[] };
  const [past, future] = await Promise.all([
    pco<P>(`/service_types/${serviceTypeId}/plans?filter=past&order=-sort_date&per_page=1`),
    pco<P>(`/service_types/${serviceTypeId}/plans?filter=future&order=sort_date&per_page=1`),
  ]);
  const last = past.data[0];
  if (last && dayIn(new Date(last.attributes.sort_date)) === dayIn(new Date())) return { planId: last.id };
  const next = future.data[0] ?? null;
  return next ? { planId: next.id } : null;
}
