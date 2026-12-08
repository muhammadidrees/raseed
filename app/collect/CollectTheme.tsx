"use client";

import { MantineProvider } from "@mantine/core";
import { Notifications } from "@mantine/notifications";
import { cssVariablesResolver, raseedTheme } from "@/lib/theme";

/**
 * Same theme as the rest of Raseed, but without the floating feedback button:
 * the collector screen must have nothing on it that isn't needed to collect.
 */
export function CollectTheme({ children }: { children: React.ReactNode }) {
  return (
    <MantineProvider
      theme={raseedTheme}
      cssVariablesResolver={cssVariablesResolver}
      defaultColorScheme="light"
    >
      <Notifications position="top-center" />
      {children}
    </MantineProvider>
  );
}
