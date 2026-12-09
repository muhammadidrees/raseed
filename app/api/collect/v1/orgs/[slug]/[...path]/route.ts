import { NextResponse, type NextRequest } from "next/server";
import { handleCollectApi } from "@/lib/collect/server/next";

// Next to the database (Supabase eu-west-1 = Ireland): each request makes a few
// database calls, so keeping them local matters more than the distance to the phone.
export const preferredRegion = "dub1";
export const dynamic = "force-dynamic";

async function handle(req: NextRequest, ctx: { params: Promise<{ slug: string; path: string[] }> }) {
  const { slug, path } = await ctx.params;
  const body = req.method === "GET" ? undefined : await req.json().catch(() => ({}));
  const res = await handleCollectApi(slug, req.method, `/${path.join("/")}`, body);
  return new NextResponse(res.status === 204 ? null : res.body, {
    status: res.status,
    headers: { "content-type": res.contentType, "cache-control": "no-store" },
  });
}

export { handle as GET, handle as POST, handle as PUT };
