import { readFile } from "node:fs/promises";
import path from "node:path";
import { ImageResponse } from "next/og";

/**
 * Home-screen icons for the installed app (manifest + iPhone). Drawn in code so
 * there is no image file to keep in sync: a white "R" on the Raseed indigo,
 * full-bleed, the letter well inside the middle 60% so Android's round/squircle
 * masks never cut it.
 */
const SIZES: Record<string, number> = {
  "192.png": 192,
  "512.png": 512,
  "maskable-512.png": 512,
  "apple-180.png": 180,
};

export const dynamic = "force-static";

/** Bold sans for the letter: Liberation Sans Bold (SIL OFL), already shipped with pdfjs-dist. */
async function boldFont(): Promise<ArrayBuffer | null> {
  try {
    const file = path.join(process.cwd(), "node_modules/pdfjs-dist/standard_fonts/LiberationSans-Bold.ttf");
    const buf = await readFile(file);
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
  } catch {
    return null; // falls back to the built-in font: thinner, still fine
  }
}

export function generateStaticParams() {
  return Object.keys(SIZES).map((name) => ({ name }));
}

export async function GET(_req: Request, { params }: { params: Promise<{ name: string }> }) {
  const size = SIZES[(await params).name];
  if (!size) return new Response("Not found", { status: 404 });
  const font = await boldFont();
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "linear-gradient(135deg, #6b76eb 0%, #4853e7 55%, #2730a1 100%)",
          color: "white",
          fontFamily: font ? "RaseedBold" : undefined,
          fontSize: Math.round(size * 0.6),
          fontWeight: 700,
          letterSpacing: "-0.04em",
          paddingBottom: Math.round(size * 0.03),
        }}
      >
        R
      </div>
    ),
    {
      width: size,
      height: size,
      fonts: font ? [{ name: "RaseedBold", data: font, weight: 700, style: "normal" }] : undefined,
    },
  );
}
