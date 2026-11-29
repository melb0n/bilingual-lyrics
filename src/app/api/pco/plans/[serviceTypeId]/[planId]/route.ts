import { NextResponse } from "next/server";
import { requireRole } from "@/lib/authz";
import { PcoError, planItems } from "@/lib/pco";

export const runtime = "nodejs";

/** One plan's items (songs, headers, other items) in order. */
export async function GET(req: Request, { params }: { params: Promise<{ serviceTypeId: string; planId: string }> }) {
  const allowed = await requireRole(req, "viewer");
  if (allowed instanceof NextResponse) return allowed;
  const { serviceTypeId, planId } = await params;
  if (!/^\d{1,20}$/.test(serviceTypeId) || !/^\d{1,20}$/.test(planId)) {
    return NextResponse.json({ error: "Invalid plan." }, { status: 400 });
  }
  try {
    return NextResponse.json(await planItems(serviceTypeId, planId));
  } catch (e) {
    if (e instanceof PcoError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
