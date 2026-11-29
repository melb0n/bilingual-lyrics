import { NextResponse } from "next/server";
import { requireRole } from "@/lib/authz";
import { addSongToPlan, PcoError, planItems } from "@/lib/pco";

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

/** Add a Planning Center song to this plan: { songId, arrangementId?, key?, afterItemId? } */
export async function POST(req: Request, { params }: { params: Promise<{ serviceTypeId: string; planId: string }> }) {
  const allowed = await requireRole(req, "editor");
  if (allowed instanceof NextResponse) return allowed;
  const { serviceTypeId, planId } = await params;
  const body = (await req.json().catch(() => null)) as {
    songId?: string;
    arrangementId?: string | null;
    key?: string | null;
    afterItemId?: string | null;
  } | null;
  const id = (v: unknown) => typeof v === "string" && /^\d{1,20}$/.test(v);
  if (
    !id(serviceTypeId) ||
    !id(planId) ||
    !body ||
    !id(body.songId) ||
    (body.arrangementId && !id(body.arrangementId)) ||
    (body.afterItemId && !id(body.afterItemId))
  ) {
    return NextResponse.json({ error: "Invalid song or plan." }, { status: 400 });
  }
  try {
    const out = await addSongToPlan(
      serviceTypeId,
      planId,
      { songId: body.songId!, arrangementId: body.arrangementId ?? null, key: body.key?.slice(0, 10) ?? null },
      body.afterItemId ?? null,
    );
    return NextResponse.json(out);
  } catch (e) {
    if (e instanceof PcoError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
