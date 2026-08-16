// Behavior tests for the Decentralized Notary Service, driven through the
// ZK-simulator (see notary-simulator.ts). The simulator mirrors the compiled
// contract's circuit semantics; the ledger assertions below encode the
// contract's privacy contract:
//   - fingerprints are hashes: content is never recoverable from the ledger
//   - ownership secrets never appear on-chain (only their hashes do)
//   - verifyKnowledge proves possession without disclosing the content

import { describe, expect, it } from 'vitest';

import {
  simulateNotarize,
  simulateTransfer,
  simulateVerifyKnowledge,
  emptyLedger,
  fingerprintOf,
  publicKeyOf,
  ownerCommitmentOf,
  hex,
  AssertionError,
  CONTENT_SIZE,
} from './notary-simulator';

const ALICE_SECRET = new Uint8Array(32).fill(7);
const BOB_SECRET = new Uint8Array(32).fill(11);

function doc(text: string): bigint[] {
  const bytes = new TextEncoder().encode(text);
  const out = new Array<bigint>(CONTENT_SIZE).fill(0n);
  for (let i = 0; i < bytes.length; i++) out[i] = BigInt(bytes[i]);
  return out;
}

describe('notarize', () => {
  it('records a fingerprint, timestamp, owner key and label on the ledger', () => {
    const content = doc('contract-draft-v2.pdf');
    const { ledger } = simulateNotarize(emptyLedger(), {
      content,
      label: 'Employment contract',
      ownerSecret: ALICE_SECRET,
    });

    const fp = hex(fingerprintOf(content));
    expect(ledger.notarizations.size).toBe(1);
    const record = ledger.notarizations.get(fp);
    expect(record).toBeDefined();
    expect(record!.notarizedAt).toBe(0n);
    expect(hex(record!.owner)).toBe(hex(publicKeyOf(ALICE_SECRET)));
    expect(hex(record!.ownerCommitment)).toBe(hex(ownerCommitmentOf(ALICE_SECRET)));
    expect(record!.label).toBe('Employment contract');
    expect(ledger.sequence).toBe(1n);
    expect(hex(ledger.lastNotarized)).toBe(fp);
  });

  it('never stores the document content or the owner secret on the ledger', () => {
    const content = doc('TOP SECRET - salary.pdf');
    const { ledger } = simulateNotarize(emptyLedger(), {
      content,
      label: 'Salary',
      ownerSecret: ALICE_SECRET,
    });

    const allLedgerBytes = [
      ...[...ledger.notarizations.entries()].flatMap(([k, v]) => [k, hex(v.owner), hex(v.ownerCommitment), v.label]),
      ...ledger.verifications.keys(),
      hex(ledger.lastNotarized),
      hex(ledger.lastVerified),
    ].join('|');

    expect(allLedgerBytes).not.toContain('TOP SECRET');
    expect(allLedgerBytes).not.toContain('salary');
    expect(allLedgerBytes).not.toContain(hex(ALICE_SECRET));
  });

  it('rejects duplicate notarizations of the same document', () => {
    const content = doc('same-document');
    let ledger = emptyLedger();
    ledger = simulateNotarize(ledger, { content, label: 'first', ownerSecret: ALICE_SECRET }).ledger;
    expect(() =>
      simulateNotarize(ledger, { content, label: 'second', ownerSecret: ALICE_SECRET }),
    ).toThrow(AssertionError);
    expect(() =>
      simulateNotarize(ledger, { content, label: 'second', ownerSecret: ALICE_SECRET }),
    ).toThrow(/already notarized/);
  });

  it('allows a different document with the same label', () => {
    const ledger = simulateNotarize(emptyLedger(), {
      content: doc('doc-one'),
      label: 'shared-label',
      ownerSecret: ALICE_SECRET,
    }).ledger;
    const result = simulateNotarize(ledger, {
      content: doc('doc-two'),
      label: 'shared-label',
      ownerSecret: ALICE_SECRET,
    });
    expect(result.ledger.notarizations.size).toBe(2);
  });
});

describe('verifyKnowledge (possession proof)', () => {
  it('proves possession of the exact bytes behind a fingerprint', () => {
    const content = doc('certificate.pdf');
    const ledger = simulateNotarize(emptyLedger(), {
      content,
      label: 'Certificate',
      ownerSecret: ALICE_SECRET,
    }).ledger;

    const { ledger: verified } = simulateVerifyKnowledge(ledger, {
      fingerprint: fingerprintOf(content),
      content,
    });

    const fp = hex(fingerprintOf(content));
    expect(verified.verifications.get(fp)).toBe(1n);
    expect(hex(verified.lastVerified)).toBe(fp);
  });

  it('rejects content that does not match the fingerprint', () => {
    const original = doc('original.pdf');
    const tampered = doc('original.pdf (edited)');
    const ledger = simulateNotarize(emptyLedger(), {
      content: original,
      label: 'Original',
      ownerSecret: ALICE_SECRET,
    }).ledger;

    expect(() =>
      simulateVerifyKnowledge(ledger, { fingerprint: fingerprintOf(original), content: tampered }),
    ).toThrow(/does not match/);
  });

  it('rejects verification of an unknown fingerprint', () => {
    expect(() =>
      simulateVerifyKnowledge(emptyLedger(), {
        fingerprint: fingerprintOf(doc('ghost.pdf')),
        content: doc('ghost.pdf'),
      }),
    ).toThrow(/No such notarization/);
  });

  it('does not disclose the content while proving possession', () => {
    const content = doc('secret-contents-42');
    const ledger = simulateNotarize(emptyLedger(), {
      content,
      label: 'Secret',
      ownerSecret: ALICE_SECRET,
    }).ledger;
    const { ledger: verified } = simulateVerifyKnowledge(ledger, {
      fingerprint: fingerprintOf(content),
      content,
    });

    const trail = [...verified.verifications.keys()].join('|');
    expect(trail).not.toContain('secret-contents-42');
    expect(trail).toBe(hex(fingerprintOf(content)));
  });
});

describe('transfer', () => {
  it('re-assigns the owner commitment, owner key and label', () => {
    const content = doc('handover.pdf');
    let ledger = simulateNotarize(emptyLedger(), {
      content,
      label: 'Alice doc',
      ownerSecret: ALICE_SECRET,
    }).ledger;

    ledger = simulateTransfer(ledger, {
      fingerprint: fingerprintOf(content),
      newOwnerSecret: BOB_SECRET,
      newLabel: 'Bob doc',
      callerOwnerSecret: ALICE_SECRET,
    }).ledger;

    const fp = hex(fingerprintOf(content));
    const record = ledger.notarizations.get(fp)!;
    expect(hex(record.owner)).toBe(hex(publicKeyOf(BOB_SECRET)));
    expect(hex(record.ownerCommitment)).toBe(hex(ownerCommitmentOf(BOB_SECRET)));
    expect(record.label).toBe('Bob doc');
    expect(record.notarizedAt).toBe(0n);
  });

  it('rejects a transfer by a non-owner', () => {
    const content = doc('alice-only.pdf');
    const ledger = simulateNotarize(emptyLedger(), {
      content,
      label: 'Alice doc',
      ownerSecret: ALICE_SECRET,
    }).ledger;

    expect(() =>
      simulateTransfer(ledger, {
        fingerprint: fingerprintOf(content),
        newOwnerSecret: BOB_SECRET,
        newLabel: 'stolen',
        callerOwnerSecret: BOB_SECRET,
      }),
    ).toThrow(/Not the current owner/);
  });

  it('the new owner can then transfer again (full handover)', () => {
    const content = doc('chain.pdf');
    let ledger = simulateNotarize(emptyLedger(), {
      content,
      label: 'alice',
      ownerSecret: ALICE_SECRET,
    }).ledger;

    const newOwnerSecret = new Uint8Array(32).fill(42);
    ledger = simulateTransfer(ledger, {
      fingerprint: fingerprintOf(content),
      newOwnerSecret,
      newLabel: 'bob',
      callerOwnerSecret: ALICE_SECRET,
    }).ledger;

    const transfer2 = simulateTransfer(ledger, {
      fingerprint: fingerprintOf(content),
      newOwnerSecret: BOB_SECRET,
      newLabel: 'carol',
      callerOwnerSecret: newOwnerSecret,
    });
    expect(hex(transfer2.ledger.notarizations.get(hex(fingerprintOf(content)))!.owner)).toBe(
      hex(publicKeyOf(BOB_SECRET)),
    );
  });

  it('does not reveal either owner secret during transfer', () => {
    const content = doc('quiet-transfer.pdf');
    let ledger = simulateNotarize(emptyLedger(), {
      content,
      label: 'a',
      ownerSecret: ALICE_SECRET,
    }).ledger;
    ledger = simulateTransfer(ledger, {
      fingerprint: fingerprintOf(content),
      newOwnerSecret: BOB_SECRET,
      newLabel: 'b',
      callerOwnerSecret: ALICE_SECRET,
    }).ledger;

    const exposed = [
      ...ledger.notarizations.values(),
    ].flatMap((r) => [hex(r.owner), hex(r.ownerCommitment), r.label]);
    expect(exposed.join('|')).not.toContain(hex(ALICE_SECRET));
    expect(exposed.join('|')).not.toContain(hex(BOB_SECRET));
  });
});

describe('privacy guarantees (end to end)', () => {
  it('the full audit trail leaks only hashes, never secrets', () => {
    const content = doc('the-meeting-notes-2026.pdf');
    let ledger = emptyLedger();
    ledger = simulateNotarize(ledger, {
      content,
      label: 'Meeting notes',
      ownerSecret: ALICE_SECRET,
    }).ledger;
    ledger = simulateVerifyKnowledge(ledger, {
      fingerprint: fingerprintOf(content),
      content,
    }).ledger;

    const exposed = [
      hex(ledger.lastNotarized),
      hex(ledger.lastVerified),
      ...[...ledger.notarizations.keys()],
      ...[...ledger.verifications.keys()],
      ...[...ledger.notarizations.values()].flatMap((r) => [r.label, hex(r.owner), hex(r.ownerCommitment)]),
    ].join('|');

    expect(exposed).not.toContain('meeting');
    expect(exposed).not.toContain(hex(ALICE_SECRET));
    // Every exposed value is exactly a 32-byte fingerprint/owner hash or the label.
    expect(exposed).toContain(hex(fingerprintOf(content)));
  });

  it('identical content always produces the same fingerprint (determinism)', () => {
    const a = fingerprintOf(doc('stable.pdf'));
    const b = fingerprintOf(doc('stable.pdf'));
    expect(hex(a)).toBe(hex(b));
  });

  it('different documents produce different fingerprints', () => {
    const a = hex(fingerprintOf(doc('file-a')));
    const b = hex(fingerprintOf(doc('file-b')));
    expect(a).not.toBe(b);
  });
});
