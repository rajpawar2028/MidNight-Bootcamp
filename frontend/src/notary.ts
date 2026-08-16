// Client-side bridge to the notary contract's PUBLIC state.
//
// Everything in this module is read-only and privacy-safe: it queries the
// Midnight indexer for the contract's ledger state and deserializes it with
// the Compact runtime. Only hashes (fingerprints, owner keys) are ever
// fetched — no document content can flow through this page.
//
// Interactive operations (notarize / verify / transfer) need a wallet and
// a ZK proof server; see the "How to interact" tab for the CLI commands.

import { ContractState } from '@midnight-ntwrk/onchain-runtime-v3';
// Runtime: the Compact-compiled contract module (aliased in vite.config.ts).
// Types: the adjacent generated index.d.ts, mapped via tsconfig paths.
import { ledger, type Ledger, type Notarization } from '@contract';

export type { Ledger, Notarization };

export const DEFAULT_INDEXER_URL =
  import.meta.env.VITE_INDEXER_URL ?? 'http://127.0.0.1:8088/api/v4/graphql';

export const DEFAULT_CONTRACT_ADDRESS =
  (import.meta.env.VITE_CONTRACT_ADDRESS as string | undefined) ?? '';

const STATE_QUERY = `
  query CONTRACT_STATE_QUERY($address: HexEncoded!) {
    contractAction(address: $address) {
      state
    }
  }
`;

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().replace(/^0x/i, '');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export interface FetchedState {
  ledger: Ledger;
  /** Raw hex returned by the indexer (for debugging). */
  rawStateHex: string;
}

/** Fetch and decode the contract's current public state from the indexer. */
export async function fetchContractState(
  indexerUrl: string,
  contractAddress: string,
): Promise<FetchedState> {
  const res = await fetch(indexerUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: STATE_QUERY,
      variables: { address: contractAddress },
    }),
  });
  if (!res.ok) {
    throw new Error(`Indexer responded with HTTP ${res.status}`);
  }
  const json = (await res.json()) as {
    data?: { contractAction?: { state?: string | null } | null } | null;
    errors?: Array<{ message: string }>;
  };
  if (json.errors?.length) {
    throw new Error(json.errors[0].message);
  }
  const stateHex = json.data?.contractAction?.state;
  if (!stateHex) {
    throw new Error(
      'No contract state found at this address. Deploy first (npm run setup), then check the address.',
    );
  }
  const contractState = ContractState.deserialize(hexToBytes(stateHex));
  return { ledger: ledger(contractState.data), rawStateHex: stateHex };
}

export interface RegistryEntry {
  fingerprint: string;
  notarizedAt: string;
  owner: string;
  label: string;
}

export interface VerificationEntry {
  fingerprint: string;
  verifiedAt: string;
}

export function toRegistryEntries(l: Ledger): RegistryEntry[] {
  const entries: RegistryEntry[] = [];
  for (const [key, record] of l.notarizations) {
    entries.push({
      fingerprint: bytesToHex(key),
      notarizedAt: String(record.notarizedAt),
      owner: bytesToHex(record.owner),
      label: record.label,
    });
  }
  entries.sort((a, b) => Number(BigInt(a.notarizedAt) - BigInt(b.notarizedAt)));
  return entries;
}

export function toVerificationEntries(l: Ledger): VerificationEntry[] {
  const entries: VerificationEntry[] = [];
  for (const [key, at] of l.verifications) {
    entries.push({ fingerprint: bytesToHex(key), verifiedAt: String(at) });
  }
  entries.sort((a, b) => Number(BigInt(a.verifiedAt) - BigInt(b.verifiedAt)));
  return entries;
}

export function isFingerprint(s: string): boolean {
  return /^[0-9a-fA-F]{64}$/.test(s.trim());
}

export function shortHex(hex: string, head = 16, tail = 16): string {
  if (hex.length <= head + tail) return hex;
  return `${hex.slice(0, head)}…${hex.slice(-tail)}`;
}

export function lookupRecord(l: Ledger, fingerprintHex: string): Notarization | undefined {
  const key = fingerprintHex.trim().toLowerCase();
  for (const [fp, record] of l.notarizations) {
    if (bytesToHex(fp).toLowerCase() === key) return record;
  }
  return undefined;
}
