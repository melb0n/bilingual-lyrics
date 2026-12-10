import { NextResponse } from "next/server";
import { requireRole } from "@/lib/authz";
import { shareLinkFor } from "@/lib/shareLinks";

export const runtime = "nodejs";

/** The public Music Stand link code for a service type (made on first use): ?serviceTypeId=… */
export async function GET(req: Request) {
  const allowed = await requireRole(req, "editor");
  if (allowed instanceof NextResponse) return allowed;
  const id = new URL(req.url).searchParams.get("serviceTypeId") ?? "";
  if (!/^\d{1,20}$/.test(id)) return NextResponse.json({ error: "Invalid service type." }, { status: 400 });
  return NextResponse.json({ token: await shareLinkFor(id) });
}

/** Reset a service type's public link: the old link stops working. Body: { serviceTypeId } */
export async function POST(req: Request) {
  const allowed = await requireRole(req, "editor");
  if (allowed instanceof NextResponse) return allowed;
  const { serviceTypeId } = (await req.json().catch(() => ({}))) as { serviceTypeId?: string };
  if (!serviceTypeId || !/^\d{1,20}$/.test(serviceTypeId)) return NextResponse.json({ error: "Invalid service type." }, { status: 400 });
  return NextResponse.json({ token: await shareLinkFor(serviceTypeId, true) });
}
