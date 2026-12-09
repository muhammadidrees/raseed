/**
 * Next.js + Supabase glue for the Collect server: who is signed in, which
 * organization, which store. Server-only (uses the secret key).
 *
 * Sign-in is the existing Supabase email + password (/admin/login). Roles come
 * from organization_members: owner → owner, editor → admin. Collectors get
 * their own sign-in (QR on their phone) with the Members page — until then an
 * owner/admin can use the collector screen.
 */

import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Role } from "../types";
import { errorResponse, handleRequest, type ApiResponse, type Caller } from "./api";
import { FileStore } from "./dev-store";
import type { CollectStore } from "./store";
import { SupabaseStore } from "./supabase-store";

/** `COLLECT_DEV_STORE=1 pnpm dev`: local JSON file, everyone is the owner. Never in production builds. */
export function devMode(): boolean {
  return process.env.NODE_ENV === "development" && process.env.COLLECT_DEV_STORE === "1";
}

const secretKey = () => process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;

let admin: SupabaseClient | null = null;
function adminClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = secretKey();
  if (!url || !key) throw new Error("SUPABASE_SECRET_KEY is not set on the server");
  admin ??= createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return admin;
}

export function collectStore(): CollectStore {
  return devMode() ? new FileStore() : new SupabaseStore(adminClient());
}

async function signedInUser() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) return null;
  const jar = await cookies();
  const supabase = createServerClient(url, anon, {
    cookies: {
      getAll: () => jar.getAll(),
      setAll: (list: { name: string; value: string; options: Record<string, unknown> }[]) => {
        try {
          list.forEach(({ name, value, options }) => jar.set(name, value, options));
        } catch {
          // Server components can't set cookies; middleware.ts refreshes the session for /c/*.
        }
      },
    },
  });
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user;
}

export type Access =
  | { ok: true; caller: Caller }
  | { ok: false; reason: "signin" | "denied" | "config"; message: string };

const titleCase = (slug: string) => slug.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

/** Is the signed-in person a member of this organization, and as what? */
export async function resolveAccess(slug: string): Promise<Access> {
  const clean = slug.trim().toLowerCase();
  if (devMode()) {
    return {
      ok: true,
      caller: {
        org: { id: `dev-${clean}`, slug: clean, name: titleCase(clean) },
        member: { id: "dev-owner", name: "Owner (dev)", role: "owner" },
      },
    };
  }
  if (!secretKey())
    return { ok: false, reason: "config", message: "The server isn't connected to the database yet (SUPABASE_SECRET_KEY)." };
  const user = await signedInUser();
  if (!user) return { ok: false, reason: "signin", message: "Please sign in" };

  const { data, error } = await adminClient()
    .from("organization_members")
    .select("role, display_name, organizations!inner(id, slug, name)")
    .eq("user_id", user.id)
    .eq("organizations.slug", clean)
    .maybeSingle();
  if (error) throw new Error(`Membership lookup: ${error.message}`);
  if (!data) return { ok: false, reason: "denied", message: "You don't have access to this organization." };

  const org = (Array.isArray(data.organizations) ? data.organizations[0] : data.organizations) as {
    id: string;
    slug: string;
    name: string;
  };
  const role: Role = data.role === "owner" ? "owner" : "admin";
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  // Never the email: names are printed on receipts that residents receive.
  const name =
    (data.display_name as string | null)?.trim() ||
    String(meta.full_name ?? meta.name ?? "").trim() ||
    (role === "owner" ? "Owner" : "Admin");
  return { ok: true, caller: { org, member: { id: user.id, name, role } } };
}

const STATUS = { signin: 401, denied: 403, config: 503 } as const;

export async function handleCollectApi(slug: string, method: string, path: string, body: unknown): Promise<ApiResponse> {
  try {
    const access = await resolveAccess(slug);
    if (!access.ok)
      return {
        status: STATUS[access.reason],
        body: JSON.stringify({ code: access.reason === "denied" ? "forbidden" : "invalid", message: access.message }),
        contentType: "application/json",
      };
    return await handleRequest(collectStore(), access.caller, method, path, body);
  } catch (e) {
    return errorResponse(e);
  }
}
