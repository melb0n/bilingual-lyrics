import "server-only";
import { planInfo, planItems, songForImport } from "./pco";
import { pcoToSong } from "./pcoSong";
import type { StandData, StandSong } from "./standTypes";
import { getSong, listSongs } from "./store";

/** A plan with each song ready for the Music Stand: the site's song when there is one, else Planning Center's chart. */
export async function buildStand(serviceTypeId: string, planId: string): Promise<StandData> {
  const [plan, items, local] = await Promise.all([planInfo(serviceTypeId, planId), planItems(serviceTypeId, planId), listSongs()]);
  const byId = new Map(local.filter((s) => s.pcoSongId).map((s) => [s.pcoSongId!, s]));
  const byTitle = new Map(local.map((s) => [s.title.trim().toLowerCase(), s]));
  const songs = await Promise.all(
    items
      .filter((i) => i.type === "song")
      .map(async (item): Promise<StandSong> => {
        try {
          const site = (item.songId && byId.get(item.songId)) || byTitle.get(item.title.trim().toLowerCase());
          const full = site ? await getSong(site.id) : null;
          if (full) return { item, song: full, source: "site" };
          if (item.songId) {
            const song = pcoToSong(await songForImport(item.songId, item.arrangementId ?? undefined), "auto", 4);
            if (song) return { item, song, source: "pco" };
          }
          return { item, song: null, source: "none" };
        } catch (e) {
          return { item, song: null, source: "none", error: (e as Error).message };
        }
      }),
  );
  return { plan, songs };
}

/** Only what the Music Stand shows, for the public link (no Planning Center links or site history). */
export function publicStand(d: StandData): StandData {
  return {
    plan: { ...d.plan, url: "" },
    songs: d.songs.map((s) => ({
      ...s,
      song: s.song && { ...s.song, pco: undefined, originalKey: undefined, style: s.song.style },
    })),
  };
}
