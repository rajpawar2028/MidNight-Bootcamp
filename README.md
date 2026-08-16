# Decentralized Notary Service

A privacy-preserving document notary built on the **Midnight Network**. Hash, timestamp and
prove possession of documents — without ever revealing their content.

The service proves four things on-chain:

1. **A document existed at a point in time** — the notarize circuit stores `persistentHash(content)`
   (the document's *fingerprint*) plus a block-order sequence number on the public ledger.
2. **Who owns the notarization** — the circuit discloses a domain-separated *owner key* derived
   from an owner secret that never leaves your machine.
3. **Possession** — `verifyKnowledge` proves, in zero-knowledge, that you hold the exact bytes
   behind a fingerprint, without disclosing those bytes.
4. **Transfer** — ownership can be handed to a new owner secret, with the old owner proving
   knowledge of the current secret (never revealing it).

## Why this is private

| Data | Where it lives |
| --- | --- |
| Document bytes | Your machine only — fed into circuits, never written to the ledger |
| Owner secret | Your machine only — only its hashes (`ownerCommitment`, `owner` key) go on-chain |
| Fingerprint, owner key, label, timestamps | Public ledger — by design, the "notary register" |
| Possession proof | ZK proof — reveals only that the content matches the fingerprint |

An observer of the ledger sees only hashes. They cannot recover document content, and they
cannot spend or forge an ownership claim without the secret.

## Repository layout

```
contracts/notary.compact   Compact contract (ledger + 3 circuits + 1 witness)
managed/                   Generated JS/TS bindings (from `npm run compile`)
src/                       CLI + deploy + wallet + network tooling (Node/TS)
tests/                     ZK-simulator harness + behavior/privacy tests (vitest)
frontend/                  Vite + React web UI (browse the registry, look up records)
compose.yml                Local devnet: node, indexer, proof server
```

## Prerequisites

- Node.js ≥ 22
- Docker (for the local devnet and proof server)
- The Compact compiler (`~/.local/bin/compact` on WSL/Linux) for `npm run compile`

## Quickstart (local devnet)

```bash
npm install
npm run setup            # docker compose up + compile + deploy (undeployed devnet)
npm run cli notarize ./my-document.pdf --label "Employment contract"
npm run cli registry
npm run cli verify ./my-document.pdf <fingerprint-from-receipt>
npm run cli transfer <fingerprint> <new-owner-secret-hex> --label "Handed over"
npm run check-balance
```

### Web UI

```bash
npm run frontend:dev     # vite dev server
npm run frontend:build   # production build (frontend/dist)
```


Open the UI, paste the contract address from `.midnight-state.json` (or use the default local
devnet), and browse the registry live. Notarize / verify / transfer run through the CLI because
they need a wallet and a ZK proof server.

## Public networks

```bash
npm run setup -- --network preview    # or preprod; fund the wallet at the shown faucet
npm run cli notarize ./doc.pdf --label "x" --network preview
```

Your wallet seed is stored in `.midnight-state.json` (gitignored). The first time a public-network
wallet is created, the recovery phrase is printed once — back it up.

## Tests

```bash
npm test                   # vitest — 15 behavior + privacy tests
```

The tests run against a deterministic **ZK-simulator** (`tests/notary-simulator.ts`) that mirrors
the compiled contract's circuit semantics in plain JS (SHA-256 stands in for Poseidon
`persistentHash`). The suite asserts the contract's privacy contract end-to-end: content and
secrets never appear in any ledger value; fingerprints are deterministic; possession proofs
reveal nothing but the hash.

## How the contract works (`contracts/notary.compact`)

**Ledger (public):**

- `notarizations: Map<Bytes<32>, Notarization>` — keyed by document fingerprint. Each record
  holds the block-order `notarizedAt` (sequence), the `ownerCommitment` (hash of the owner
  secret), the disclosed `owner` key, and a disclosed `label`.
- `verifications: Map<Bytes<32>, Uint<64>>` — public audit trail of possession proofs.
- `lastNotarized` / `lastVerified` / `sequence` — convenience pointers and the monotonic clock
  (Compact exposes no wall-clock time to circuits).

**Circuits:**

- `notarize(content: Vector<512, Uint<8>>, label)` — computes the fingerprint in-circuit,
  asserts it is not already registered, and discloses only the fingerprint, owner key and label.
- `transfer(fingerprint, newOwnerSecret, newLabel)` — asserts the caller knows the current
  owner secret (`persistentHash(ownerSecret) == record.ownerCommitment`), then stores the new
  owner's commitment and key. The new owner secret is a private circuit input — it never lands
  on the ledger. (Trust note: transferring requires the new owner to hand you their secret.)
- `verifyKnowledge(fingerprint, content)` — re-hashes the content in-circuit and matches it
  against the on-chain fingerprint; records the verification in the public trail.

**Witness:** `ownerSecret()` — the 32-byte secret derived from your wallet seed.

## Privacy notes / limitations

- Fingerprints use the Compact runtime's `persistentHash` (Poseidon). The CLI receipts print the
  on-chain fingerprint from the ledger after confirmation — the app never recomputes it client-side.
- Content size is capped at 512 bytes per notarization (the circuit's vector bound). Larger
  documents can be notarized by pre-hashing, at the cost of losing in-circuit integrity.
- The web UI is read-only by design. Interactive operations require the CLI (wallet + proof server).

## Disclaimer

Educational/demo software for the Midnight bootcamp. Not audited; do not rely on it for legal
notarization or sensitive documents.
