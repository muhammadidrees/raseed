import { redirect } from "next/navigation";

/** Short sign-in address for everyone (raseedhq.com/login). */
export default async function LoginShortcut({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const next = (await searchParams).next;
  redirect(typeof next === "string" ? `/admin/login?next=${encodeURIComponent(next)}` : "/admin/login");
}
