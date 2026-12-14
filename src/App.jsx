import { useEffect, useMemo, useRef, useState } from 'react';
import {
  seedState,
  createPayment,
  refundPayment,
  retryWebhook,
  runConcurrentDebits,
  analytics,
  ledgerToCsv,
  ledgerBalanced,
  formatMoney,
  toMinor,
  findAccount,
  EngineError,
} from './lib/engine.js';

const STORAGE_KEY = 'ssk-payonce-state-v1';

const ICONS = {
  shield: ['M12 22s8-3.6 8-10V5l-8-3-8 3v7c0 6.4 8 10 8 10z', 'm9 11.5 2 2 4-4.5'],
  dashboard: ['M3 3h7v9H3z', 'M14 3h7v5h-7z', 'M14 12h7v9h-7z', 'M3 16h7v5H3z'],
  card: ['M2 8.5h20', 'M2 6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z', 'M6 15h4'],
  repeat: ['m17 2 4 4-4 4', 'M3 11v-1a4 4 0 0 1 4-4h14', 'm7 22-4-4 4-4', 'M21 13v1a4 4 0 0 1-4 4H3'],
  zap: ['M13 2 4.5 13.5H11L9.5 22 19 10h-6.5z'],
  book: ['M4 19.5A2.5 2.5 0 0 1 6.5 17H20', 'M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z'],
  webhook: ['M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7', 'M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7'],
  code: ['m16 18 6-6-6-6', 'm8 6-6 6 6 6'],
  info: ['M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', 'M12 16v-4', 'M12 8h.01'],
  check: ['M20 6 9 17l-5-5'],
  x: ['M18 6 6 18', 'm6 6 12 12'],
  download: ['M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4', 'm7 10 5 5 5-5', 'M12 15V3'],
  refresh: ['M21 12a9 9 0 1 1-2.6-6.4L21 8', 'M21 3v5h-5'],
  wallet: ['M21 12V7H5a2 2 0 0 1 0-4h14v4', 'M3 5v14a2 2 0 0 0 2 2h16v-5', 'M18 12a2 2 0 0 0 0 4h4v-4z'],
  trending: ['m22 7-8.5 8.5-5-5L2 17', 'M16 7h6v6'],
  lock: ['M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z', 'M7 11V7a5 5 0 0 1 10 0v4'],
  external: ['M15 3h6v6', 'M10 14 21 3', 'M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5'],
  search: ['M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z', 'm21 21-4.3-4.3'],
  play: ['m6 4 14 8-14 8z'],
};

function Icon({ name, size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {(ICONS[name] || []).map((d, i) => (
        <path key={i} d={d} />
      ))}
    </svg>
  );
}

function LogoMark({ size = 46 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" className="logo-mark">
      <rect width="64" height="64" fill="#141310" />
      <path d="M24 14 34 9v40" fill="none" stroke="#F4F1E8" strokeWidth="7" strokeLinecap="square" strokeLinejoin="miter" />
      <rect x="42" y="42" width="10" height="10" fill="#FF4D00" />
      <path d="M8 56h48" stroke="#F4F1E8" strokeWidth="2" strokeDasharray="4 4" />
    </svg>
  );
}

function Stamp({ children, className = '' }) {
  return <span className={`stamp ${className}`} aria-hidden="true">{children}</span>;
}

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// Animated counter: eases from the previous value to the new one.
function AnimatedNumber({ value, format = (v) => Math.round(v).toLocaleString('en-IN'), duration = 900 }) {
  const [display, setDisplay] = useState(value);
  const prev = useRef(0);
  useEffect(() => {
    if (prefersReducedMotion()) { setDisplay(value); prev.current = value; return; }
    const from = prev.current;
    const start = performance.now();
    let raf;
    const tick = (now) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 4);
      setDisplay(from + (value - from) * eased);
      if (t < 1) raf = requestAnimationFrame(tick);
      else prev.current = value;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);
  return <>{format(display)}</>;
}

function FlipWords({ words }) {
  return (
    <span className="flip-words" aria-label={words[0]}>
      <span className="flip-track" aria-hidden="true">
        {[...words, words[0]].map((w, i) => <span className="flip-word" key={i}>{w}</span>)}
      </span>
    </span>
  );
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.accounts) && Array.isArray(parsed.payments)) return parsed;
    }
  } catch {
    /* fresh seed below */
  }
  return seedState();
}

function randomKey(prefix = 'pay') {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function statusPill(status) {
  return (
    <span className={`pill pill-${status}`}>
      <span className="pill-dot" aria-hidden="true" />
      {status}
    </span>
  );
}

function timeAgo(ts) {
  const mins = Math.max(0, Math.round((Date.now() - ts) / 60000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

const TABS = [
  ['dashboard', 'Dashboard', 'dashboard'],
  ['payments', 'Payments', 'card'],
  ['simulator', 'Retry Simulator', 'repeat'],
  ['lab', 'Concurrency Lab', 'zap'],
  ['ledger', 'Ledger', 'book'],
  ['webhooks', 'Webhooks', 'webhook'],
  ['api', 'API Playground', 'code'],
  ['about', 'Architecture', 'info'],
];

export default function App() {
  const [state, setState] = useState(loadState);
  const [tab, setTab] = useState('dashboard');
  const [toast, setToast] = useState(null);
  const [selectedPaymentId, setSelectedPaymentId] = useState(null);
  const [booting, setBooting] = useState(!prefersReducedMotion());

  useEffect(() => {
    if (!booting) return;
    const t = setTimeout(() => setBooting(false), 520);
    return () => clearTimeout(t);
  }, [booting]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      /* storage full/blocked — demo continues in memory */
    }
  }, [state]);

  useEffect(() => {
    const onMove = (e) => {
      const el = e.target.closest?.('.card, .kpi, .lab-stat');
      if (!el) return;
      const r = el.getBoundingClientRect();
      el.style.setProperty('--mx', `${e.clientX - r.left}px`);
      el.style.setProperty('--my', `${e.clientY - r.top}px`);
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => window.removeEventListener('pointermove', onMove);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(t);
  }, [toast]);

  const stats = useMemo(() => analytics(state), [state]);
  const customers = state.accounts.filter((a) => a.type === 'customer');
  const merchants = state.accounts.filter((a) => a.type === 'merchant');
  const selectedPayment = state.payments.find((p) => p.id === selectedPaymentId) || null;

  // Run a mutation on a clone, commit it, and return the mutation's result.
  function mutate(fn) {
    const next = structuredClone(state);
    const result = fn(next);
    setState(next);
    return result;
  }

  function handleError(err) {
    if (err instanceof EngineError) setToast({ kind: 'error', text: `${err.code}: ${err.message}` });
    else setToast({ kind: 'error', text: String(err?.message || err) });
  }

  function resetDemo() {
    setState(seedState());
    setSelectedPaymentId(null);
    setToast({ kind: 'ok', text: 'Demo data reset to the original seed.' });
  }

  const tickerItems = [
    `${stats.duplicatesPrevented} DUPLICATE CHARGES PREVENTED`,
    `${stats.totalPayments} PAYMENTS SETTLED EXACTLY ONCE`,
    `SUCCESS RATE ${stats.successRate.toFixed(1)}%`,
    'SAME KEY + SAME PAYLOAD = REPLAY, NEVER RE-CHARGE',
    'SAME KEY + DIFFERENT PAYLOAD = 409 CONFLICT',
    'DOUBLE-ENTRY LEDGER · DEBITS = CREDITS',
    'INR · USD · EUR',
  ];
  const activeIndex = TABS.findIndex(([id]) => id === tab);

  return (
    <div className="shell">
      <header className="masthead">
        <div className="edition-bar">
          <span>Vol. 01 — Payments Infrastructure</span>
          <span className="edition-mid">The Ledger Edition</span>
          <span>Hyderabad, India · Est. 2026</span>
        </div>
        <div className="masthead-row">
          <button className="wordmark" onClick={() => setTab('dashboard')} aria-label="SSK PayOnce — go to dashboard">
            <LogoMark size={52} />
            <span className="wordmark-text">SSK&nbsp;PayOnce<sup>®</sup></span>
          </button>
          <div className="masthead-meta">
            <span className="live-badge"><span className="live-dot" /> Demo live</span>
            <span className="masthead-author">By <strong>Suguru Sanjeeva Kumar</strong><br />B.Tech CSE · Geethanjali College</span>
            <button className="btn btn-ghost btn-small" onClick={resetDemo}>
              <Icon name="refresh" size={13} /> Reset demo
            </button>
          </div>
        </div>
        <div className="ticker" aria-hidden="true">
          <div className="ticker-track">
            {[0, 1].map((copy) => (
              <span className="ticker-seq" key={copy}>
                {tickerItems.map((item) => (
                  <span className="ticker-item" key={item}>{item}<i>◆</i></span>
                ))}
              </span>
            ))}
          </div>
        </div>
      </header>

      <div className="body-grid">
      <aside className="rail">
        <div className="rail-label">Index</div>
        <nav className="nav">
          {TABS.map(([id, label], i) => (
            <button key={id} className={`nav-item ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>
              <span className="nav-num">{String(i + 1).padStart(2, '0')}</span>
              <span className="nav-label">{label}</span>
              <span className="nav-arrow" aria-hidden="true">→</span>
            </button>
          ))}
        </nav>
        <div className="rail-proof">
          <Stamp className="stamp-proof">Charged once ✓</Stamp>
          <strong><AnimatedNumber value={stats.duplicatesPrevented} /></strong>
          <span>duplicate charges<br />prevented to date</span>
        </div>
        <p className="rail-colophon">
          Set in Helvetica &amp; mono.<br />
          Printed on pixels, Hyderabad.<br />
          No customer was charged twice<br />in the making of this demo.
        </p>
      </aside>

      <main className="main">
        <header className="section-head">
          <span className="section-num">{String(activeIndex + 1).padStart(2, '0')}</span>
          <div className="section-head-text">
            <div className="eyebrow">SSK Series · Project 01 · {TABS[activeIndex]?.[1]}</div>
            <h1>{TABS[activeIndex]?.[1]}</h1>
          </div>
          <p className="section-standfirst">Double-clicks, retries and network timeouts can never double-charge a customer.</p>
        </header>

        {booting ? (
          <div className="stack" aria-label="Loading">
            <div className="skeleton skeleton-hero" />
            <div className="kpi-grid">{[0, 1, 2, 3].map((i) => <div className="skeleton skeleton-kpi" key={i} />)}</div>
            <div className="skeleton skeleton-card" />
          </div>
        ) : (
        <div className="page-enter" key={tab}>
        {tab === 'dashboard' && (
          <Dashboard state={state} stats={stats} onSelectPayment={setSelectedPaymentId} goTab={setTab} />
        )}
        {tab === 'payments' && (
          <Payments
            state={state}
            customers={customers}
            merchants={merchants}
            mutate={mutate}
            onError={handleError}
            onToast={setToast}
            onSelectPayment={setSelectedPaymentId}
          />
        )}
        {tab === 'simulator' && (
          <RetrySimulator state={state} mutate={mutate} onError={handleError} onToast={setToast} />
        )}
        {tab === 'lab' && <ConcurrencyLab state={state} mutate={mutate} onToast={setToast} />}
        {tab === 'ledger' && <Ledger state={state} onToast={setToast} />}
        {tab === 'webhooks' && <Webhooks state={state} mutate={mutate} onError={handleError} onToast={setToast} />}
        {tab === 'api' && <ApiPlayground state={state} mutate={mutate} onToast={setToast} />}
        {tab === 'about' && <About stats={stats} />}
        </div>
        )}
        <footer className="app-footer">
          <span>SSK PayOnce — an original project by <strong>Suguru Sanjeeva Kumar</strong></span>
          <span className="footer-links">
            <a href="https://www.ssksanjeevakumar.in" target="_blank" rel="noreferrer">Portfolio</a>
            <a href="https://github.com/Sanjeevakumarnani" target="_blank" rel="noreferrer">GitHub</a>
            <a href="https://www.linkedin.com/in/ssksanjeevakumar" target="_blank" rel="noreferrer">LinkedIn</a>
          </span>
        </footer>
      </main>
      </div>

      {selectedPayment && (
        <PaymentDrawer
          payment={selectedPayment}
          onClose={() => setSelectedPaymentId(null)}
          mutate={mutate}
          onError={handleError}
          onToast={setToast}
        />
      )}
      {toast && (
        <div className={`toast toast-${toast.kind}`} role="status">
          <span className="toast-icon"><Icon name={toast.kind === 'ok' ? 'check' : 'x'} size={16} /></span>
          <span className="toast-text">{toast.text}</span>
          <span className="toast-bar" aria-hidden="true" />
        </div>
      )}
    </div>
  );
}

function Dashboard({ state, stats, onSelectPayment, goTab }) {
  const maxDay = Math.max(1, ...stats.days.map((d) => d.volumeMinor));
  const kpis = [
    {
      label: 'Total volume (INR)', icon: 'trending', tone: 'teal',
      node: <AnimatedNumber value={stats.volumeByCurrency.INR || 0} format={(v) => formatMoney(Math.round(v), 'INR')} />,
      sub: 'settled exactly once',
    },
    {
      label: 'Payments processed', icon: 'card', tone: 'blue',
      node: <AnimatedNumber value={stats.totalPayments} />,
      sub: `${stats.failed} failed safely · ${stats.refunded} refunded`,
    },
    {
      label: 'Success rate', icon: 'check', tone: 'green',
      node: <AnimatedNumber value={stats.successRate} format={(v) => `${v.toFixed(1)}%`} />,
      sub: 'of all payment attempts',
    },
    {
      label: 'Duplicates prevented', icon: 'shield', tone: 'gold',
      node: <AnimatedNumber value={stats.duplicatesPrevented} />,
      sub: 'replays returned, never re-charged',
    },
  ];
  return (
    <div className="stack">
      <section className="hero">
        <div className="hero-copy">
          <div className="hero-badge">Fig. 01 — Idempotency, proven live</div>
          <h2 className="hero-title">One request.<br /><em>One charge.</em></h2>
          <p className="hero-kicker">No matter how many <FlipWords words={['retries.', 'double-clicks.', 'timeouts.', 'refreshes.']} /></p>
          <p>Double-clicks, app retries and dropped network responses all carry the same Idempotency-Key — PayOnce replays the original result instead of charging again.</p>
          <div className="hero-actions">
            <button className="btn btn-primary" onClick={() => goTab('simulator')}><Icon name="play" size={16} /> Try the Retry Simulator</button>
            <button className="btn btn-secondary" onClick={() => goTab('api')}><Icon name="code" size={16} /> API Playground</button>
          </div>
        </div>
        <div className="hero-flow" aria-hidden="true">
          <div className="flow-node flow-client">
            <span className="flow-node-title">Client</span>
            <span className="flow-node-sub">same key ×5</span>
            <span className="flow-packets">{[0, 1, 2, 3, 4].map((i) => <i key={i} style={{ animationDelay: `${i * 0.55}s` }} />)}</span>
          </div>
          <div className="flow-wire"><span className="flow-pulse" /></div>
          <div className="flow-node flow-core">
            <LogoMark size={40} />
            <span className="flow-node-title">PayOnce</span>
            <span className="flow-node-sub">dedupe + replay</span>
          </div>
          <div className="flow-wire"><span className="flow-pulse flow-pulse-once" /></div>
          <div className="flow-node flow-ledger">
            <span className="flow-node-title">Ledger</span>
            <span className="flow-node-sub">1 debit · 1 credit</span>
            <span className="flow-once">charged ×1</span>
          </div>
          <Stamp className="stamp-hero">Charged once ✓</Stamp>
        </div>
      </section>

      <section className="kpi-grid">
        {kpis.map((kpi, i) => (
          <article className={`kpi kpi-${kpi.tone}`} key={kpi.label} style={{ '--i': i }}>
            <div className="kpi-index">{String(i + 1).padStart(2, '0')} / {kpi.label}</div>
            <div className="kpi-body">
              <div className="kpi-value">{kpi.node}</div>
              <div className="kpi-sub">{kpi.sub}</div>
            </div>
          </article>
        ))}
      </section>

      <section className="grid-2">
        <article className="card">
          <div className="card-head">
            <h2>INR volume — last 7 days</h2>
            <span className="muted">succeeded + refunded</span>
          </div>
          <div className="chart">
            {stats.days.map((d, i) => (
              <div className="chart-col" key={d.label} tabIndex={0} aria-label={`${d.label}: ${formatMoney(d.volumeMinor, 'INR')}`}>
                <div className="chart-tooltip">{d.label} · {formatMoney(d.volumeMinor, 'INR')}</div>
                <div className="chart-value">{d.volumeMinor ? formatMoney(d.volumeMinor, 'INR').replace('.00', '') : '—'}</div>
                <div className="chart-bar-wrap">
                  <div
                    className={`chart-bar ${d.volumeMinor === maxDay && d.volumeMinor > 0 ? 'chart-bar-peak' : ''}`}
                    style={{ height: `${Math.max(3, (d.volumeMinor / maxDay) * 100)}%`, animationDelay: `${i * 70}ms` }}
                  />
                </div>
                <div className="chart-label">{d.label}</div>
              </div>
            ))}
          </div>
          <div className="method-row">
            {Object.entries(stats.byMethod).map(([method, count]) => (
              <span className="method-chip" key={method}>{method}: <strong>{count}</strong></span>
            ))}
            <span className="method-chip">failed: <strong>{stats.failed}</strong></span>
            <span className="method-chip">refunded: <strong>{stats.refunded}</strong></span>
          </div>
        </article>

        <article className="card">
          <div className="card-head">
            <h2>Wallets</h2>
            <span className="muted">multi-currency balances</span>
          </div>
          <ul className="wallet-list">
            {state.accounts.map((a) => (
              <li key={a.id}>
                <div className="wallet-who">
                  <span className={`avatar avatar-${a.type}`} aria-hidden="true">
                    {a.name.split(' ').map((w) => w[0]).slice(0, 2).join('')}
                  </span>
                  <div className="wallet-name">
                    <strong>{a.name}</strong>
                    <span className="muted small">{a.type}</span>
                  </div>
                </div>
                <div className="wallet-balances">
                  <span className="wallet-main">{formatMoney(a.balances.INR || 0, 'INR')}</span>
                  <span className="wallet-sub">
                    {(a.balances.USD || 0) > 0 && <span>{formatMoney(a.balances.USD, 'USD')}</span>}
                    {(a.balances.EUR || 0) > 0 && <span>{formatMoney(a.balances.EUR, 'EUR')}</span>}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </article>
      </section>

      <section className="card">
        <div className="card-head">
          <h2>Recent payments</h2>
          <button className="btn btn-ghost" onClick={() => goTab('payments')}>View all</button>
        </div>
        <PaymentTable payments={state.payments.slice(0, 6)} onSelectPayment={onSelectPayment} />
      </section>

      <section className="cta-band">
        <div>
          <h2>Try to double-charge yourself. You can't.</h2>
          <p>Fire the same payment request five times with one idempotency key and watch four replays return the original response — with exactly one debit.</p>
        </div>
        <button className="btn btn-primary" onClick={() => goTab('simulator')}>
          <Icon name="play" size={16} /> Open Retry Simulator
        </button>
      </section>
    </div>
  );
}

function PaymentTable({ payments, onSelectPayment }) {
  if (!payments.length) {
    return (
      <div className="empty-state">
        <span className="empty-icon"><Icon name="search" size={20} /></span>
        <strong>No payments match</strong>
        <span className="muted small">Try a different search or clear the filters.</span>
      </div>
    );
  }
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr><th>Payment</th><th>From → To</th><th>Method</th><th>Amount</th><th>Status</th><th>When</th></tr>
        </thead>
        <tbody>
          {payments.map((p) => (
            <tr key={p.id} className="row-click" onClick={() => onSelectPayment(p.id)}>
              <td>
                <strong>{p.id}</strong>
                <div className="muted small">{p.description || '—'}</div>
              </td>
              <td>{p.payerName}<div className="muted small">→ {p.payeeName}</div></td>
              <td className="upper">{p.method}</td>
              <td className="amount">{formatMoney(p.amountMinor, p.currency)}</td>
              <td>{statusPill(p.status)}{p.riskFlags?.includes('possible_duplicate') && <div className="risk-flag">possible duplicate</div>}</td>
              <td className="muted">{timeAgo(p.createdAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Payments({ state, customers, merchants, mutate, onError, onToast, onSelectPayment }) {
  const [form, setForm] = useState({
    payerId: 'acc_sanjeeva',
    payeeId: 'mer_cloudkart',
    amount: '1499',
    currency: 'INR',
    method: 'upi',
    description: 'CloudKart Pro — monthly plan',
    key: randomKey(),
    simulateFailure: false,
  });
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [methodFilter, setMethodFilter] = useState('all');
  const [lastResult, setLastResult] = useState(null);

  const filtered = state.payments.filter((p) => {
    const q = search.trim().toLowerCase();
    const matchesSearch =
      !q ||
      p.id.toLowerCase().includes(q) ||
      p.payerName.toLowerCase().includes(q) ||
      p.payeeName.toLowerCase().includes(q) ||
      (p.description || '').toLowerCase().includes(q);
    return matchesSearch && (statusFilter === 'all' || p.status === statusFilter) && (methodFilter === 'all' || p.method === methodFilter);
  });

  function submit(e) {
    e.preventDefault();
    try {
      const result = mutate((next) =>
        createPayment(
          next,
          {
            payerId: form.payerId,
            payeeId: form.payeeId,
            amountMinor: toMinor(form.amount, form.currency),
            currency: form.currency,
            method: form.method,
            description: form.description,
            simulateFailure: form.simulateFailure,
          },
          form.key
        )
      );
      setLastResult(result);
      onToast({
        kind: result.replayed ? 'ok' : result.payment.status === 'succeeded' ? 'ok' : 'error',
        text: result.replayed
          ? `Replayed ${result.payment.id} — no new charge. Duplicates prevented +1.`
          : result.payment.status === 'succeeded'
            ? `Payment ${result.payment.id} succeeded — charged exactly once.`
            : `Payment ${result.payment.id} failed (${result.payment.failureReason}). No money moved.`,
      });
    } catch (err) {
      onError(err);
    }
  }

  return (
    <div className="stack">
      <section className="grid-form">
        <form className="card form" onSubmit={submit}>
          <div className="card-head"><h2>Create payment</h2><span className="muted">idempotency key attached</span></div>
          <label>Payer
            <select value={form.payerId} onChange={(e) => setForm({ ...form, payerId: e.target.value })}>
              {customers.map((a) => <option key={a.id} value={a.id}>{a.name} — {formatMoney(a.balances[form.currency] || 0, form.currency)}</option>)}
            </select>
          </label>
          <label>Merchant
            <select value={form.payeeId} onChange={(e) => setForm({ ...form, payeeId: e.target.value })}>
              {merchants.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
          <div className="form-row">
            <label>Amount
              <input type="number" min="1" step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} required />
            </label>
            <label>Currency
              <select value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })}>
                <option>INR</option><option>USD</option><option>EUR</option>
              </select>
            </label>
            <label>Method
              <select value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>
                <option value="upi">UPI</option><option value="card">Card</option>
                <option value="netbanking">NetBanking</option><option value="wallet">Wallet</option>
              </select>
            </label>
          </div>
          <label>Description
            <input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </label>
          <label>Idempotency-Key
            <div className="key-row">
              <input value={form.key} onChange={(e) => setForm({ ...form, key: e.target.value })} spellCheck="false" />
              <button type="button" className="btn btn-ghost" onClick={() => setForm({ ...form, key: randomKey() })}>New key</button>
            </div>
            <span className="hint">Submit twice with the same key + same details: the second submit replays, it never re-charges. Change the amount with the same key to see a 409 conflict.</span>
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={form.simulateFailure} onChange={(e) => setForm({ ...form, simulateFailure: e.target.checked })} />
            Simulate processor decline
          </label>
          <button className="btn btn-primary btn-block" type="submit"><Icon name="lock" size={16} /> Pay {formatMoney(toMinor(form.amount || 0, form.currency), form.currency)}</button>
          {lastResult && (
            <div className={`result-box ${lastResult.replayed ? 'result-replay' : ''}`}>
              <strong>{lastResult.replayed ? 'Idempotent replay' : 'Processed'}:</strong> {lastResult.payment.id} · {lastResult.payment.status} · HTTP {lastResult.status}
              <div className="muted small">fingerprint {lastResult.payment.fingerprint}</div>
            </div>
          )}
        </form>

        <article className="card">
          <div className="card-head"><h2>All payments</h2><span className="muted">{filtered.length} shown</span></div>
          <div className="filter-row">
            <div className="search-box">
              <Icon name="search" size={15} />
              <input placeholder="Search id, name, description…" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Filter by status">
              <option value="all">All statuses</option><option value="succeeded">Succeeded</option>
              <option value="failed">Failed</option><option value="refunded">Refunded</option>
            </select>
            <select value={methodFilter} onChange={(e) => setMethodFilter(e.target.value)} aria-label="Filter by method">
              <option value="all">All methods</option><option value="upi">UPI</option><option value="card">Card</option>
              <option value="netbanking">NetBanking</option><option value="wallet">Wallet</option>
            </select>
          </div>
          <PaymentTable payments={filtered} onSelectPayment={onSelectPayment} />
        </article>
      </section>
    </div>
  );
}

function PaymentDrawer({ payment, onClose, mutate, onError, onToast }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  function refund() {
    try {
      const result = mutate((next) => refundPayment(next, payment.id, randomKey('refund')));
      onToast({ kind: 'ok', text: `Refund ${result.payment.refundId} complete — money returned exactly once.` });
      onClose();
    } catch (err) {
      onError(err);
    }
  }
  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside className="drawer" onClick={(e) => e.stopPropagation()}>
        <div className="receipt-brand">SSK PayOnce® — Official Receipt</div>
        <div className="drawer-head">
          <div>
            <h2>{payment.id}</h2>
            <span className="muted">{payment.description || 'Payment'}</span>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" size={18} /></button>
        </div>
        <div className="drawer-amount">{formatMoney(payment.amountMinor, payment.currency)} {statusPill(payment.status)}
          {payment.status === 'succeeded' && <Stamp className="stamp-receipt">Paid once ✓</Stamp>}
        </div>
        <dl className="detail-list">
          <div><dt>From</dt><dd>{payment.payerName}</dd></div>
          <div><dt>To</dt><dd>{payment.payeeName}</dd></div>
          <div><dt>Method</dt><dd className="upper">{payment.method}</dd></div>
          <div><dt>Idempotency-Key</dt><dd className="mono">{payment.idempotencyKey}</dd></div>
          <div><dt>Payload fingerprint</dt><dd className="mono">{payment.fingerprint}</dd></div>
          {payment.failureReason && <div><dt>Failure reason</dt><dd>{payment.failureReason}</dd></div>}
          {payment.refundId && <div><dt>Refund</dt><dd className="mono">{payment.refundId}</dd></div>}
          {payment.riskFlags?.length > 0 && <div><dt>Risk flags</dt><dd>{payment.riskFlags.join(', ')}</dd></div>}
        </dl>
        <h3>State timeline</h3>
        <ol className="timeline">
          {payment.timeline.map((t, i) => (
            <li key={i}>
              <span className={`timeline-dot dot-${t.status}`} />
              <div>
                <strong className="upper">{t.status}</strong>
                <div className="muted small">{t.note} · {new Date(t.at).toLocaleString('en-IN')}</div>
              </div>
            </li>
          ))}
        </ol>
        {payment.status === 'succeeded' && (
          <button className="btn btn-primary btn-block" onClick={refund}>
            <Icon name="repeat" size={16} /> Refund {formatMoney(payment.amountMinor, payment.currency)} (idempotent)
          </button>
        )}
      </aside>
    </div>
  );
}

function RetrySimulator({ state, mutate, onError, onToast }) {
  const [amount, setAmount] = useState('999');
  const [attempts, setAttempts] = useState([]);
  const [summary, setSummary] = useState(null);
  const [revealed, setRevealed] = useState(0);
  const [running, setRunning] = useState(false);
  const payer = findAccount(state, 'acc_sanjeeva');

  useEffect(() => {
    if (!running) return;
    if (revealed >= attempts.length) { setRunning(false); return; }
    const t = setTimeout(() => setRevealed((r) => r + 1), prefersReducedMotion() ? 0 : 520);
    return () => clearTimeout(t);
  }, [running, revealed, attempts.length]);

  function runScenario(label, count) {
    const key = randomKey('sim');
    const input = {
      payerId: 'acc_sanjeeva',
      payeeId: 'mer_hyderabad_store',
      amountMinor: toMinor(amount, 'INR'),
      currency: 'INR',
      method: 'upi',
      description: `Retry simulator — ${label}`,
    };
    try {
      const before = payer.balances.INR;
      const results = mutate((next) => {
        const out = [];
        for (let i = 0; i < count; i++) {
          const r = createPayment(next, input, key);
          out.push({ attempt: i + 1, paymentId: r.payment.id, status: r.payment.status, replayed: r.replayed, http: r.status });
        }
        return out;
      });
      setAttempts(results);
      setRevealed(0);
      setRunning(true);
      setSummary({ label, key, count, before, amountMinor: input.amountMinor });
      onToast({ kind: 'ok', text: `${label}: ${count} requests, 1 charge, ${count - 1} safe replays.` });
    } catch (err) {
      onError(err);
    }
  }

  return (
    <div className="stack">
      <section className="card">
        <div className="card-head">
          <h2>The double-charge problem, solved live</h2>
          <span className="muted">payer: Suguru Sanjeeva Kumar · balance {formatMoney(payer.balances.INR, 'INR')}</span>
        </div>
        <p className="lead">
          Real customers double-click Pay. Mobile networks drop responses and apps retry. Without idempotency, every
          retry is a new charge. PayOnce stores the first result against your Idempotency-Key and replays it for
          every retry — same payment id, same response, zero extra debits.
        </p>
        <div className="sim-controls">
          <label>Amount (₹)
            <input type="number" min="1" step="1" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </label>
          <button className="btn btn-primary" disabled={running} onClick={() => runScenario('5 concurrent retries', 5)}>
            <Icon name="zap" size={16} /> {running ? 'Firing requests…' : 'Fire same request 5×'}
          </button>
          <button className="btn btn-secondary" disabled={running} onClick={() => runScenario('double-click', 2)}>
            <Icon name="repeat" size={16} /> Simulate double-click
          </button>
          <button className="btn btn-secondary" disabled={running} onClick={() => runScenario('network timeout + 3 retries', 4)}>
            <Icon name="refresh" size={16} /> Network retry ×3
          </button>
        </div>
        {summary && (
          <>
            <div className="sim-flow" aria-hidden="true">
              <div className="sim-flow-node">
                <span className="sim-flow-title">Client</span>
                <span className="sim-flow-sub">{summary.count} requests · same key</span>
                <span className="sim-packets">
                  {attempts.map((a, i) => (
                    <i key={a.attempt} className={i < revealed ? (a.replayed ? 'packet packet-replay' : 'packet packet-charge') : 'packet'} />
                  ))}
                </span>
              </div>
              <div className="sim-wire"><span className={`sim-wire-pulse ${running ? 'is-running' : ''}`} /></div>
              <div className="sim-flow-node sim-flow-core">
                <LogoMark size={34} />
                <span className="sim-flow-title">PayOnce</span>
                <span className="sim-flow-sub">{revealed === 0 ? 'waiting…' : revealed === 1 ? 'processing first…' : 'replaying stored response'}</span>
              </div>
              <div className="sim-wire"><span className={`sim-wire-pulse sim-wire-once ${revealed >= 1 ? 'is-done' : ''}`} /></div>
              <div className="sim-flow-node">
                <span className="sim-flow-title">Customer balance</span>
                <span className="sim-flow-sub">{revealed >= 1 ? `debited once · ${formatMoney(summary.amountMinor, 'INR')}` : 'no debit yet'}</span>
                <span className={`flow-once ${revealed >= 1 ? 'is-on' : ''}`}>charged ×1</span>
              </div>
            </div>
            {!running && (
            <div className="sim-verdict verdict-pop">
              <Stamp className="stamp-verdict">Charged once ✓</Stamp>
              <div>
                <strong>{summary.label}:</strong> {summary.count} requests sent · <strong>1 charge</strong> of{' '}
                {formatMoney(summary.amountMinor, 'INR')} · {summary.count - 1} replayed responses · balance moved{' '}
                {formatMoney(summary.before, 'INR')} → {formatMoney(payer.balances.INR, 'INR')}
                <div className="muted small mono">Idempotency-Key: {summary.key}</div>
              </div>
            </div>
            )}
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Attempt</th><th>Payment id</th><th>HTTP</th><th>Outcome</th></tr></thead>
                <tbody>
                  {attempts.slice(0, revealed).map((a) => (
                    <tr key={a.attempt} className="attempt-row">
                      <td>#{a.attempt}</td>
                      <td className="mono">{a.paymentId}</td>
                      <td>{a.http}</td>
                      <td>{a.replayed ? <span className="pill pill-replay">replayed — no charge</span> : <span className="pill pill-succeeded">charged once</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

function ConcurrencyLab({ state, mutate, onToast }) {
  const [result, setResult] = useState(null);
  const [progress, setProgress] = useState(0);
  const [running, setRunning] = useState(false);
  const lab = findAccount(state, 'acc_lab');

  useEffect(() => {
    if (!running) return;
    if (progress >= 50) { setRunning(false); return; }
    const t = setTimeout(() => setProgress((n) => Math.min(50, n + 2)), prefersReducedMotion() ? 0 : 36);
    return () => clearTimeout(t);
  }, [running, progress]);

  function resetWallet() {
    mutate((next) => {
      findAccount(next, 'acc_lab').balances.INR = 300000; // ₹3,000.00
    });
    setResult(null);
    onToast({ kind: 'ok', text: 'Lab wallet reset to ₹3,000.00.' });
  }

  function run() {
    const r = mutate((next) =>
      runConcurrentDebits(next, {
        payerId: 'acc_lab',
        payeeId: 'mer_cloudkart',
        amountMinor: 10000, // ₹100.00
        currency: 'INR',
        count: 50,
      })
    );
    setResult(r);
    setProgress(0);
    setRunning(true);
    onToast({
      kind: r.integrityOk ? 'ok' : 'error',
      text: r.integrityOk
        ? `Integrity verified: ${r.succeeded} succeeded, ${r.failed} declined, balance exact.`
        : 'Integrity check failed — investigate immediately.',
    });
  }

  return (
    <div className="stack">
      <section className="card">
        <div className="card-head">
          <h2>50 concurrent debits, one wallet</h2>
          <span className="muted">lab wallet balance {formatMoney(lab.balances.INR, 'INR')}</span>
        </div>
        <p className="lead">
          Fifty ₹100 debits race against a ₹3,000 wallet. Exactly 30 can succeed. Each debit is applied atomically —
          the same guarantee a database row lock or serializable transaction gives in production — so the balance
          can never go negative and no debit is ever lost or applied twice.
        </p>
        <div className="sim-controls">
          <button className="btn btn-primary" disabled={running} onClick={run}><Icon name="zap" size={16} /> {running ? 'Running debits…' : 'Run 50 concurrent debits'}</button>
          <button className="btn btn-ghost" onClick={resetWallet}><Icon name="refresh" size={15} /> Reset wallet to ₹3,000</button>
        </div>
        {result && (
          <>
          <div className="lab-progress" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={50} aria-label="Concurrent debits processed">
            <div className="lab-progress-head">
              <span>{running ? 'Firing 50 debits at one wallet…' : 'All 50 debits settled'}</span>
              <strong>{progress}/50</strong>
            </div>
            <div className="lab-progress-track">
              <div className="lab-progress-fill" style={{ width: `${(progress / 50) * 100}%` }} />
              <div className="lab-progress-ok" style={{ width: `${(Math.min(progress, result.succeeded) / 50) * 100}%` }} />
            </div>
            <div className="lab-progress-legend">
              <span><i className="legend-ok" /> succeeded</span>
              <span><i className="legend-bad" /> declined — insufficient funds</span>
            </div>
          </div>
          {!running && (
          <div className="lab-grid">
            <div className="lab-stat" style={{ '--i': 0 }}><strong><AnimatedNumber value={result.count} /></strong><span>requests fired</span></div>
            <div className="lab-stat ok" style={{ '--i': 1 }}><strong><AnimatedNumber value={result.succeeded} /></strong><span>succeeded</span></div>
            <div className="lab-stat bad" style={{ '--i': 2 }}><strong><AnimatedNumber value={result.failed} /></strong><span>declined (insufficient funds)</span></div>
            <div className="lab-stat" style={{ '--i': 3 }}><strong>{formatMoney(result.startBalance, 'INR')}</strong><span>starting balance</span></div>
            <div className="lab-stat" style={{ '--i': 4 }}><strong>{formatMoney(result.endBalance, 'INR')}</strong><span>final balance</span></div>
            <div className={`lab-stat lab-pass ${result.integrityOk ? 'ok' : 'bad'}`} style={{ '--i': 5 }}>
              <strong className="pass-stamp">{result.integrityOk ? '✓ PASS' : '✗ FAIL'}</strong>
              <span>balance integrity {result.integrityOk ? '(exact, never negative)' : ''}</span>
            </div>
          </div>
          )}
          </>
        )}
      </section>
    </div>
  );
}

function Ledger({ state, onToast }) {
  const totals = ledgerBalanced(state);
  const accountName = (id) => findAccount(state, id)?.name || id;

  function exportCsv() {
    const blob = new Blob([ledgerToCsv(state)], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ssk-payonce-ledger.csv';
    a.click();
    URL.revokeObjectURL(url);
    onToast({ kind: 'ok', text: `Exported ${state.ledger.length} ledger entries to CSV.` });
  }

  return (
    <div className="stack">
      <section className="card">
        <div className="card-head">
          <h2>Double-entry ledger</h2>
          <button className="btn btn-secondary" onClick={exportCsv}><Icon name="download" size={15} /> Export CSV</button>
        </div>
        <p className="lead">
          Every payment writes two entries — a debit and a matching credit — so money is never created or destroyed
          inside the system. Auditors can rebuild every balance from this table alone.
        </p>
        <div className="method-row">
          {Object.entries(totals).map(([currency, t]) => (
            <span className="method-chip" key={currency}>
              {currency} debits <strong>{formatMoney(t.debit, currency)}</strong> · credits <strong>{formatMoney(t.credit, currency)}</strong>
            </span>
          ))}
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Entry</th><th>Account</th><th>Direction</th><th>Amount</th><th>Memo</th><th>Payment</th></tr></thead>
            <tbody>
              {[...state.ledger].reverse().slice(0, 100).map((e) => (
                <tr key={e.id}>
                  <td className="mono">{e.id}</td>
                  <td>{accountName(e.accountId)}</td>
                  <td><span className={`pill ${e.direction === 'debit' ? 'pill-failed' : 'pill-succeeded'}`}>{e.direction}</span></td>
                  <td className="amount">{formatMoney(e.amountMinor, e.currency)}</td>
                  <td className="muted">{e.memo}</td>
                  <td className="mono">{e.paymentId || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function Webhooks({ state, mutate, onError, onToast }) {
  function retry(eventId) {
    try {
      const event = mutate((next) => retryWebhook(next, eventId));
      onToast({ kind: 'ok', text: `${event.id} redelivered on attempt ${event.attempts}.` });
    } catch (err) {
      onError(err);
    }
  }
  return (
    <div className="stack">
      <section className="card">
        <div className="card-head"><h2>Webhook event log</h2><span className="muted">{state.webhooks.length} events</span></div>
        <p className="lead">
          Merchants are notified of every payment outcome. Each event is signed (demo signature shown; production
          uses HMAC-SHA256 with a per-merchant secret) and failed deliveries can be retried — the merchant dedupes
          by event id, so retries are safe. One seeded event targets a flaky endpoint: retry it below.
        </p>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Event</th><th>Type</th><th>Payment</th><th>Endpoint</th><th>Signature</th><th>Attempts</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {[...state.webhooks].reverse().slice(0, 40).map((w) => (
                <tr key={w.id}>
                  <td className="mono">{w.id}</td>
                  <td className="mono">{w.type}</td>
                  <td className="mono">{w.paymentId}</td>
                  <td className="muted small">{w.endpoint}</td>
                  <td className="mono small">{w.signature}</td>
                  <td>{w.attempts}</td>
                  <td>{statusPill(w.status === 'delivered' ? 'succeeded' : 'failed')}<span className="muted small"> {w.status}</span></td>
                  <td>
                    {w.status === 'failed' && (
                      <button className="btn btn-secondary btn-small" onClick={() => retry(w.id)}>
                        <Icon name="refresh" size={13} /> Retry
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function ApiPlayground({ state, mutate, onToast }) {
  const [amount, setAmount] = useState('2499');
  const [description, setDescription] = useState('API playground order');
  const [key, setKey] = useState(randomKey('api'));
  const [exchange, setExchange] = useState(null);

  function send(amountOverride) {
    const amountMinor = toMinor(amountOverride ?? amount, 'INR');
    const request = {
      method: 'POST',
      path: '/api/payments',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: { payerId: 'acc_sanjeeva', payeeId: 'mer_cloudkart', amountMinor, currency: 'INR', method: 'upi', description },
    };
    try {
      const result = mutate((next) => createPayment(next, request.body, key));
      setExchange({
        request,
        response: {
          status: result.status,
          headers: result.replayed ? { 'Idempotent-Replay': 'true' } : {},
          body: {
            payment: {
              id: result.payment.id,
              status: result.payment.status,
              amountMinor: result.payment.amountMinor,
              currency: result.payment.currency,
              fingerprint: result.payment.fingerprint,
            },
            replayed: result.replayed,
          },
        },
      });
      onToast({ kind: 'ok', text: result.replayed ? 'Replayed response — identical payment, no new charge.' : 'Payment created via API simulation.' });
    } catch (err) {
      setExchange({
        request,
        response: { status: err.status || 400, headers: {}, body: { error: { code: err.code || 'error', message: err.message } } },
      });
      onToast({ kind: 'error', text: `${err.code}: ${err.message}` });
    }
  }

  return (
    <div className="stack">
      <section className="card">
        <div className="card-head"><h2>POST /api/payments</h2><span className="muted">same engine as the deployed serverless API</span></div>
        <p className="lead">
          This playground runs the exact engine behind the deployed <span className="mono">/api/payments</span> Vercel
          function, in your browser. Send once, then replay with the same key. Then try the conflict: same key,
          different amount — the API refuses with 409 instead of guessing.
        </p>
        <div className="sim-controls">
          <label>Amount (₹)
            <input type="number" min="1" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </label>
          <label>Description
            <input value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
          <label>Idempotency-Key
            <div className="key-row">
              <input value={key} onChange={(e) => setKey(e.target.value)} spellCheck="false" />
              <button className="btn btn-ghost" onClick={() => setKey(randomKey('api'))}>New key</button>
            </div>
          </label>
        </div>
        <div className="sim-controls">
          <button className="btn btn-primary" onClick={() => send()}><Icon name="play" size={15} /> Send request</button>
          <button className="btn btn-secondary" onClick={() => send()}><Icon name="repeat" size={15} /> Replay same key</button>
          <button className="btn btn-danger" onClick={() => send(String(Number(amount) + 500))}>
            Same key, different amount (409)
          </button>
        </div>
        {exchange && (
          <div className="grid-2">
            <div>
              <h3>Request</h3>
              <pre className="code-block">{JSON.stringify(exchange.request, null, 2)}</pre>
            </div>
            <div>
              <h3>Response · HTTP {exchange.response.status}</h3>
              <pre className="code-block">{JSON.stringify(exchange.response, null, 2)}</pre>
            </div>
          </div>
        )}
        <p className="muted small">
          Live endpoints on the deployed site: <span className="mono">POST /api/payments</span> (Idempotency-Key header
          required), <span className="mono">GET /api/payments</span>, <span className="mono">GET /api/health</span>.
          Serverless store is in-memory and demo-grade; production would use Postgres + Redis.
        </p>
      </section>
    </div>
  );
}

function About({ stats }) {
  const steps = [
    ['Client generates a key', 'Before paying, the app creates a unique Idempotency-Key for this checkout attempt and keeps it for every retry.'],
    ['Server fingerprints the payload', 'Amount, payer, payee, method and description are hashed. The key is stored with that fingerprint.'],
    ['First request processes once', 'Funds move atomically, a double-entry ledger pair is written, and the response is stored against the key.'],
    ['Retries replay, never re-charge', 'Same key + same fingerprint returns the stored response with Idempotent-Replay: true.'],
    ['Conflicts are refused', 'Same key + different fingerprint is a 409. The server never guesses which payment you meant.'],
  ];
  return (
    <div className="stack">
      <section className="card">
        <div className="card-head"><h2>How idempotency works in PayOnce</h2><span className="muted">{stats.duplicatesPrevented} duplicates prevented so far</span></div>
        <div className="flow">
          {steps.map(([title, text], i) => (
            <div className="flow-step" key={title}>
              <div className="flow-num">{i + 1}</div>
              <h3>{title}</h3>
              <p>{text}</p>
              {i < steps.length - 1 && <div className="flow-arrow">→</div>}
            </div>
          ))}
        </div>
        <div className="grid-2">
          <div>
            <h3>Payment state machine</h3>
            <div className="state-row">
              <span className="pill pill-created">created</span> →
              <span className="pill pill-processing">processing</span> →
              <span className="pill pill-succeeded">succeeded</span> /
              <span className="pill pill-failed">failed</span> →
              <span className="pill pill-refunded">refunded</span>
            </div>
            <p className="muted">Refunds are idempotent too — retrying a refund returns the original refund instead of paying out twice.</p>
          </div>
          <div>
            <h3>Risk rules built in</h3>
            <ul className="tick-list">
              <li>Per-transaction amount limits per currency</li>
              <li>Velocity limit: 10 payments/minute per payer</li>
              <li>Possible-duplicate detection (same amount + merchant within 60s)</li>
              <li>Payload fingerprint conflict detection (409)</li>
              <li>Double-entry ledger for full auditability</li>
            </ul>
          </div>
        </div>
        <p className="muted small">
          Honest scope: this is an original demo build. Balances and idempotency records live in browser storage and
          a serverless in-memory store. A production gateway would persist keys in Postgres with a unique constraint,
          cache replays in Redis, sign webhooks with HMAC-SHA256, and settle through a licensed payment processor.
        </p>
      </section>

      <section className="card author-card">
        <div className="author-avatar">SSK</div>
        <div className="author-body">
          <h2>Suguru Sanjeeva Kumar</h2>
          <p>
            B.Tech Computer Science &amp; Engineering, Geethanjali College of Engineering and Technology, Hyderabad.
            Full-stack &amp; AI product developer — builder of OmniRep, CrisisOps, EngramOps and LinkShield
            (HiDeathon 2025 Top 10 of 4,000+ ideas). SSK PayOnce is an original project in the SSK series:
            practical systems that solve real problems, built end to end.
          </p>
          <div className="author-links">
            <a className="btn btn-secondary" href="https://www.ssksanjeevakumar.in" target="_blank" rel="noreferrer">
              Portfolio <Icon name="external" size={14} />
            </a>
            <a className="btn btn-secondary" href="https://github.com/Sanjeevakumarnani" target="_blank" rel="noreferrer">
              GitHub <Icon name="external" size={14} />
            </a>
            <a className="btn btn-secondary" href="https://www.linkedin.com/in/ssksanjeevakumar" target="_blank" rel="noreferrer">
              LinkedIn <Icon name="external" size={14} />
            </a>
          </div>
        </div>
      </section>
    </div>
  );
}
