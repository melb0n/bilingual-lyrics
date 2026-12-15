"use client";

import { useParams } from "next/navigation";
import MusicStand from "@/components/MusicStand";

/** Public Music Stand link (no sign-in): always the current service for one service type. */
export default function PublicMusicStand() {
  const { token } = useParams<{ token: string }>();
  return <MusicStand endpoint={`/api/public/stand/${encodeURIComponent(token)}`} shared link={token} />;
}
