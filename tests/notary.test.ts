// Behavior tests for the Decentralized Notary Service.
//
// Unlike a pure-JS mirror, this suite drives the ACTUAL compiled contract
// (`managed/notary/contract/index.js`, produced by `compact compile`) through
// its circuit entry points with an in-memory ledger context. The assertions
// therefore exercise the real circuit semantics: disclosure, assertions, and
// public-ledger effects. Private inputs (document bytes, owner secrets) are
// only ever supplied as circuit inputs / witness values and are asserted to
// never appear in any ledger value.

import { describe, expect, it } from 'vitest';

import {
  CompactTypeBytes,
  CompactTypeUnsignedInteger,
  CompactTypeVector,
  createCircuitContext,
  dummyContractAddress,
  emptyZswapLocalState,
  persistentHash,
  type CircuitContext,
  type CircuitResults,
} from '@midnight-ntwrk/compact-runtime';

import { Contract, ledger, type Ledger } from '../managed/notary/contract/index.js';

// ─── Contract-backed test harness ───────────────────────────────────────────

const CONTENT_SIZE = 512;

const BYTES_32 = new CompactTypeBytes(32);
const UINT_8 = new CompactTypeUnsignedInteger(255n, 1);
const CONTENT_DESC = new CompactTypeVector(CONTENT_SIZE, UINT_8);
const PUBLIC_KEY_DESC = new CompactTypeVector(2, BYTES_32);

const PK_DOMAIN = new Uint8Array(32);
PK_DOMAIN.set(new TextEncoder().encode('notary:pk:'));

/** On-chain fingerprint of a document: persistentHash(content) as in the circuit. */
export function fingerprintOf(content: bigint[]): Uint8Array {
  return persistentHash(CONTENT_DESC, content);
}

/** Owner pseudonym stored on-chain: persistentHash(["notary:pk:", sk]). */
export function publicKeyOf(secret: Uint8Array): Uint8Array {
  return persistentHash(PUBLIC_KEY_DESC, [PK_DOMAIN, secret]);
}

/** Ownership commitment stored on-chain: persistentHash(sk). */
export function ownerCommitmentOf(secret: Uint8Array): Uint8Array {
  return persistentHash(BYTES_32, secret);
}

/** The real compiled contract, wired with a fixed owner secret as its witness. */
function contractFor(ownerSecret: Uint8Array): Contract {
  return new Contract({ ownerSecret: () => [{}, ownerSecret] });
}

/** A fresh circuit context over the contract's initial (empty) ledger state. */
function initialContext(contract: Contract): CircuitContext<unknown> {
  const zswap = emptyZswapLocalState({ bytes: new Uint8Array(32) });
  const initial = contract.initialState({
    initialPrivateState: {},
    initialZswapLocalState: zswap,
  });
  return createCircuitContext(
    dummyContractAddress(),
    initial.currentZswapLocalState,
    initial.currentContractState.data,
    initial.currentPrivateState,
  );
}

/** Read the public ledger after a circuit call from the updated context. */
function viewLedger<T>(results: CircuitResults<T, []>): { ledger: Ledger; context: CircuitContext<T> } {
  return { ledger: ledger(results.context.currentQueryContext.state), context: results.context };
}

function doc(text: string): bigint[] {
  const bytes = new TextEncoder().encode(text);
  const out = new Array<bigint>(CONTENT_SIZE).fill(0n);
  for (let i = 0; i < bytes.length; i++) out[i] = BigInt(bytes[i]);
  return out;
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Every byte value exposed by the ledger, as one joined string. */
function ledgerExposure(ledger: Ledger): string {
  const parts: string[] = [];
  for (const [key, record] of ledger.notarizations) {
    parts.push(hex(key), hex(record.ownerCommitment), hex(record.owner), record.label, record.notarizedAt.toString());
  }
  for (const [key] of ledger.verifications) parts.push(hex(key));
  parts.push(hex(ledger.lastNotarized), hex(ledger.lastVerified), ledger.sequence.toString());
  return parts.join('|');
}

const ALICE_SECRET = new Uint8Array(32).fill(7);
const BOB_SECRET = new Uint8Array(32).fill(11);

// ─── notarize ───────────────────────────────────────────────────────────────

describe('notarize', () => {
  it('records the fingerprint, timestamp, owner key and label on the ledger', () => {
    const contract = contractFor(ALICE_SECRET);
    const content = doc('contract-draft-v2.pdf');
    const { ledger: view } = viewLedger(contract.circuits.notarize(initialContext(contract), content, 'Employment contract'));

    const fp = hex(fingerprintOf(content));
    expect(view.notarizations.size()).toBe(1n);
    expect(view.notarizations.member(fingerprintOf(content))).toBe(true);
    const record = view.notarizations.lookup(fingerprintOf(content));
    expect(record.notarizedAt).toBe(0n);
    expect(hex(record.owner)).toBe(hex(publicKeyOf(ALICE_SECRET)));
    expect(hex(record.ownerCommitment)).toBe(hex(ownerCommitmentOf(ALICE_SECRET)));
    expect(record.label).toBe('Employment contract');
    expect(view.sequence).toBe(1n);
    expect(hex(view.lastNotarized)).toBe(fp);
  });

  it('stores only a hash of the content — never the document bytes', () => {
    const contract = contractFor(ALICE_SECRET);
    const content = doc('TOP SECRET - salary.pdf');
    const { ledger: view } = viewLedger(contract.circuits.notarize(initialContext(contract), content, 'Salary'));

    expect(ledgerExposure(view)).not.toContain('TOP SECRET');
    expect(ledgerExposure(view)).not.toContain('salary');
    expect(hex(view.notarizations.lookup(fingerprintOf(content)).ownerCommitment)).toBe(hex(ownerCommitmentOf(ALICE_SECRET)));
    expect(view.notarizations.lookup(fingerprintOf(content)).ownerCommitment).not.toEqual(ALICE_SECRET);
  });

  it('never writes the owner secret to the ledger', () => {
    const contract = contractFor(ALICE_SECRET);
    const content = doc('ownership.pdf');
    const { ledger: view } = viewLedger(contract.circuits.notarize(initialContext(contract), content, 'Ownership'));

    expect(ledgerExposure(view)).not.toContain(hex(ALICE_SECRET));
    // The ledger holds only its hash: ownerCommitment = persistentHash(secret).
    expect(hex(view.notarizations.lookup(fingerprintOf(content)).ownerCommitment)).toBe(hex(ownerCommitmentOf(ALICE_SECRET)));
  });

  it('rejects a duplicate notarization of the same document', () => {
    const contract = contractFor(ALICE_SECRET);
    const content = doc('same-document');
    let context = initialContext(contract);
    context = viewLedger(contract.circuits.notarize(context, content, 'first')).context;

    expect(() => contract.circuits.notarize(context, content, 'second')).toThrow(/already notarized/);
  });

  it('allows a different document with the same label', () => {
    const contract = contractFor(ALICE_SECRET);
    let context = initialContext(contract);
    context = viewLedger(contract.circuits.notarize(context, doc('doc-one'), 'shared-label')).context;
    const { ledger: view } = viewLedger(contract.circuits.notarize(context, doc('doc-two'), 'shared-label'));

    expect(view.notarizations.size()).toBe(2n);
  });
});

// ─── verifyKnowledge (possession proof) ─────────────────────────────────────

describe('verifyKnowledge (possession proof)', () => {
  it('proves possession of the exact bytes behind a fingerprint', () => {
    const contract = contractFor(ALICE_SECRET);
    const content = doc('certificate.pdf');
    let context = initialContext(contract);
    const { ledger: notarized, context: afterNotarize } = viewLedger(
      contract.circuits.notarize(context, content, 'Certificate'),
    );
    context = afterNotarize;

    const fingerprint = notarized.lastNotarized;
    const fp = fingerprintOf(content);
    const { ledger: view } = viewLedger(
      contract.circuits.verifyKnowledge(context, fingerprint, content),
    );

    expect(view.verifications.size()).toBe(1n);
    expect(view.verifications.lookup(fp)).toBe(1n);
    expect(hex(view.lastVerified)).toBe(hex(fp));
  });

  it('rejects content that does not match the fingerprint', () => {
    const contract = contractFor(ALICE_SECRET);
    const original = doc('original.pdf');
    const tampered = doc('original.pdf (edited)');
    let context = initialContext(contract);
    context = viewLedger(contract.circuits.notarize(context, original, 'Original')).context;

    expect(() =>
      contract.circuits.verifyKnowledge(context, fingerprintOf(original), tampered),
    ).toThrow(/does not match/);
  });

  it('rejects verification of an unknown fingerprint', () => {
    const contract = contractFor(ALICE_SECRET);
    expect(() =>
      contract.circuits.verifyKnowledge(initialContext(contract), fingerprintOf(doc('ghost.pdf')), doc('ghost.pdf')),
    ).toThrow(/No such notarization/);
  });

  it('does not disclose the content while proving possession', () => {
    const contract = contractFor(ALICE_SECRET);
    const content = doc('secret-contents-42');
    let context = initialContext(contract);
    context = viewLedger(contract.circuits.notarize(context, content, 'Secret')).context;

    const fingerprint = fingerprintOf(content);
    const { ledger: view } = viewLedger(contract.circuits.verifyKnowledge(context, fingerprint, content));

    const trail: string[] = [];
    for (const [key] of view.verifications) trail.push(hex(key));
    const joined = trail.join('|');
    expect(joined).not.toContain('secret-contents-42');
    expect(joined).toBe(hex(fingerprintOf(content)));
  });
});

// ─── transfer ───────────────────────────────────────────────────────────────

describe('transfer', () => {
  it('re-assigns the owner commitment, owner key and label', () => {
    const alice = contractFor(ALICE_SECRET);
    const content = doc('handover.pdf');
    let context = initialContext(alice);
    context = viewLedger(alice.circuits.notarize(context, content, 'Alice doc')).context;

    // Alice (caller witness) hands the notarization to Bob's secret.
    const { ledger: view } = viewLedger(
      alice.circuits.transfer(context, fingerprintOf(content), BOB_SECRET, 'Bob doc'),
    );

    const record = view.notarizations.lookup(fingerprintOf(content));
    expect(hex(record.owner)).toBe(hex(publicKeyOf(BOB_SECRET)));
    expect(hex(record.ownerCommitment)).toBe(hex(ownerCommitmentOf(BOB_SECRET)));
    expect(record.label).toBe('Bob doc');
    expect(record.notarizedAt).toBe(0n); // original timestamp preserved
  });

  it('rejects a transfer by a non-owner', () => {
    const alice = contractFor(ALICE_SECRET);
    const content = doc('alice-only.pdf');
    let context = initialContext(alice);
    context = viewLedger(alice.circuits.notarize(context, content, 'Alice doc')).context;

    const mallory = contractFor(BOB_SECRET); // wrong caller secret
    expect(() =>
      mallory.circuits.transfer(context, fingerprintOf(content), BOB_SECRET, 'stolen'),
    ).toThrow(/Not the current owner/);
  });

  it('the new owner can then transfer again (full handover chain)', () => {
    const alice = contractFor(ALICE_SECRET);
    const content = doc('chain.pdf');
    let context = initialContext(alice);
    context = viewLedger(alice.circuits.notarize(context, content, 'alice')).context;

    const interimSecret = new Uint8Array(32).fill(42);
    context = viewLedger(alice.circuits.transfer(context, fingerprintOf(content), interimSecret, 'bob')).context;

    const bob = contractFor(interimSecret); // interim owner hands over to carol
    const { ledger: view } = viewLedger(
      bob.circuits.transfer(context, fingerprintOf(content), BOB_SECRET, 'carol'),
    );

    expect(hex(view.notarizations.lookup(fingerprintOf(content)).owner)).toBe(hex(publicKeyOf(BOB_SECRET)));
    expect(hex(view.notarizations.lookup(fingerprintOf(content)).ownerCommitment)).toBe(hex(ownerCommitmentOf(BOB_SECRET)));
  });

  it('does not reveal either owner secret during transfer', () => {
    const alice = contractFor(ALICE_SECRET);
    const content = doc('quiet-transfer.pdf');
    let context = initialContext(alice);
    context = viewLedger(alice.circuits.notarize(context, content, 'a')).context;
    const { ledger: view } = viewLedger(
      alice.circuits.transfer(context, fingerprintOf(content), BOB_SECRET, 'b'),
    );

    const exposed = ledgerExposure(view);
    expect(exposed).not.toContain(hex(ALICE_SECRET));
    expect(exposed).not.toContain(hex(BOB_SECRET));
  });
});

// ─── privacy guarantees (end to end) ────────────────────────────────────────

describe('privacy guarantees (end to end)', () => {
  it('the full audit trail leaks only hashes and labels, never content or secrets', () => {
    const contract = contractFor(ALICE_SECRET);
    const content = doc('the-meeting-notes-2026.pdf');
    let context = initialContext(contract);
    context = viewLedger(contract.circuits.notarize(context, content, 'Meeting notes')).context;
    const { ledger: view } = viewLedger(
      contract.circuits.verifyKnowledge(context, fingerprintOf(content), content),
    );

    const exposed = ledgerExposure(view);
    expect(exposed).not.toContain('meeting');
    expect(exposed).not.toContain(hex(ALICE_SECRET));
    expect(exposed).toContain(hex(fingerprintOf(content)));
  });

  it('keeps the witness private state separate from the public ledger', () => {
    const contract = contractFor(ALICE_SECRET);
    const content = doc('state-separation.pdf');
    const context = initialContext(contract);
    const results = contract.circuits.notarize(context, content, 'Separation');

    // The ownerSecret witness contributes a 32-byte value to the proof, never
    // to the public state: the ledger view has no field holding it.
    expect(results.context.currentPrivateState).toEqual({});
    const view = ledger(results.context.currentQueryContext.state);
    expect(view.notarizations.lookup(fingerprintOf(content)).ownerCommitment).not.toEqual(ALICE_SECRET);
  });

  it('identical content always produces the same fingerprint (determinism)', () => {
    const a = fingerprintOf(doc('stable.pdf'));
    const b = fingerprintOf(doc('stable.pdf'));
    expect(hex(a)).toBe(hex(b));
  });

  it('different documents produce different fingerprints', () => {
    expect(hex(fingerprintOf(doc('file-a')))).not.toBe(hex(fingerprintOf(doc('file-b'))));
  });

  it('the on-chain fingerprint matches the re-hash of the content in-circuit', () => {
    const contract = contractFor(ALICE_SECRET);
    const content = doc('fingerprint-integrity.pdf');
    const { ledger: view } = viewLedger(contract.circuits.notarize(initialContext(contract), content, 'Integrity'));

    expect(hex(view.lastNotarized)).toBe(hex(fingerprintOf(content)));
  });
});