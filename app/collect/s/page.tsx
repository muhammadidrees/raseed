import { Suspense } from "react";
import { CollectTheme } from "../CollectTheme";
import { StatementView } from "./StatementView";

export const metadata = {
  title: "Statement — Raseed",
  robots: { index: false },
};

export default function StatementPage() {
  return (
    <CollectTheme>
      <Suspense>
        <StatementView />
      </Suspense>
    </CollectTheme>
  );
}
