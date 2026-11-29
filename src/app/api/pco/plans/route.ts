import { NextResponse } from "next/server";
import { requireRole } from "@/lib/authz";
import { listPlans, PcoError } from "@/lib/pco";

export const runtime = "nodejs";

/** Upcoming plans (?when=past for recent ones) across all service types. */
export async function GET(req: Request) {
  const allowed = await requireRole(req, "viewer");
  if (allowed instanceof NextResponse) return allowed;
  const when = new URL(req.url).searchParams.get("when") === "past" ? "past" : "future";
  try {
    return NextResponse.json(await listPlans(when));
  } catch (e) {
    if (e instanceof PcoError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
