// Pure helpers shared by the CLI, tests and frontend. No SDK imports —
// everything here is plain JS so it can run anywhere (including the browser).

/** Vector size the notary contract notarizes. */
export const CONTENT_SIZE = 512 as const;

/** Convert raw document bytes into the contract's Vector<512, Uint<8>> (zero-padded). */
export function bytesToContent(bytes: Uint8Array, size: number = CONTENT_SIZE): bigint[] {
  if (bytes.length > size) {
    throw new Error(`Document is ${bytes.length} bytes; the notary contract supports up to ${size} bytes per notarization.`);
  }
  const out = new Array<bigint>(size);
  for (let i = 0; i < size; i++) {
    out[i] = i < bytes.length ? BigInt(bytes[i]) : 0n;
  }
  return out;
}

/** Recover the original (padded) bytes of a notarized content vector. */
export function contentToBytes(content: bigint[]): Uint8Array {
  return Uint8Array.from(content.map((b) => Number(b)));
}

/** Encode bytes as a lowercase hex string (e.g. a fingerprint). */
export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Parse a lowercase/uppercase hex string into bytes. */
export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().replace(/^0x/i, '');
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(clean)) {
    throw new Error(`Invalid hex string: "${hex}"`);
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/** A document fingerprint is a 32-byte (64 hex char) hash. */
export function isFingerprint(s: string): boolean {
  return /^[0-9a-fA-F]{64}$/.test(s.trim());
}

export function formatFingerprint(hex: string, head = 16, tail = 16): string {
  if (hex.length <= head + tail) return hex;
  return `${hex.slice(0, head)}…${hex.slice(-tail)}`;
}

export function truncateMiddle(s: string, head = 16, tail = 16): string {
  return formatFingerprint(s, head, tail);
}
