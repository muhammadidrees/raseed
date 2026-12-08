import { CollectTheme } from "../CollectTheme";
import { SetupScreen } from "./SetupScreen";

export const metadata = {
  title: "Collection setup — Raseed",
  robots: { index: false },
};

export default function CollectSetupPage() {
  return (
    <CollectTheme>
      <SetupScreen />
    </CollectTheme>
  );
}
