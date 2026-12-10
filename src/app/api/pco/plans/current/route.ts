import { NextResponse } from "next/server";
import { requireRole } from "@/lib/authz";
import { currentPlan, PcoError } from "@/lib/pco";

export const runtime = "nodejs";

/** The service a shared Music Stand link shows: ?serviceTypeId=… → { planId } */
export async function GET(req: Request) {
  const allowed = await requireRole(req, "viewer");
  if (allowed instanceof NextResponse) return allowed;
  const serviceTypeId = new URL(req.url).searchParams.get("serviceTypeId") ?? "";
  if (!/^\d{1,20}$/.test(serviceTypeId)) return NextResponse.json({ error: "Invalid service type." }, { status: 400 });
  try {
    const plan = await currentPlan(serviceTypeId);
    if (!plan) return NextResponse.json({ error: "There's no upcoming service of this type in Planning Center." }, { status: 404 });
    return NextResponse.json(plan, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof PcoError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
