import { NextResponse } from "next/server";
import { currentUser } from "@/lib/authz";
import { resolveShareLink } from "@/lib/shareLinks";
import { applySync, getSync, takeSignals } from "@/lib/standSync";
import type { SyncAction } from "@/lib/standSyncTypes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ serviceTypeId: string; planId: string }> };
const ID = /^[0-9]{1,20}$/;
const noStore = { "Cache-Control": "no-store" };

/** Band sync is open to the signed-in team, and to anyone holding this service type's public stand link. */
async function allowed(req: Request, serviceTypeId: string): Promise<boolean> {
  const token = req.headers.get("x-stand-link");
  if (token && (await resolveShareLink(token)) === serviceTypeId) return true;
  return Boolean(await currentUser(req));
}

async function params(req: Request, ctx: Ctx) {
  const { serviceTypeId, planId } = await ctx.params;
  if (!ID.test(serviceTypeId) || !ID.test(planId)) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) };
  if (!(await allowed(req, serviceTypeId)))
    return { error: NextResponse.json({ error: "Open the Music Stand from its link, or sign in." }, { status: 403 }) };
  return { serviceTypeId, planId };
}

/** Where the leader is (followers check this every couple of seconds). */
export async function GET(req: Request, ctx: Ctx) {
  const p = await params(req, ctx);
  if ("error" in p) return p.error;
  // ?inbox=<device id>: also hand over connection setup messages for that stand.
  const inbox = new URL(req.url).searchParams.get("inbox");
  const [state, signals] = await Promise.all([
    getSync(p.serviceTypeId, p.planId),
    inbox ? takeSignals(p.serviceTypeId, p.planId, inbox) : Promise.resolve(undefined),
  ]);
  return NextResponse.json(signals?.length ? { ...state, signals } : state, { headers: noStore });
}

/** Lead, stop leading, or (as the leader) share where you are. */
export async function POST(req: Request, ctx: Ctx) {
  const p = await params(req, ctx);
  if ("error" in p) return p.error;
  const body = (await req.json().catch(() => null)) as SyncAction | null;
  if (!body || !["lead", "update", "stop", "signal"].includes(body.action))
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  const out = await applySync(p.serviceTypeId, p.planId, body);
  return NextResponse.json(out, { status: "error" in out ? 409 : 200, headers: noStore });
}
