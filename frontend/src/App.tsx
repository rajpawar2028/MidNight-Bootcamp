import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_INDEXER_URL,
  DEFAULT_CONTRACT_ADDRESS,
  fetchContractState,
  toRegistryEntries,
  toVerificationEntries,
  lookupRecord,
  isFingerprint,
  shortHex,
  bytesToHex,
  type Ledger,
} from './notary';

type Tab = 'registry' | 'lookup' | 'guide';

interface Connection {
  indexerUrl: string;
  contractAddress: string;
}

function loadConnection(): Connection {
  let saved: Partial<Connection> = {};
  try {
    saved = JSON.parse(localStorage.getItem('notary.connection') ?? '{}');
  } catch {
    /* ignore */
  }
  return {
    indexerUrl: saved.indexerUrl ?? DEFAULT_INDEXER_URL,
    contractAddress: saved.contractAddress ?? DEFAULT_CONTRACT_ADDRESS,
  };
}

function App() {
  const [connection, setConnection] = useState<Connection>(loadConnection);
  const [tab, setTab] = useState<Tab>('registry');
  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [lastRefreshed, setLastRefreshed] = useState<Date | null>(null);

  const refresh = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      const state = await fetchContractState(connection.indexerUrl, connection.contractAddress);
      setLedger(state.ledger);
      setLastRefreshed(new Date());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setLedger(null);
    } finally {
      setLoading(false);
    }
  }, [connection]);

  useEffect(() => {
    if (connection.contractAddress) {
      void refresh();
      const timer = setInterval(() => void refresh(), 15_000);
      return () => clearInterval(timer);
    }
  }, [connection, refresh]);

  const saveConnection = (next: Connection) => {
    setConnection(next);
    try {
      localStorage.setItem('notary.connection', JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };

  const registry = useMemo(() => (ledger ? toRegistryEntries(ledger) : []), [ledger]);
  const verifications = useMemo(() => (ledger ? toVerificationEntries(ledger) : []), [ledger]);

  return (
    <div className="app">
      <header className="header">
        <div>
          <h1>Decentralized Notary Service</h1>
          <p className="tagline">
            Hash, timestamp and prove possession of documents on the Midnight Network — the
            content never leaves your machine.
          </p>
        </div>
        <div className="status">
          <span className={`dot ${ledger ? 'ok' : 'off'}`} />
          {ledger ? 'Connected' : 'Disconnected'}
        </div>
      </header>

      <section className="card connection-card">
        <div className="row">
          <label>
            Indexer URL
            <input
              type="text"
              value={connection.indexerUrl}
              onChange={(e) => saveConnection({ ...connection, indexerUrl: e.target.value })}
              placeholder={DEFAULT_INDEXER_URL}
              spellCheck={false}
            />
          </label>
          <label>
            Contract address
            <input
              type="text"
              value={connection.contractAddress}
              onChange={(e) => saveConnection({ ...connection, contractAddress: e.target.value })}
              placeholder="Deploy with: npm run setup"
              spellCheck={false}
            />
          </label>
          <button onClick={() => void refresh()} disabled={loading || !connection.contractAddress}>
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
        {error && <p className="error">⚠ {error}</p>}
        {lastRefreshed && (
          <p className="muted">Last refreshed {lastRefreshed.toLocaleTimeString()} · auto-refreshes every 15s</p>
        )}
      </section>

      <nav className="tabs">
        {(['registry', 'lookup', 'guide'] as Tab[]).map((t) => (
          <button key={t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>
            {t === 'registry' ? 'Registry' : t === 'lookup' ? 'Look up a record' : 'How to interact'}
          </button>
        ))}
      </nav>

      {tab === 'registry' && <RegistryView ledger={ledger} entries={registry} verifications={verifications} />}
      {tab === 'lookup' && <LookupView ledger={ledger} />}
      {tab === 'guide' && <GuideView />}
    </div>
  );
}

function RegistryView({
  ledger,
  entries,
  verifications,
}: {
  ledger: Ledger | null;
  entries: ReturnType<typeof toRegistryEntries>;
  verifications: ReturnType<typeof toVerificationEntries>;
}) {
  if (!ledger) {
    return (
      <section className="card empty">
        No on-chain state to show yet. Enter the contract address above (or run{' '}
        <code>npm run setup</code> to deploy), then press Refresh.
      </section>
    );
  }
  return (
    <div className="two-col">
      <section className="card">
        <h2>
          Notarizations <span className="count">{entries.length}</span>
        </h2>
        {entries.length === 0 ? (
          <p className="muted">
            The registry is empty. Notarize a document with{' '}
            <code>npm run cli notarize &lt;file&gt; --label &quot;…&quot;</code>
          </p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Fingerprint</th>
                <th>Label</th>
                <th>Owner</th>
                <th>Seq #</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.fingerprint}>
                  <td className="mono copy" title="Click to copy" onClick={() => void navigator.clipboard?.writeText(e.fingerprint)}>
                    {shortHex(e.fingerprint)}
                  </td>
                  <td>{e.label || '—'}</td>
                  <td className="mono">{shortHex(e.owner, 10, 10)}</td>
                  <td>{e.notarizedAt}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="card">
        <h2>
          Verification audit trail <span className="count">{verifications.length}</span>
        </h2>
        {verifications.length === 0 ? (
          <p className="muted">
            No possession proofs yet. Verify a document with{' '}
            <code>npm run cli verify &lt;file&gt; &lt;fingerprint&gt;</code>
          </p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Fingerprint</th>
                <th>Verified at seq #</th>
              </tr>
            </thead>
            <tbody>
              {verifications.map((v) => (
                <tr key={v.fingerprint}>
                  <td className="mono">{shortHex(v.fingerprint)}</td>
                  <td>{v.verifiedAt}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="muted small">
          Latest notarized: <code className="mono">{bytesToHex(ledger.lastNotarized).slice(0, 24)}…</code>
          <br />
          Latest verified: <code className="mono">{bytesToHex(ledger.lastVerified).slice(0, 24)}…</code>
        </p>
      </section>
    </div>
  );
}

function LookupView({ ledger }: { ledger: Ledger | null }) {
  const [fingerprint, setFingerprint] = useState('');
  const trimmed = fingerprint.trim();
  const valid = isFingerprint(trimmed);
  const record = valid && ledger ? lookupRecord(ledger, trimmed) : undefined;

  return (
    <section className="card">
      <h2>Look up a notarization record</h2>
      <p className="muted">
        Paste a fingerprint from a notary receipt. The app reads the on-chain registry and tells
        you when the document was notarized, who owns it and what label it carries.
      </p>
      <div className="row">
        <input
          type="text"
          value={fingerprint}
          onChange={(e) => setFingerprint(e.target.value)}
          placeholder="64 hex characters (the fingerprint from your receipt)"
          className="mono grow"
          spellCheck={false}
        />
      </div>
      {!valid && trimmed !== '' && (
        <p className="warn">A fingerprint is exactly 64 hexadecimal characters.</p>
      )}
      {valid && !ledger && <p className="warn">Connect to the contract first (top card).</p>}
      {valid && ledger && record === undefined && (
        <p className="warn">No record matches this fingerprint on-chain.</p>
      )}
      {valid && record && (
        <div className="receipt">
          <p>
            <span className="k">Fingerprint</span>
            <code className="mono break">{trimmed.toLowerCase()}</code>
          </p>
          <p>
            <span className="k">Notarized at</span> sequence #<b>{String(record.notarizedAt)}</b>
          </p>
          <p>
            <span className="k">Owner key</span>
            <code className="mono break">{bytesToHex(record.owner)}</code>
          </p>
          <p>
            <span className="k">Label</span> {record.label || '—'}
          </p>
          <p className="ok-text">
            ✓ This fingerprint is registered on the Midnight ledger. Anyone holding the original
            document can prove possession without revealing it.
          </p>
        </div>
      )}
    </section>
  );
}

const CLI_SNIPPETS: Array<{ title: string; body: string[] }> = [
  {
    title: 'Notarize a document',
    body: [
      'cd decentralized-notary',
      'npm run cli notarize ./contract.pdf --label "Employment contract"',
      '# -> a receipt with the document fingerprint (64 hex chars)',
    ],
  },
  {
    title: 'Verify possession of a document',
    body: [
      'npm run cli verify ./contract.pdf 3f9a…c2e1',
      '# -> ZK possession proof recorded in the public audit trail',
    ],
  },
  {
    title: 'Transfer ownership',
    body: [
      'npm run cli transfer 3f9a…c2e1 <new-owner-secret-hex> --label "Handed over"',
      '# the new owner must share their 32-byte owner secret with you',
    ],
  },
  {
    title: 'Browse the registry',
    body: ['npm run cli registry'],
  },
];

function GuideView() {
  return (
    <div className="two-col">
      <section className="card">
        <h2>What is on-chain vs. private?</h2>
        <p>
          When you notarize a document, only three things are written to the Midnight ledger:
        </p>
        <ul>
          <li>
            <b>Fingerprint</b> — a cryptographic hash of the document bytes ({' '}
            <code>persistentHash(content)</code>)
          </li>
          <li>
            <b>Owner key</b> — a public pseudonym derived from your owner secret
          </li>
          <li>
            <b>Label</b> — whatever description you chose to disclose
          </li>
        </ul>
        <p>
          The document itself is never stored, transmitted or revealed. Verifying possession of a
          document later uses a zero-knowledge proof: the circuit re-hashes your bytes inside the
          proof and matches them against the on-chain fingerprint — the bytes never leave your
          machine, and the proof reveals nothing but the fingerprint.
        </p>
      </section>
      <section className="card">
        <h2>Interact with the service</h2>
        {CLI_SNIPPETS.map((s) => (
          <div key={s.title} className="snippet">
            <h3>{s.title}</h3>
            <pre>
              {s.body.map((l) => (
                <div key={l}>{l}</div>
              ))}
            </pre>
          </div>
        ))}
      </section>
    </div>
  );
}

export default App;
