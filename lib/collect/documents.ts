/**
 * Locked documents: snapshot text, fingerprint, chain, and self-contained
 * share links. See DESIGN.md §14.
 *
 * The snapshot text is produced ONCE at issue and stored verbatim; the hash is
 * of those exact bytes. Verifying never re-serializes — it re-hashes the
 * stored text — so key order or whitespace can never cause a false mismatch.
 */

import { sha256Hex } from "./sha256";
import type { ReceiptSnapshot } from "./types";

export const GENESIS_HASH = "0".repeat(64);

/** No 0/O, 1/l/I: easy to read aloud or type from a printout. */
const TOKEN_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** Random id for a public link: 10 characters ≈ 58 bits, so links can't be guessed. */
export function newToken(length = 10): string {
  const n = TOKEN_ALPHABET.length;
  const limit = 256 - (256 % n); // reject bytes that would bias the result
  let out = "";
  while (out.length < length) {
    const bytes = new Uint8Array(length * 2);
    crypto.getRandomValues(bytes);
    for (const b of bytes) if (b < limit && out.length < length) out += TOKEN_ALPHABET[b % n];
  }
  return out;
}

export function receiptSnapshotText(s: ReceiptSnapshot): string {
  // Build with a fixed key order (object literal order is preserved by JSON.stringify).
  // v2 adds `method` right after `mode`; v1 text is never re-serialized, only re-hashed.
  const ordered: ReceiptSnapshot = {
    v: s.v,
    kind: s.kind,
    template: s.template,
    org: s.org,
    no: s.no,
    issuedAt: s.issuedAt,
    unitWord: s.unitWord,
    unit: s.unit,
    resident: s.resident,
    amount: s.amount,
    currency: s.currency,
    mode: s.mode,
    ...(s.method !== undefined ? { method: s.method } : {}),
    lines: s.lines.map((l) => ({ m: l.m, r: l.r, icon: l.icon, name: l.name, amount: l.amount })),
    advance: s.advance,
    balanceAfter: s.balanceAfter,
    paidUpTo: s.paidUpTo,
    collectedBy: s.collectedBy,
  };
  return JSON.stringify(ordered);
}

export const contentHash = (snapshotText: string) => sha256Hex(snapshotText);
export const chainHash = (prev: string, content: string) => sha256Hex(prev + content);

/** "7F3A-91C2-0B5E-44D8" — first 64 bits of the hash, printed on the receipt. */
export function fingerprint(hash: string): string {
  return hash
    .slice(0, 16)
    .toUpperCase()
    .match(/.{4}/g)!
    .join("-");
}

export function receiptNoLabel(n: number): string {
  return `R-${String(n).padStart(4, "0")}`;
}

// ---------------------------------------------------------------------------
// Self-contained share links (the public demo, and statements).
// A real organization's receipts link by short token instead: /r/{token}.
// ---------------------------------------------------------------------------

export type SharedReceipt = {
  /** Snapshot text exactly as hashed. */
  s: string;
  /** Content hash as recorded by the issuer. */
  h: string;
  /** Status when the link was made. */
  x?: { at: string; reason: string };
};

export type StatementSnapshot = {
  v: 1;
  kind: "statement";
  org: string;
  unitWord: string;
  unit: string;
  resident: string | null;
  asOf: string;
  currency: string;
  /** Positive = owes; negative = advance. */
  balance: number;
  paidUpTo: string | null;
  due: { m: string; icon: string; name: string; amount: number; old: boolean }[];
  /** `mode` is the payment method's name (older links: "cash" | "bank"). */
  recent: { no: string; at: string; amount: number; mode: string }[];
};

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(s: string): string | null {
  try {
    const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(b64 + "===".slice((b64.length + 3) % 4));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

export const encodeShared = (x: unknown) => toBase64Url(JSON.stringify(x));

export type OpenedReceipt = { shared: SharedReceipt; snapshot: ReceiptSnapshot; verified: boolean };

/** Parse a receipt and re-hash its exact text (done in the reader's browser). */
export function openSharedReceipt(shared: SharedReceipt): OpenedReceipt | null {
  try {
    if (typeof shared.s !== "string" || typeof shared.h !== "string") return null;
    const snapshot = JSON.parse(shared.s) as ReceiptSnapshot;
    if (snapshot.kind !== "receipt" || !Array.isArray(snapshot.lines)) return null;
    return { shared, snapshot, verified: contentHash(shared.s) === shared.h };
  } catch {
    return null;
  }
}

export function decodeSharedReceipt(param: string): OpenedReceipt | null {
  const text = fromBase64Url(param);
  if (!text) return null;
  try {
    return openSharedReceipt(JSON.parse(text) as SharedReceipt);
  } catch {
    return null;
  }
}

export function decodeStatement(param: string): StatementSnapshot | null {
  const text = fromBase64Url(param);
  if (!text) return null;
  try {
    const s = JSON.parse(text) as StatementSnapshot;
    return s.kind === "statement" && Array.isArray(s.due) ? s : null;
  } catch {
    return null;
  }
}
