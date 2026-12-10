import { NextResponse } from "next/server";
import { currentPlan, PcoError } from "@/lib/pco";
import { resolveShareLink } from "@/lib/shareLinks";
import { buildStand, publicStand } from "@/lib/stand";
import type { StandData } from "@/lib/standTypes";

export const runtime = "nodejs";

// A band opening the link at once shouldn't each cost a round of Planning Center calls.
const cache = new Map<string, { at: number; data: StandData }>();
const FRESH_MS = 60_000;

/** Public (no sign-in): the current service's Music Stand for a shared link. */
export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const serviceTypeId = await resolveShareLink(token);
  if (!serviceTypeId) return NextResponse.json({ error: "This link isn't valid anymore. Ask for a new one." }, { status: 404 });
  const hit = cache.get(serviceTypeId);
  if (hit && Date.now() - hit.at < FRESH_MS) return NextResponse.json(hit.data, { headers: { "Cache-Control": "no-store" } });
  try {
    const plan = await currentPlan(serviceTypeId);
    if (!plan) return NextResponse.json({ error: "There's no upcoming service planned yet." }, { status: 404 });
    const data = publicStand(await buildStand(serviceTypeId, plan.planId));
    cache.set(serviceTypeId, { at: Date.now(), data });
    return NextResponse.json(data, { headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
  } catch (e) {
    if (e instanceof PcoError) return NextResponse.json({ error: "Couldn't load the service from Planning Center. Try again in a minute." }, { status: 502 });
    throw e;
  }
}
