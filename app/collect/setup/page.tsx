import { redirect } from "next/navigation";

/** Old prototype URL — setup now lives in the admin screen. */
export default function CollectSetupPage() {
  redirect("/collect/admin");
}
