"use client";

import { useParams } from "next/navigation";
import MusicStand from "@/components/MusicStand";

export default function PlanMusicStand() {
  const { serviceTypeId, planId } = useParams<{ serviceTypeId: string; planId: string }>();
  return <MusicStand endpoint={`/api/pco/plans/${serviceTypeId}/${planId}/stand`} />;
}
