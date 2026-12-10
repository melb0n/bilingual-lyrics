import type { PcoPlan, PcoPlanItem } from "./pco";
import type { Song } from "./types";

/** One song on the Music Stand. */
export interface StandSong {
  item: PcoPlanItem;
  song: Song | null;
  /** "site": the site's bilingual song; "pco": Planning Center's chart; "none": nothing to show. */
  source: "site" | "pco" | "none";
  error?: string;
}

export interface StandData {
  plan: PcoPlan;
  songs: StandSong[];
}
