"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import MusicStand from "@/components/MusicStand";
import { friendlyError } from "@/lib/errors";

/**
 * Shareable link: /stand/{serviceTypeId} always opens the Music Stand for that service type's
 * current service (today's until the day ends, then the next one).
 */
export default function SharedMusicStand() {
  const { serviceTypeId } = useParams<{ serviceTypeId: string }>();
  const [planId, setPlanId] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch(`/api/pco/plans/current?serviceTypeId=${encodeURIComponent(serviceTypeId)}`, { cache: "no-store" })
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(friendlyError(data.error, r.status));
        setPlanId(data.planId as string);
      })
      .catch((e) => setError((e as Error).message));
  }, [serviceTypeId]);

  if (error) {
    return (
      <main className="mx-auto max-w-xl space-y-3 px-4 py-10">
        <Link href="/plans" className="text-sm text-muted hover:text-foreground">
          ← Plans
        </Link>
        <p className="rounded-lg bg-red-500/10 p-3 text-sm text-red-600">{error}</p>
      </main>
    );
  }
  if (!planId) {
    return (
      <div className="grid h-dvh place-items-center text-sm text-muted" role="status">
        Finding the next service…
      </div>
    );
  }
  return <MusicStand serviceTypeId={serviceTypeId} planId={planId} />;
}
