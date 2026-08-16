// Print the wallet's current tNIGHT and DUST balances on the active network.
// Usage: npm run check-balance [--network <name>]
import * as Rx from 'rxjs';
import { resolveNetwork, getOrCreateWallet } from './network';
import { createWallet, unshieldedToken } from './wallet';
import { WebSocket } from 'ws';

// @ts-expect-error Required for wallet sync
globalThis.WebSocket = WebSocket;

async function main(): Promise<void> {
  const { network, config: networkConfig } = resolveNetwork();
  const seed = getOrCreateWallet(network).seed;

  console.log(`\nChecking balance on ${network}...\n`);
  const walletCtx = await createWallet({ network, networkConfig, seed });
  const state = await walletCtx.wallet.waitForSyncedState();

  const unshieldedBalance = state.unshielded.balances[unshieldedToken().raw] ?? 0n;
  const dustBalance = state.dust.balance(new Date());

  console.log(`  Address: ${walletCtx.unshieldedKeystore.getBech32Address()}`);
  console.log(`  tNIGHT:  ${unshieldedBalance.toLocaleString()}`);
  console.log(`  DUST:    ${dustBalance.toLocaleString()}\n`);

  await walletCtx.wallet.stop();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
