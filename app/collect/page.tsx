import { CollectProvider } from "./CollectProvider";
import { CollectTheme } from "./CollectTheme";
import { CollectorScreen } from "./CollectorScreen";

export const metadata = {
  title: "Collect — Raseed",
  robots: { index: false },
};

export const viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
};

export default function CollectPage() {
  return (
    <CollectTheme>
      <CollectProvider>
        <CollectorScreen />
      </CollectProvider>
    </CollectTheme>
  );
}
