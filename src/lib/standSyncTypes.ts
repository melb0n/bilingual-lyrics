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
}

export type SyncAction =
  | { action: "lead"; id: string; name: string; force?: boolean }
  | { action: "update"; id: string; item?: string; section?: string; offset?: number; bpm?: number }
  | { action: "stop"; id: string };

/** A leader that hasn't been heard from in this long (closed the page, lost Wi-Fi) no longer leads. */
export const LEADER_TIMEOUT_MS = 90_000;
