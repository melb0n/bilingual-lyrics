import { NextResponse } from "next/server";
import { requireRole } from "@/lib/authz";
import { PcoError } from "@/lib/pco";
import { buildStand } from "@/lib/stand";

export const runtime = "nodejs";

/** A plan's songs for the Music Stand. */
export async function GET(req: Request, ctx: { params: Promise<{ serviceTypeId: string; planId: string }> }) {
  const allowed = await requireRole(req, "viewer");
  if (allowed instanceof NextResponse) return allowed;
  const { serviceTypeId, planId } = await ctx.params;
  if (!/^\d{1,20}$/.test(serviceTypeId) || !/^\d{1,20}$/.test(planId)) {
    return NextResponse.json({ error: "Invalid plan." }, { status: 400 });
  }
  try {
    return NextResponse.json(await buildStand(serviceTypeId, planId));
  } catch (e) {
    if (e instanceof PcoError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
