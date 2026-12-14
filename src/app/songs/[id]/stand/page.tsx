"use client";

import { useParams } from "next/navigation";
import MusicStand from "@/components/MusicStand";

/** Solo Music Stand: one song from the library, opened from the editor's Stand button. */
export default function SoloMusicStand() {
  const { id } = useParams<{ id: string }>();
  return <MusicStand soloSongId={id} />;
}
