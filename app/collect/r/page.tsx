import { Suspense } from "react";
import { CollectTheme } from "../CollectTheme";
import { ReceiptView } from "./ReceiptView";

export const metadata = {
  title: "Payment receipt — Raseed",
  robots: { index: false },
};

export default function ReceiptPage() {
  return (
    <CollectTheme>
      <Suspense>
        <ReceiptView />
      </Suspense>
    </CollectTheme>
  );
}
