import { redirect } from "next/navigation";
import { Button, Center, Stack, Text, Title } from "@mantine/core";
import { TEMPLATES } from "@/lib/collect/templates";
import { collectStore, resolveAccess } from "@/lib/collect/server/next";
import { CollectProvider } from "../../collect/CollectProvider";
import { CollectTheme } from "../../collect/CollectTheme";
import { CollectorScreen } from "../../collect/CollectorScreen";
import { AdminScreen } from "../../collect/admin/AdminScreen";
import { SetupScreen } from "./SetupScreen";

/**
 * A real organization's Collect screens (/c/{slug}, /c/{slug}/admin): checks
 * sign-in and membership on the server, offers the owner a first-time setup,
 * then renders the same screens as the demo, talking to the server API.
 */
export async function OrgCollect({ slug, screen }: { slug: string; screen: "collector" | "admin" }) {
  const here = `/c/${encodeURIComponent(slug)}${screen === "admin" ? "/admin" : ""}`;
  const access = await resolveAccess(slug);
  if (!access.ok) {
    if (access.reason === "signin") redirect(`/admin/login?next=${encodeURIComponent(here)}`);
    return (
      <CollectTheme>
        <Center h="100dvh" p="md">
          <Stack align="center" gap="sm" maw={360} ta="center">
            <Title order={3}>Can&apos;t open this</Title>
            <Text c="dimmed">{access.message}</Text>
            <Button component="a" href="/admin" variant="light">
              Your organizations
            </Button>
          </Stack>
        </Center>
      </CollectTheme>
    );
  }

  const { org, member } = access.caller;
  if (!(await collectStore().exists(org.id))) {
    return (
      <CollectTheme>
        <SetupScreen slug={org.slug} orgName={org.name} canStart={member.role === "owner"} templates={TEMPLATES} />
      </CollectTheme>
    );
  }

  return (
    <CollectTheme>
      <CollectProvider org={org.slug}>{screen === "admin" ? <AdminScreen /> : <CollectorScreen />}</CollectProvider>
    </CollectTheme>
  );
}
