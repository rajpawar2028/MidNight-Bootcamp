/**
 * Decentralized Notary Service — command-line client.
 *
 * Usage (after `npm run setup`):
 *   npm run cli notarize <file> [--label <text>]     Notarize a document
 *   npm run cli verify <file> <fingerprint>          Prove possession of a document
 *   npm run cli transfer <fingerprint> <new-owner-secret-hex> [--label <text>]
 *                                                    Transfer ownership to a new owner
 *   npm run cli registry                             List all on-chain notarizations + verifications
 *   npm run cli balance                              Show wallet balances
 *
 * All commands forward --network <name> if given.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocket } from 'ws';

import { resolveNetwork, getOrCreateWallet, getDeployment } from './network';
import { createWallet, unshieldedToken, type WalletContext } from './wallet';
import { bytesToContent, bytesToHex, hexToBytes, isFingerprint, formatFingerprint } from './common';

import { findDeployedContract } from '@midnight-ntwrk/midnight-js-contracts';
import { httpClientProofProvider } from '@midnight-ntwrk/midnight-js-http-client-proof-provider';
import { indexerPublicDataProvider } from '@midnight-ntwrk/midnight-js-indexer-public-data-provider';
import { levelPrivateStateProvider } from '@midnight-ntwrk/midnight-js-level-private-state-provider';
import { NodeZkConfigProvider } from '@midnight-ntwrk/midnight-js-node-zk-config-provider';
import { CompiledContract } from '@midnight-ntwrk/midnight-js-protocol/compact-js';

// @ts-expect-error Required for wallet sync
globalThis.WebSocket = WebSocket;

const PRIVATE_STATE_ID = 'notaryPrivateState';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const zkConfigPath = path.resolve(__dirname, '..', 'managed', 'notary');

async function loadContractModule() {
  const contractPath = path.join(zkConfigPath, 'contract', 'index.js');
  if (!fs.existsSync(contractPath)) {
    console.error('\n❌ Contract not compiled! Run: npm run compile\n');
    process.exit(1);
  }
  return import(pathToFileURL(contractPath).href);
}

/** Owner secret for this wallet: a stable 32-byte value derived from the seed. */
function ownerSecretFor(seed: string): Uint8Array {
  return new Uint8Array(createHash('sha256').update(seed, 'utf-8').digest());
}

/**
 * Owner public key derived from a secret. Mirrors the contract's
 * domain-separated publicKey circuit: persistentHash(["notary:pk:", sk]).
 * Used for display only — the on-chain value is computed inside the ZK proof.
 */
function publicKeyFromSecret(secret: Uint8Array): Uint8Array {
  const prefix = new TextEncoder().encode('notary:pk:');
  return new Uint8Array(createHash('sha256').update(prefix).update(secret).digest());
}

function labelFromArgv(argv: string[]): string {
  const idx = argv.indexOf('--label');
  if (idx === -1) return '';
  const value = argv[idx + 1];
  if (value === undefined) {
    console.error('--label requires a value');
    process.exit(1);
  }
  return value;
}

function networkFromArgv(argv: string[]): string[] {
  const idx = argv.indexOf('--network');
  if (idx === -1) return [];
  const value = argv[idx + 1];
  if (value === undefined) {
    console.error('--network requires a value');
    process.exit(1);
  }
  // Two dummy leading entries: parseNetworkFlag scans argv from index 2
  // (skipping the node binary + script), so the flag must sit at index >= 2.
  return ['node', 'cli', '--network', value];
}

function parseCommandArgs(argv: string[]): { cmd: string; args: string[]; opts: string[] } {
  const rest = argv.slice(2);
  const cmd = rest[0] ?? '';
  const args: string[] = [];
  const opts: string[] = [];
  for (let i = 1; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--network') {
      opts.push(a, rest[i + 1]);
      i++;
    } else if (a === '--label') {
      opts.push(a, rest[i + 1]);
      i++;
    } else {
      args.push(a);
    }
  }
  return { cmd, args, opts };
}

function usage(): void {
  console.log(`
Decentralized Notary Service — command-line client

Usage:
  npm run cli notarize <file> [--label <text>]
      Hash a document, timestamp it on-chain, and issue a notary receipt.
      Only the fingerprint (hash) is stored publicly — the content stays private.

  npm run cli verify <file> <fingerprint>
      Prove you hold the exact bytes behind an on-chain fingerprint.
      The file never leaves your machine; a ZK possession proof is submitted.

  npm run cli transfer <fingerprint> <new-owner-secret-hex> [--label <text>]
      Hand an existing notarization to a new owner. You must know the new
      owner's secret (32 bytes / 64 hex chars) to transfer to them; the
      secret is a circuit input and never lands on the ledger.

  npm run cli registry
      List every notarization and possession-proof verification on-chain.

  npm run cli balance
      Show the wallet's tNIGHT and DUST balances.

Options:
  --network undeployed|preview|preprod   Target network (default: active network)
  --label <text>                          Human-readable document label (stored publicly)
`);
}

async function main(): Promise<void> {
  const { cmd, args, opts } = parseCommandArgs(process.argv);
  const networkArgv = networkFromArgv(['node', 'cli', ...opts]);

  if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
    usage();
    if (!cmd) process.exit(1);
    return;
  }

  const { network, config: networkConfig } = resolveNetwork({ argv: networkArgv });
  const WALLET = getOrCreateWallet(network);
  const seed = WALLET.seed;

  console.log(`\nDecentralized Notary Service — ${network}\n`);

  const walletCtx = await createWallet({ network, networkConfig, seed });
  console.log('  Syncing wallet with network...');
  await walletCtx.wallet.waitForSyncedState();
  console.log('  ✓ Synced.\n');

  if (cmd === 'balance') {
    const state = await walletCtx.wallet.waitForSyncedState();
    const unshieldedBalance = state.unshielded.balances[unshieldedToken().raw] ?? 0n;
    const dustBalance = state.dust.balance(new Date());
    console.log(`  Address: ${walletCtx.unshieldedKeystore.getBech32Address()}`);
    console.log(`  tNIGHT:  ${unshieldedBalance.toLocaleString()}`);
    console.log(`  DUST:    ${dustBalance.toLocaleString()}\n`);
    await walletCtx.wallet.stop();
    return;
  }

  const { deployed, providers, contractModule, deployment } = await setupContract(walletCtx, networkConfig, seed);
  const readLedger = async () => {
    const state = await providers.publicDataProvider.queryContractState(deployment.address);
    if (!state) throw new Error('No on-chain contract state (is the contract deployed?)');
    return contractModule.ledger(state.data);
  };

  switch (cmd) {
    case 'notarize': {
      const file = args[0];
      if (!file) {
        console.error('Usage: npm run cli notarize <file> [--label <text>]');
        process.exit(1);
      }
      const label = labelFromArgv(['node', 'cli', ...opts]);
      const fileBytes = fs.readFileSync(file);
      const content = bytesToContent(fileBytes);
      console.log('  Submitting notarization transaction (may take 30-60 seconds)...');
      const tx = await deployed.callTx.notarize(content, label);
      const freshLedger = await readLedger();
      const fingerprint = bytesToHex(freshLedger.lastNotarized);
      console.log('─── Notary receipt ───────────────────────────────────────');
      console.log(`  File:         ${file} (${fileBytes.length} bytes)`);
      console.log(`  Fingerprint:  ${fingerprint}`);
      console.log(`  Label:        ${label || '(none)'}`);
      console.log(`  Notarized at: sequence #${BigInt(freshLedger.sequence) - 1n}`);
      console.log(`  Tx id:        ${tx.public.txId}`);
      console.log(`  Block:        #${tx.public.blockHeight ?? '?'}`);
      console.log('──────────────────────────────────────────────────────────');
      console.log('  Keep the fingerprint — it is your document\'s on-chain identity.');
      break;
    }
    case 'verify': {
      const [file, fingerprintArg] = args;
      if (!file || !fingerprintArg) {
        console.error('Usage: npm run cli verify <file> <fingerprint>');
        process.exit(1);
      }
      const fingerprint = fingerprintArg.trim();
      if (!isFingerprint(fingerprint)) {
        console.error(`Invalid fingerprint: "${fingerprint}" (expected 64 hex chars)`);
        process.exit(1);
      }
      const fileBytes = fs.readFileSync(file);
      const content = bytesToContent(fileBytes);
      console.log('  Submitting possession-proof transaction (may take 30-60 seconds)...');
      await deployed.callTx.verifyKnowledge(hexToBytes(fingerprint), content);
      console.log('  ✓ Possession proof submitted and verified on-chain.');
      console.log(`  The document "${file}" matches fingerprint ${formatFingerprint(fingerprint)}.`);
      console.log('  The document content itself was never revealed.');
      break;
    }
    case 'transfer': {
      const [fingerprintArg, newOwnerSecretArg] = args;
      if (!fingerprintArg || !newOwnerSecretArg) {
        console.error('Usage: npm run cli transfer <fingerprint> <new-owner-secret-hex> [--label <text>]');
        process.exit(1);
      }
      const fingerprint = fingerprintArg.trim();
      if (!isFingerprint(fingerprint)) {
        console.error(`Invalid fingerprint: "${fingerprint}" (expected 64 hex chars)`);
        process.exit(1);
      }
      const newOwnerSecret = newOwnerSecretArg.trim();
      if (!isFingerprint(newOwnerSecret)) {
        console.error(`Invalid new-owner secret: "${newOwnerSecret}" (expected 64 hex chars)`);
        process.exit(1);
      }
      const newLabel = labelFromArgv(['node', 'cli', ...opts]);
      console.log('  Submitting transfer transaction (may take 30-60 seconds)...');
      await deployed.callTx.transfer(hexToBytes(fingerprint), hexToBytes(newOwnerSecret), newLabel);
      console.log('  ✓ Ownership transferred.');
      console.log(`  Fingerprint:  ${formatFingerprint(fingerprint)}`);
      console.log(`  New owner:    ${formatFingerprint(bytesToHex(publicKeyFromSecret(hexToBytes(newOwnerSecret))))} (derived key)`);
      console.log(`  New label:    ${newLabel || '(none)'}`);
      break;
    }
    case 'registry': {
      const ledger = await readLedger();
      const rows: string[] = [];
      for (const [key, record] of ledger.notarizations) {
        rows.push(
          `  • ${bytesToHex(key)}\n` +
            `      notarized at sequence #${record.notarizedAt}  ` +
            `owner ${bytesToHex(record.owner).slice(0, 16)}…  ` +
            `label: ${record.label || '(none)'}`,
        );
      }
      if (rows.length === 0) {
        console.log('  No notarizations on this contract yet.');
      } else {
        console.log(`─── Notary registry (${rows.length} notarization${rows.length === 1 ? '' : 's'}) ────`);
        console.log(rows.join('\n'));
      }
      const verifications = [...ledger.verifications];
      if (verifications.length > 0) {
        console.log(`\n─── Verification audit trail (${verifications.length} verification${verifications.length === 1 ? '' : 's'}) ──`);
        for (const [key, at] of verifications) {
          console.log(`  • ${bytesToHex(key).slice(0, 32)}… verified at sequence #${at}`);
        }
      }
      break;
    }
    default:
      console.error(`Unknown command: ${cmd}`);
      usage();
      process.exit(1);
  }

  await walletCtx.wallet.stop();
}

async function setupContract(walletCtx: WalletContext, networkConfig: ReturnType<typeof resolveNetwork>['config'], seed: string) {
  const deployment = getDeployment(networkConfig.networkId);
  if (!deployment) {
    console.error('\n❌ Contract is not deployed on this network. Run: npm run setup\n');
    process.exit(1);
  }
  const contractModule = await loadContractModule();
  const privateStatePassword = process.env.PRIVATE_STATE_PASSWORD?.trim() || 'Local-Devnet-Development-Placeholder-1';
  const accountId = walletCtx.unshieldedKeystore.getBech32Address().toString();

  const zkConfigProvider = new NodeZkConfigProvider(zkConfigPath);
  const walletProvider = {
    getCoinPublicKey: () => walletCtx.shieldedSecretKeys.coinPublicKey,
    getEncryptionPublicKey: () => walletCtx.shieldedSecretKeys.encryptionPublicKey,
    async balanceTx(tx: any, ttl?: Date) {
      const recipe = await walletCtx.wallet.balanceUnboundTransaction(
        tx,
        { shieldedSecretKeys: walletCtx.shieldedSecretKeys, dustSecretKey: walletCtx.dustSecretKey },
        { ttl: ttl ?? new Date(Date.now() + 30 * 60 * 1000) },
      );
      return walletCtx.wallet.finalizeRecipe(recipe);
    },
    submitTx: (tx: any) => walletCtx.wallet.submitTransaction(tx) as any,
  };

  const providers = {
    privateStateProvider: levelPrivateStateProvider({
      privateStateStoreName: 'notary-state',
      accountId,
      privateStoragePasswordProvider: () => privateStatePassword,
    }),
    publicDataProvider: indexerPublicDataProvider(networkConfig.indexer, networkConfig.indexerWS),
    zkConfigProvider,
    proofProvider: httpClientProofProvider(networkConfig.proofServer, zkConfigProvider),
    walletProvider,
    midnightProvider: walletProvider,
  };

  const withWitnesses = CompiledContract.withWitnesses as unknown as (w: unknown) => unknown;
  const withAssets = CompiledContract.withCompiledFileAssets as unknown as (p: string) => unknown;
  const compiledContract = (CompiledContract.make('notary', contractModule.Contract) as any).pipe(
    withWitnesses({ ownerSecret: () => [undefined, ownerSecretFor(seed)] }),
    withAssets(zkConfigPath),
  );

  const deployed = await findDeployedContract(providers as any, {
    compiledContract: compiledContract as any,
    contractAddress: deployment.address,
    privateStateId: PRIVATE_STATE_ID,
    initialPrivateState: {},
  });

  return { deployed, providers, contractModule, deployment };
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
