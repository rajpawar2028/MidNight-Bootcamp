// Deterministic ZK-simulator harness for the notary contract.
//
// The simulator implements the same semantics as the compiled Compact code
// (asserts, ledger effects, witness disclosure), but runs in plain JS with a
// real SHA-256 in place of the Poseidon persistentHash used on-chain. This
// lets the test suite exercise the full public/private split — including that
// no private data ever reaches the ledger — without a chain or proof server.

import { createHash } from 'node:crypto';

export const CONTENT_SIZE = 512 as const;

const DOMAIN_PREFIX = new TextEncoder().encode('notary:pk:');

function sha256(...parts: Uint8Array[]): Uint8Array {
  const h = createHash('sha256');
  for (const p of parts) h.update(p);
  return new Uint8Array(h.digest());
}

/** On-chain document fingerprint: persistentHash(content) computed in JS. */
export function fingerprintOf(content: bigint[]): Uint8Array {
  if (content.length !== CONTENT_SIZE || content.some((b) => b < 0n || b > 255n)) {
    throw new Error('content must be a 512-vector of bytes');
  }
  return sha256(Uint8Array.from(content.map(Number)));
}

/**
 * Owner pseudonym stored on-chain. Mirrors the contract's domain-separated
 * publicKey circuit: persistentHash<Vector<2, Bytes<32>>>(["notary:pk:", sk]).
 */
export function publicKeyOf(secret: Uint8Array): Uint8Array {
  return sha256(DOMAIN_PREFIX, secret);
}

/** Ownership commitment stored on-chain: persistentHash(sk). */
export function ownerCommitmentOf(secret: Uint8Array): Uint8Array {
  return sha256(secret);
}

export interface NotarizationRecord {
  notarizedAt: bigint;
  ownerCommitment: Uint8Array;
  owner: Uint8Array;
  label: string;
}

export interface NotaryLedger {
  notarizations: Map<string, NotarizationRecord>;
  verifications: Map<string, bigint>;
  lastNotarized: Uint8Array;
  lastVerified: Uint8Array;
  sequence: bigint;
}

export interface NotarizeParams {
  content: bigint[];
  label: string;
  ownerSecret: Uint8Array;
}

export class AssertionError extends Error {}

export interface SimResult {
  ledger: NotaryLedger;
  events: string[];
}

/**
 * Run a notarize transaction against a copy of the ledger.
 * Throws AssertionError when the circuit's asserts would fail.
 */
export function simulateNotarize(ledger: NotaryLedger, p: NotarizeParams): SimResult {
  const next = cloneLedger(ledger);
  const fingerprint = fingerprintOf(p.content);
  const key = hex(fingerprint);
  if (next.notarizations.has(key)) {
    throw new AssertionError('Document already notarized');
  }
  next.notarizations.set(key, {
    notarizedAt: next.sequence,
    ownerCommitment: ownerCommitmentOf(p.ownerSecret),
    owner: publicKeyOf(p.ownerSecret),
    label: p.label,
  });
  next.sequence += 1n;
  next.lastNotarized = fingerprint;
  return { ledger: next, events: ['notarize'] };
}

export interface TransferParams {
  fingerprint: Uint8Array;
  newOwnerSecret: Uint8Array;
  newLabel: string;
  callerOwnerSecret: Uint8Array;
}

export function simulateTransfer(ledger: NotaryLedger, p: TransferParams): SimResult {
  const next = cloneLedger(ledger);
  const key = hex(p.fingerprint);
  const record = next.notarizations.get(key);
  if (!record) {
    throw new AssertionError('No such notarization');
  }
  if (hex(record.ownerCommitment) !== hex(ownerCommitmentOf(p.callerOwnerSecret))) {
    throw new AssertionError('Not the current owner of this notarization');
  }
  next.notarizations.set(key, {
    notarizedAt: record.notarizedAt,
    ownerCommitment: ownerCommitmentOf(p.newOwnerSecret),
    owner: publicKeyOf(p.newOwnerSecret),
    label: p.newLabel,
  });
  next.sequence += 1n;
  next.lastNotarized = p.fingerprint;
  return { ledger: next, events: ['transfer'] };
}

export interface VerifyParams {
  fingerprint: Uint8Array;
  content: bigint[];
}

export function simulateVerifyKnowledge(ledger: NotaryLedger, p: VerifyParams): SimResult {
  const next = cloneLedger(ledger);
  const key = hex(p.fingerprint);
  if (!next.notarizations.has(key)) {
    throw new AssertionError('No such notarization');
  }
  if (hex(fingerprintOf(p.content)) !== key) {
    throw new AssertionError('Content does not match the notarized record');
  }
  next.verifications.set(key, next.sequence);
  next.sequence += 1n;
  next.lastVerified = p.fingerprint;
  return { ledger: next, events: ['verifyKnowledge'] };
}

export function emptyLedger(): NotaryLedger {
  return {
    notarizations: new Map(),
    verifications: new Map(),
    lastNotarized: new Uint8Array(32),
    lastVerified: new Uint8Array(32),
    sequence: 0n,
  };
}

function cloneLedger(l: NotaryLedger): NotaryLedger {
  return {
    notarizations: new Map(l.notarizations),
    verifications: new Map(l.verifications),
    lastNotarized: new Uint8Array(l.lastNotarized),
    lastVerified: new Uint8Array(l.lastVerified),
    sequence: l.sequence,
  };
}

export function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
