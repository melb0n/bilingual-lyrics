import "server-only";
import { kv } from "./store";
import { LEADER_TIMEOUT_MS, type SyncAction, type SyncState } from "./standSyncTypes";

interface Stored extends SyncState {
  /** When the leader last checked in (server clock). */
  at: number;
}

const store = () => kv("stand-sync");
const key = (serviceTypeId: string, planId: string) => `${serviceTypeId}:${planId}`;
const EMPTY: Stored = { v: 0, leader: null, at: 0 };

async function read(k: string): Promise<Stored> {
  const raw = await (await store()).get(k);
  const s: Stored = raw ? { ...EMPTY, ...(JSON.parse(raw) as Stored) } : EMPTY;
  // A leader who went quiet has left.
  if (s.leader && Date.now() - s.at > LEADER_TIMEOUT_MS) return { ...s, leader: null };
  return s;
}

const publicState = (s: Stored): SyncState => ({ v: s.v, leader: s.leader, item: s.item, section: s.section, offset: s.offset, bpm: s.bpm });

export async function getSync(serviceTypeId: string, planId: string): Promise<SyncState> {
  return publicState(await read(key(serviceTypeId, planId)));
}

const clip = (s: unknown, n: number) => (typeof s === "string" ? s.slice(0, n) : undefined);
const int = (x: unknown, lo: number, hi: number) =>
  typeof x === "number" && Number.isFinite(x) ? Math.min(hi, Math.max(lo, Math.round(x))) : undefined;

/** Apply a leader's action. Returns the new state, or an error when someone else is leading. */
export async function applySync(
  serviceTypeId: string,
  planId: string,
  a: SyncAction,
): Promise<{ state: SyncState } | { error: string; state: SyncState }> {
  const k = key(serviceTypeId, planId);
  const s = await read(k);
  const id = clip(a.id, 64);
  if (!id) return { error: "Missing device id", state: publicState(s) };
  const mine = s.leader?.id === id;
  let next: Stored;
  if (a.action === "lead") {
    if (s.leader && !mine && !a.force) return { error: `${s.leader.name} is leading.`, state: publicState(s) };
    next = { ...s, v: s.v + 1, leader: { id, name: clip(a.name, 40)?.trim() || "Leader" }, at: Date.now() };
  } else if (!mine) {
    return { error: s.leader ? `${s.leader.name} is leading now.` : "You're not leading.", state: publicState(s) };
  } else if (a.action === "stop") {
    next = { ...s, v: s.v + 1, leader: null, at: Date.now() };
  } else {
    const patch = {
      item: clip(a.item, 64) ?? s.item,
      section: clip(a.section, 64) ?? s.section,
      offset: int(a.offset, -11, 11) ?? s.offset,
      bpm: int(a.bpm, 30, 300) ?? s.bpm,
    };
    const changed = (Object.keys(patch) as (keyof typeof patch)[]).some((f) => patch[f] !== s[f]);
    // Unchanged updates are check-ins: they keep the leader alive without bumping the version.
    next = { ...s, ...patch, v: changed ? s.v + 1 : s.v, at: Date.now() };
  }
  await (await store()).set(k, JSON.stringify(next));
  return { state: publicState(next) };
}
