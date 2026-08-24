# Decentralized Notary Service

Decentralized Notary Service — hash and timestamp important documents on the **Midnight Network** to prove they existed in a specific state at a specific time, and prove possession with zero-knowledge verification without disclosing document contents.

---

## Project Vision

Decentralized Notary Service enables privacy-first integrity and existence proofs for digital assets, agreements, intellectual property, and records without leaking sensitive business or personal data. Traditional notarization requires exposing the full unencrypted document to third parties or writing sensitive metadata to public blockchains. Built on the Midnight Network, our service uses zero-knowledge Compact circuits so that document content and owner secrets never leave your local device, while registering deterministic fingerprints, sequence timestamps, and verifiable possession proofs on the public ledger.

---

## Smart Contract Deployment

- **Network:** Preview (`preview` — Midnight Public Preview Network)
- **Deployed contract ID:** `[PENDING — run: npm run deploy -- --network preview]`
- **Contract Address (Local Devnet):** Configured via `.midnight-state.json` upon running `npm run setup`
- **Wallet Address (Preview, needs funding):** `mn_addr_preview156cwrvt7r7847tlxynfvejaxtzsdc4uea96d42ye3en3dnkmmtcq8slur9`
- **Faucet URL:** `https://faucet.preview.midnight.network`
- **Indexer Endpoint:** `https://indexer.preview.midnight.network`
- **Proof Server Endpoint:** `https://proof-server.preview.midnight.network` (or local proof server on `:6300`)

### Contract Address & Deployment Instructions

The contract is configured and ready for the Midnight Preview Network. In this environment, the Preview wallet is initialized with seed generation in `.midnight-state.json` and holds an initial balance of `0 tNIGHT`. The deployment runner (`npm run deploy -- --network preview`) validates wallet funds before submitting transactions to avoid guessing or fabricating an address.

To complete deployment on the live Midnight Preview Network:

```bash
# 1. Fund the wallet address shown above at the official Preview faucet:
#    https://faucet.preview.midnight.network

# 2. Run the deployment script (polls for incoming faucet tNIGHT and deploys):
npm run deploy -- --network preview
```

Upon confirmation, the deployer prints the on-chain contract address (e.g. `00f1...`), saves it to `.midnight-state.json`, and it is mirrored to `frontend/.env.local` as `VITE_CONTRACT_ADDRESS`.

---

## Compiled Artifacts — `managed/` Directory

The repository includes the full set of compiled Compact artifacts generated from `contracts/notary.compact` via `npm run compile` (`compact compile contracts/notary.compact managed/notary`). All circuit definitions, proving keys, verification keys, and JavaScript runtime bindings are tracked and committed so the project is immediately testable and runnable:

```
managed/
└── notary/
    ├── compiler/
    │   └── contract-info.json               # Compact compiler metadata & version
    ├── contract/
    │   ├── index.js                         # Compiled Contract class & runtime bindings
    │   ├── index.d.ts                       # TypeScript type definitions for contract
    │   └── index.js.map                     # Source map
    ├── keys/
    │   ├── notarize.prover                  # ZK prover key for notarize circuit
    │   ├── notarize.verifier                # ZK verifier key for notarize circuit
    │   ├── transfer.prover                  # ZK prover key for transfer circuit
    │   ├── transfer.verifier                # ZK verifier key for transfer circuit
    │   ├── verifyKnowledge.prover           # ZK prover key for verifyKnowledge circuit
    │   └── verifyKnowledge.verifier         # ZK verifier key for verifyKnowledge circuit
    └── zkir/
        ├── notarize.zkir / notarize.bzkir   # ZK-IR circuit representation for notarize
        ├── transfer.zkir / transfer.bzkir   # ZK-IR circuit representation for transfer
        └── verifyKnowledge.zkir / .bzkir    # ZK-IR circuit representation for verifyKnowledge
```

To recompile the contract at any time:
```bash
npm run compile
```

---

## Key Features

1. **Existence & Monotonic Timestamping**: The `notarize` circuit computes `persistentHash(content)` (Poseidon) in-circuit and records the 32-byte document fingerprint with an incrementing sequence number on the public ledger.
2. **Zero-Knowledge Possession Proofs**: The `verifyKnowledge` circuit proves you hold the exact preimage bytes behind an on-chain fingerprint without disclosing the document content.
3. **Privacy-Preserving Ownership & Transfer**: The owner key is derived from a private witness (`ownerSecret`) stored locally. Ownership can be transferred to a new secret with zero-knowledge proof of current authorization.
4. **Public Registry & Audit Trail**: Anyone can query the public ledger to verify whether a fingerprint was notarized, who the public key owner is, and the historical verification count.
5. **Dual Interface (CLI + Web UI)**: A full-featured Node.js TypeScript CLI for wallet-based proving operations and a Vite + React web UI for browsing and inspecting registry records.

---

## Privacy Architecture

| Data | Storage / Handling | Privacy Level |
| --- | --- | --- |
| **Document Content (Bytes)** | Kept on user machine; passed as private circuit input | **Confidential** — Never stored on-chain |
| **Owner Secret** | Derived locally from wallet seed; used as private witness | **Confidential** — Never exposed |
| **Document Fingerprint** | Stored on public ledger via `persistentHash` | **Public** — Document identifier |
| **Owner Public Key** | Domain-separated hash disclosed during notarization | **Public** — Proves ownership identity |
| **Document Label** | Optional human-readable description | **Public** — On-chain registry metadata |
| **Possession Proof** | Evaluated via ZK verification | **Zero-Knowledge** — Leaks no preimage |

---

## Tech Stack

- **Smart Contract Language:** Compact (Midnight Network smart contract DSL)
- **Blockchain Framework:** Midnight Network (ZK data protection blockchain)
- **SDKs:** `@midnight-ntwrk/midnight-js-contracts` (4.1.1), `@midnight-ntwrk/compact-runtime` (0.16.0), `@midnight-ntwrk/wallet-sdk` (1.2.0)
- **Cryptographic Proving:** Midnight HTTP Proof Server / Node ZK Config Provider
- **Runtime / CLI:** Node.js (v22+), TypeScript, TSX, RxJS, WebSockets
- **Frontend:** React 18, Vite, TypeScript, CSS
- **Testing:** Vitest (18 automated tests driving the compiled Compact contract)

---

## Local Development

### Prerequisites

- Node.js ≥ 22
- Docker Desktop (for local devnet and proof server)
- Compact Compiler (`~/.local/bin/compact` on WSL/Linux) — *optional for running tests, as compiled `managed/` artifacts are committed*

### Quickstart (Local Devnet)

```bash
# 1. Install dependencies
npm install

# 2. Start local devnet (Docker compose + compile + deploy)
npm run setup

# 3. Notarize a document
npm run cli notarize ./test.txt --label "Contract Agreement v1"

# 4. View the public notary registry
npm run cli registry

# 5. Prove possession of the document without revealing its contents
npm run cli verify ./test.txt <fingerprint-hex>

# 6. Transfer ownership of a notarization to a new secret
npm run cli transfer <fingerprint-hex> <new-owner-secret-64-hex> --label "Transferred to partner"

# 7. Check wallet balance
npm run cli balance
```

### Web UI

```bash
# Run local frontend development server
npm run frontend:dev

# Build production bundle (frontend/dist)
npm run frontend:build
```

---

## How the Contract Works (`contracts/notary.compact`)

### Public Ledger State
- `notarizations: Map<Bytes<32>, Notarization>`: Keyed by document fingerprint (32 bytes). Stores `notarizedAt` (sequence number), `ownerCommitment` (hash of secret), `owner` (domain-separated public key), and `label`.
- `verifications: Map<Bytes<32>, Uint<64>>`: Public log tracking the sequence number of the latest zero-knowledge possession proof.
- `sequence: Uint<64>`: Monotonic counter incremented on every notarization and verification.
- `lastNotarized: Bytes<32>` / `lastVerified: Bytes<32>`: Pointer to the most recently notarized/verified fingerprint.

### Circuits
1. `notarize(content: Vector<512, Uint<8>>, label: Opaque<"string">)`:
   Computes fingerprint = `persistentHash(content)`. Asserts fingerprint is unassigned. Queries `ownerSecret()` witness, discloses fingerprint, owner public key, and label.
2. `transfer(fingerprint: Bytes<32>, newOwnerSecret: Bytes<32>, newLabel: Opaque<"string">)`:
   Asserts caller knows the active secret (`persistentHash(ownerSecret) == record.ownerCommitment`). Transitions ownership to `newOwnerSecret` without exposing old or new secret.
3. `verifyKnowledge(fingerprint: Bytes<32>, content: Vector<512, Uint<8>>)`:
   Asserts `persistentHash(content) == fingerprint`. Updates the public audit trail.

### Witness
- `witness ownerSecret(): Bytes<32>`:
  Private 32-byte secret derived deterministically from the user's wallet seed.

---

## Tests

The project includes an extensive test suite verifying contract logic, state transitions, determinism, and privacy guarantees against the compiled contract:

```bash
npm test
```

### Test Coverage (18 Passing Tests)
- **`notarize` circuit**: Initial notarization, sequence numbering, collision rejection, and public state separation.
- **`verifyKnowledge` circuit**: Valid possession proof verification, mismatch rejection, unnotarized rejection, and audit trail updates.
- **`transfer` circuit**: Ownership transfer, unauthorized transfer rejection, handover chains, and secret privacy.
- **Privacy Guarantees (End-to-End)**: Verifies that neither document content nor owner secrets ever leak into the ledger or public query contexts.

---

## Future Scope

- **Arbitrary Size Hashing**: Integrate Merkle tree root proofs to support multi-megabyte and multi-gigabyte files inside bounded ZK circuits.
- **Multi-Party Notarization**: Support threshold signatures ($M$-of-$N$) for corporate multi-signatory notarization.
- **Selective Attribute Disclosure**: Allow proving selective document metadata (e.g. date of creation, page count, signature validities) without full document disclosure.
- **Midnight Mainnet Launch**: Production deployment with hardware wallet integration and decentralized identity (DID) bindings.

---

## Disclaimer

This software was developed for educational and demonstration purposes as part of the Midnight Bootcamp. It has not been audited for production cryptographic security.

