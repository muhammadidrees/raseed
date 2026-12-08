import { CollectProvider } from "../CollectProvider";
import { CollectTheme } from "../CollectTheme";
import { AdminScreen } from "./AdminScreen";

export const metadata = {
  title: "Collect admin — Raseed",
  robots: { index: false },
};

export default function CollectAdminPage() {
  return (
    <CollectTheme>
      <CollectProvider>
        <AdminScreen />
      </CollectProvider>
    </CollectTheme>
  );
}
