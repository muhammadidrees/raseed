"use client";

import { useEffect, useState } from "react";
import { ActionIcon, Box, Button, Group, List, Modal, Paper, Text, ThemeIcon } from "@mantine/core";
import { IconDotsVertical, IconDownload, IconShare2, IconSquarePlus, IconX } from "@tabler/icons-react";

/** Chrome / Edge / Samsung Internet's install event (not in TypeScript's DOM types yet). */
type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

type Platform = "ios" | "android" | "other";

const DISMISSED_KEY = "raseed.installHint.dismissed";

function isInstalled() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function platformOf(): Platform {
  const ua = navigator.userAgent;
  // iPadOS reports itself as a Mac; touch points give it away.
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return "ios";
  if (/Android/.test(ua)) return "android";
  return "other";
}

/**
 * "Install Raseed on this phone" strip for the building screens (/c/{slug}).
 * Android: the button opens Chrome's own install dialog when Chrome offers one,
 * otherwise shows where it is in the ⋮ menu. iPhone never offers an install
 * dialog, so the button shows the Share → Add to Home Screen steps. Hidden
 * inside the installed app, on pages without a manifest (the public demo),
 * on computers without an install offer, and after "×".
 */
export function InstallAppBanner() {
  const [platform, setPlatform] = useState<Platform | null>(null);
  const [offer, setOffer] = useState<InstallPromptEvent | null>(null);
  const [hidden, setHidden] = useState(true);
  const [stepsOpen, setStepsOpen] = useState(false);

  useEffect(() => {
    if (!document.querySelector('link[rel="manifest"]') || isInstalled()) return;
    let dismissed = false;
    try {
      dismissed = localStorage.getItem(DISMISSED_KEY) === "1";
    } catch {}
    setPlatform(platformOf());
    setHidden(dismissed);
    const onOffer = (e: Event) => {
      e.preventDefault(); // our button replaces Chrome's own mini bar
      setOffer(e as InstallPromptEvent);
    };
    const onInstalled = () => {
      setOffer(null);
      setHidden(true);
    };
    window.addEventListener("beforeinstallprompt", onOffer);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onOffer);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (hidden || !platform || (platform === "other" && !offer)) return null;

  const install = async () => {
    if (!offer) return setStepsOpen(true);
    await offer.prompt();
    const { outcome } = await offer.userChoice;
    setOffer(null); // Chrome's offer works once
    if (outcome === "accepted") setHidden(true);
  };

  const dismiss = () => {
    setHidden(true);
    try {
      localStorage.setItem(DISMISSED_KEY, "1");
    } catch {}
  };

  return (
    <>
      <Paper withBorder radius="md" p="xs" mb="md" bg="#f1f3ff" style={{ borderColor: "#c5caf7" }} className="no-print">
        <Group gap="sm" wrap="nowrap">
          <ThemeIcon size={36} radius="md" variant="gradient" gradient={{ from: "#6b76eb", to: "#2730a1", deg: 135 }}>
            <Text fw={800} c="white" fz={20}>
              R
            </Text>
          </ThemeIcon>
          <Box style={{ flex: 1, minWidth: 0 }}>
            <Text fw={700} size="sm" lh={1.3}>
              Install Raseed on this phone
            </Text>
            <Text size="xs" c="dimmed" lh={1.3}>
              ایپ فون پر لگائیں
            </Text>
          </Box>
          <Button size="compact-sm" leftSection={<IconDownload size={16} />} onClick={install}>
            Install
          </Button>
          <ActionIcon variant="subtle" color="gray" onClick={dismiss} aria-label="Hide install tip">
            <IconX size={16} />
          </ActionIcon>
        </Group>
      </Paper>

      <Modal opened={stepsOpen} onClose={() => setStepsOpen(false)} title="Put Raseed on your home screen" centered>
        {platform === "ios" ? <IosSteps /> : <AndroidSteps />}
      </Modal>
    </>
  );
}

function Step({ children }: { children: React.ReactNode }) {
  return <List.Item>{children}</List.Item>;
}

const inline = { verticalAlign: "-3px" } as const;

function IosSteps() {
  return (
    <>
      <List type="ordered" spacing="sm">
        <Step>
          Tap <b>•••</b> next to the address, then <b>Share</b> <IconShare2 size={18} style={inline} />. (Older
          iPhones: the Share button at the bottom.)
        </Step>
        <Step>
          Tap <b>View More</b>, then <b>Add to Home Screen</b> <IconSquarePlus size={18} style={inline} />. (Older
          iPhones: scroll down to it.)
        </Step>
        <Step>
          Leave <b>Open as Web App</b> on, then tap <b>Add</b>.
        </Step>
        <Step>
          Open Raseed from the new <b>R</b> icon. If it asks, sign in once.
        </Step>
      </List>
      <Text size="sm" c="dimmed" mt="md">
        Opened this from WhatsApp or Gmail? Open the page in <b>Safari</b> first.
      </Text>
    </>
  );
}

function AndroidSteps() {
  return (
    <>
      <List type="ordered" spacing="sm">
        <Step>
          Tap Chrome&apos;s menu <IconDotsVertical size={18} style={inline} /> at the top right.
        </Step>
        <Step>
          Tap <b>Install app</b> (or <b>Add to home screen</b> → <b>Install</b>).
        </Step>
        <Step>
          Open Raseed from the new <b>R</b> icon.
        </Step>
      </List>
      <Text size="sm" c="dimmed" mt="md">
        Opened this from WhatsApp or Gmail? Tap <IconDotsVertical size={14} style={inline} /> →{" "}
        <b>Open in Chrome</b> first.
      </Text>
    </>
  );
}
