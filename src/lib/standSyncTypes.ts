/** Band sync for the Music Stand: one leader's place in the set, which followers' stands copy. */
export interface SyncState {
  /** Goes up on every change, so a follower can tell what's new. */
  v: number;
  leader: { id: string; name: string } | null;
  /** The plan item (song) on the leader's stand. */
  item?: string;
  /** The song part the leader is on. */
  section?: string;
  /** The leader's key change for that song, in semitones from the chart's key. */
  offset?: number;
  bpm?: number;
  /** The leader's click, shared only over direct Wi-Fi links (times on the leader's clock). */
  metro?: SharedClick | null;
}

/** A running click: beat n at `startAt + n × 60000 / bpm` ms on the leader's clock. */
export interface SharedClick {
  startAt: number;
  bpm: number;
}

export type SyncAction =
  | { action: "lead"; id: string; name: string; force?: boolean }
  | { action: "update"; id: string; item?: string; section?: string; offset?: number; bpm?: number }
  | { action: "stop"; id: string }
  /** Connection setup for a direct Wi-Fi link between two stands, passed along to `to`. */
  | { action: "signal"; id: string; to: string; data: string };

/** A connection setup message waiting for a stand. */
export interface SyncSignal {
  from: string;
  data: string;
}

/** A leader that hasn't been heard from in this long (closed the page, lost Wi-Fi) no longer leads. */
export const LEADER_TIMEOUT_MS = 150_000;
