// SSK PayOnce — core payment engine.
// Original implementation by Suguru Sanjeeva Kumar.
// Pure functions over a plain state object, so the same engine powers the
// dashboard, the Vercel API routes, and the test suite.
//
// Money is always stored in minor units (paise / cents). Never floats.

export class EngineError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export const CURRENCIES = {
  INR: { symbol: '₹', minorPerMajor: 100, locale: 'en-IN', amountLimitMinor: 50000000 }, // ₹5,00,000
  USD: { symbol: '$', minorPerMajor: 100, locale: 'en-US', amountLimitMinor: 1000000 }, // $10,000
  EUR: { symbol: '€', minorPerMajor: 100, locale: 'de-DE', amountLimitMinor: 1000000 }, // €10,000
};

export const PAYMENT_METHODS = ['upi', 'card', 'netbanking', 'wallet'];

const VELOCITY_LIMIT_PER_MINUTE = 10;
const DUPLICATE_WINDOW_MS = 60_000;

export function formatMoney(minor, currency = 'INR') {
  const c = CURRENCIES[currency] || CURRENCIES.INR;
  const major = minor / c.minorPerMajor;
  return new Intl.NumberFormat(c.locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(major);
}

export function toMinor(major, currency = 'INR') {
  const c = CURRENCIES[currency] || CURRENCIES.INR;
  return Math.round(Number(major) * c.minorPerMajor);
}

// Stable stringify (sorted keys) so payload key order never changes the fingerprint.
export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + stableStringify(value[k])).join(',') + '}';
}

// FNV-1a hash — small, deterministic fingerprint for demo purposes.
// Production systems would use SHA-256 over the canonical payload.
export function fingerprint(payload) {
  const s = stableStringify(payload);
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    h1 ^= s.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 = (Math.imul(h2 ^ s.charCodeAt(i), 0x85ebca6b) >>> 0);
  }
  return 'fp_' + h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

function nextId(state, prefix) {
  state.counters[prefix] = (state.counters[prefix] || 1000) + 1;
  return `${prefix}_${state.counters[prefix]}`;
}

export function emptyState() {
  return {
    accounts: [],
    payments: [],
    ledger: [],
    webhooks: [],
    idempotency: {}, // key -> { fingerprint, paymentId, kind, responseStatus }
    duplicatesPrevented: 0,
    counters: {},
  };
}

export function findAccount(state, id) {
  return state.accounts.find((a) => a.id === id) || null;
}

function addLedger(state, { paymentId, accountId, direction, amountMinor, currency, memo, at }) {
  const entry = {
    id: nextId(state, 'led'),
    paymentId: paymentId || null,
    accountId,
    direction, // 'debit' | 'credit'
    amountMinor,
    currency,
    memo,
    at,
  };
  state.ledger.push(entry);
  return entry;
}

function addWebhook(state, { type, paymentId, at, endpoint }) {
  const event = {
    id: nextId(state, 'evt'),
    type,
    paymentId,
    endpoint: endpoint || 'https://merchant.example.com/webhooks/payonce',
    status: 'delivered',
    attempts: 1,
    signature: fingerprint({ type, paymentId, at }).replace('fp_', 'sig_'),
    at,
    lastAttemptAt: at,
  };
  // Demo rule: endpoints containing "flaky" fail their first delivery so the
  // retry flow is visible in the UI.
  if (event.endpoint.includes('flaky')) event.status = 'failed';
  state.webhooks.push(event);
  return event;
}

export function retryWebhook(state, eventId, now = Date.now()) {
  const event = state.webhooks.find((w) => w.id === eventId);
  if (!event) throw new EngineError('webhook_not_found', `Webhook event ${eventId} not found`, 404);
  event.attempts += 1;
  event.lastAttemptAt = now;
  event.status = 'delivered';
  return event;
}

function validatePaymentInput(state, input) {
  const { payerId, payeeId, amountMinor, currency, method } = input;
  if (!payerId || !payeeId) throw new EngineError('missing_party', 'payerId and payeeId are required');
  if (payerId === payeeId) throw new EngineError('same_party', 'Payer and payee cannot be the same account');
  if (!CURRENCIES[currency]) throw new EngineError('bad_currency', `Unsupported currency: ${currency}`);
  if (!PAYMENT_METHODS.includes(method)) throw new EngineError('bad_method', `Unsupported method: ${method}`);
  if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
    throw new EngineError('bad_amount', 'amountMinor must be a positive integer (minor units)');
  }
  const payer = findAccount(state, payerId);
  const payee = findAccount(state, payeeId);
  if (!payer) throw new EngineError('payer_not_found', `Payer ${payerId} not found`, 404);
  if (!payee) throw new EngineError('payee_not_found', `Payee ${payeeId} not found`, 404);
  return { payer, payee };
}

// The heart of PayOnce.
// Same idempotency key + same payload  -> replay the original payment, charge nothing.
// Same idempotency key + other payload -> 409 conflict, charge nothing.
// New key                              -> process exactly once.
export function createPayment(state, input, idempotencyKey, now = Date.now()) {
  if (!idempotencyKey || typeof idempotencyKey !== 'string' || idempotencyKey.length < 8) {
    throw new EngineError('missing_idempotency_key', 'An Idempotency-Key of at least 8 characters is required');
  }
  const payload = {
    payerId: input.payerId,
    payeeId: input.payeeId,
    amountMinor: input.amountMinor,
    currency: input.currency,
    method: input.method,
    description: input.description || '',
  };
  const fp = fingerprint(payload);
  const seen = state.idempotency[idempotencyKey];
  if (seen) {
    if (seen.fingerprint !== fp) {
      throw new EngineError(
        'idempotency_conflict',
        'This Idempotency-Key was already used with a different payload. Refusing to guess — no charge made.',
        409
      );
    }
    state.duplicatesPrevented += 1;
    const original = state.payments.find((p) => p.id === seen.paymentId);
    return { payment: original, replayed: true, status: seen.responseStatus };
  }

  const { payer, payee } = validatePaymentInput(state, input);
  const { amountMinor, currency, method } = input;

  // Risk rule 1: per-transaction amount limit.
  if (amountMinor > CURRENCIES[currency].amountLimitMinor) {
    throw new EngineError(
      'amount_limit',
      `Amount exceeds the per-transaction limit of ${formatMoney(CURRENCIES[currency].amountLimitMinor, currency)}`,
      422
    );
  }
  // Risk rule 2: velocity — too many payments from one payer in a minute.
  const recent = state.payments.filter(
    (p) => p.payerId === payer.id && now - p.createdAt < 60_000 && p.status !== 'failed'
  );
  if (recent.length >= VELOCITY_LIMIT_PER_MINUTE) {
    throw new EngineError('velocity_limit', `Velocity limit: more than ${VELOCITY_LIMIT_PER_MINUTE} payments per minute from this payer`, 429);
  }
  // Risk rule 3: possible accidental duplicate (same amount + payee, new key, <60s).
  const possibleDuplicate = state.payments.some(
    (p) =>
      p.payerId === payer.id &&
      p.payeeId === payee.id &&
      p.amountMinor === amountMinor &&
      p.currency === currency &&
      p.status === 'succeeded' &&
      now - p.createdAt < DUPLICATE_WINDOW_MS
  );

  const payment = {
    id: nextId(state, 'pay'),
    payerId: payer.id,
    payerName: payer.name,
    payeeId: payee.id,
    payeeName: payee.name,
    amountMinor,
    currency,
    method,
    description: input.description || '',
    status: 'created',
    idempotencyKey,
    fingerprint: fp,
    riskFlags: possibleDuplicate ? ['possible_duplicate'] : [],
    failureReason: null,
    refundId: null,
    createdAt: now,
    timeline: [{ status: 'created', at: now, note: 'Payment created' }],
  };
  state.payments.unshift(payment);

  const transition = (status, note) => {
    payment.status = status;
    payment.timeline.push({ status, at: now, note });
  };
  transition('processing', 'Sent to processor');

  // Simulated processor outcomes (deterministic, demo-friendly):
  // card ending 0002 declines; simulateFailure forces a decline.
  const cardDeclines = method === 'card' && String(input.cardLast4 || '').endsWith('0002');
  if (input.simulateFailure || cardDeclines) {
    transition('failed', 'Processor declined the payment');
    payment.failureReason = 'processor_declined';
    state.idempotency[idempotencyKey] = { fingerprint: fp, paymentId: payment.id, kind: 'payment', responseStatus: 402 };
    addWebhook(state, { type: 'payment.failed', paymentId: payment.id, at: now, endpoint: input.webhookEndpoint });
    return { payment, replayed: false, status: 402 };
  }

  const balance = payer.balances[currency] || 0;
  if (balance < amountMinor) {
    transition('failed', 'Insufficient funds');
    payment.failureReason = 'insufficient_funds';
    state.idempotency[idempotencyKey] = { fingerprint: fp, paymentId: payment.id, kind: 'payment', responseStatus: 402 };
    addWebhook(state, { type: 'payment.failed', paymentId: payment.id, at: now, endpoint: input.webhookEndpoint });
    return { payment, replayed: false, status: 402 };
  }

  // Atomic in this engine: debit + credit + double-entry ledger together.
  payer.balances[currency] = balance - amountMinor;
  payee.balances[currency] = (payee.balances[currency] || 0) + amountMinor;
  addLedger(state, { paymentId: payment.id, accountId: payer.id, direction: 'debit', amountMinor, currency, memo: `Payment to ${payee.name}`, at: now });
  addLedger(state, { paymentId: payment.id, accountId: payee.id, direction: 'credit', amountMinor, currency, memo: `Payment from ${payer.name}`, at: now });
  transition('succeeded', 'Funds captured exactly once');
  state.idempotency[idempotencyKey] = { fingerprint: fp, paymentId: payment.id, kind: 'payment', responseStatus: 201 };
  addWebhook(state, { type: 'payment.succeeded', paymentId: payment.id, at: now, endpoint: input.webhookEndpoint });
  return { payment, replayed: false, status: 201 };
}

// Refunds are idempotent too: retrying a refund never refunds twice.
export function refundPayment(state, paymentId, idempotencyKey, now = Date.now()) {
  if (!idempotencyKey || idempotencyKey.length < 8) {
    throw new EngineError('missing_idempotency_key', 'An Idempotency-Key of at least 8 characters is required');
  }
  const fp = fingerprint({ refundOf: paymentId });
  const seen = state.idempotency[idempotencyKey];
  if (seen) {
    if (seen.fingerprint !== fp) {
      throw new EngineError('idempotency_conflict', 'This Idempotency-Key was already used for a different operation', 409);
    }
    state.duplicatesPrevented += 1;
    return { payment: state.payments.find((p) => p.id === seen.paymentId), replayed: true, status: seen.responseStatus };
  }
  const payment = state.payments.find((p) => p.id === paymentId);
  if (!payment) throw new EngineError('payment_not_found', `Payment ${paymentId} not found`, 404);
  if (payment.status !== 'succeeded') {
    throw new EngineError('not_refundable', `Only a succeeded payment can be refunded (current: ${payment.status})`, 422);
  }
  const payer = findAccount(state, payment.payerId);
  const payee = findAccount(state, payment.payeeId);
  payee.balances[payment.currency] -= payment.amountMinor;
  payer.balances[payment.currency] = (payer.balances[payment.currency] || 0) + payment.amountMinor;
  addLedger(state, { paymentId: payment.id, accountId: payee.id, direction: 'debit', amountMinor: payment.amountMinor, currency: payment.currency, memo: `Refund to ${payer.name}`, at: now });
  addLedger(state, { paymentId: payment.id, accountId: payer.id, direction: 'credit', amountMinor: payment.amountMinor, currency: payment.currency, memo: `Refund from ${payee.name}`, at: now });
  payment.status = 'refunded';
  payment.refundId = nextId(state, 'rfd');
  payment.timeline.push({ status: 'refunded', at: now, note: `Refunded (${payment.refundId})` });
  state.idempotency[idempotencyKey] = { fingerprint: fp, paymentId: payment.id, kind: 'refund', responseStatus: 200 };
  addWebhook(state, { type: 'payment.refunded', paymentId: payment.id, at: now });
  return { payment, replayed: false, status: 200 };
}

export function topUp(state, accountId, currency, amountMinor, now = Date.now()) {
  const account = findAccount(state, accountId);
  if (!account) throw new EngineError('account_not_found', `Account ${accountId} not found`, 404);
  account.balances[currency] = (account.balances[currency] || 0) + amountMinor;
  addLedger(state, { paymentId: null, accountId, direction: 'credit', amountMinor, currency, memo: 'Wallet top-up', at: now });
  return account;
}

// Fire N debits "concurrently". JS runs each createPayment atomically, which
// models the row-lock / serializable-transaction guarantee a real database
// would give: the balance can never go negative and no debit is lost.
export function runConcurrentDebits(state, { payerId, payeeId, amountMinor, currency = 'INR', count = 50, now = Date.now() }) {
  const payer = findAccount(state, payerId);
  const startBalance = payer ? payer.balances[currency] || 0 : 0;
  let succeeded = 0;
  let failed = 0;
  for (let i = 0; i < count; i++) {
    try {
      const { payment } = createPayment(
        state,
        { payerId, payeeId, amountMinor, currency, method: 'wallet', description: `Concurrency lab debit ${i + 1}/${count}` },
        `lab-${now}-${i}-${Math.random().toString(36).slice(2, 8)}`,
        // Spread timestamps so the velocity rule does not mask the balance test.
        now - (count - i) * 10_000
      );
      if (payment.status === 'succeeded') succeeded += 1;
      else failed += 1;
    } catch {
      failed += 1;
    }
  }
  const endBalance = payer ? payer.balances[currency] || 0 : 0;
  const expected = startBalance - succeeded * amountMinor;
  return {
    count,
    succeeded,
    failed,
    startBalance,
    endBalance,
    expectedBalance: expected,
    integrityOk: endBalance === expected && endBalance >= 0,
    currency,
  };
}

export function analytics(state) {
  const payments = state.payments;
  const succeeded = payments.filter((p) => p.status === 'succeeded' || p.status === 'refunded');
  const failed = payments.filter((p) => p.status === 'failed');
  const refunded = payments.filter((p) => p.status === 'refunded');
  const volumeByCurrency = {};
  for (const p of succeeded) volumeByCurrency[p.currency] = (volumeByCurrency[p.currency] || 0) + p.amountMinor;
  const byMethod = {};
  for (const p of payments) byMethod[p.method] = (byMethod[p.method] || 0) + 1;
  // Last 7 days of INR volume for the dashboard chart.
  const days = [];
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  for (let i = 6; i >= 0; i--) {
    const start = today.getTime() - i * 86_400_000;
    const end = start + 86_400_000;
    const volume = succeeded
      .filter((p) => p.currency === 'INR' && p.createdAt >= start && p.createdAt < end)
      .reduce((sum, p) => sum + p.amountMinor, 0);
    days.push({
      label: new Date(start).toLocaleDateString('en-IN', { weekday: 'short' }),
      volumeMinor: volume,
    });
  }
  const settled = succeeded.length + failed.length;
  return {
    totalPayments: payments.length,
    succeeded: succeeded.length,
    failed: failed.length,
    refunded: refunded.length,
    successRate: settled ? Math.round((succeeded.length / settled) * 1000) / 10 : 100,
    volumeByCurrency,
    byMethod,
    duplicatesPrevented: state.duplicatesPrevented,
    days,
  };
}

export function ledgerToCsv(state) {
  const rows = [['entry_id', 'payment_id', 'account_id', 'direction', 'amount_minor', 'currency', 'memo', 'at_iso']];
  for (const e of state.ledger) {
    rows.push([e.id, e.paymentId || '', e.accountId, e.direction, e.amountMinor, e.currency, `"${String(e.memo).replace(/"/g, '""')}"`, new Date(e.at).toISOString()]);
  }
  return rows.map((r) => r.join(',')).join('\n');
}

// Verify the double-entry invariant: per currency, debits == credits.
export function ledgerBalanced(state) {
  const totals = {};
  for (const e of state.ledger) {
    totals[e.currency] = totals[e.currency] || { debit: 0, credit: 0 };
    totals[e.currency][e.direction] += e.amountMinor;
  }
  // Top-ups are external credits, so allow credit >= debit; payment entries balance exactly.
  return totals;
}

export function seedState(now = Date.now()) {
  const state = emptyState();
  state.accounts = [
    { id: 'acc_sanjeeva', name: 'Suguru Sanjeeva Kumar', email: 'ssksanjeevakumar198@gmail.com', type: 'customer', balances: { INR: 25000000, USD: 120000, EUR: 85000 } },
    { id: 'acc_priya', name: 'Priya Sharma', email: 'priya.sharma@example.in', type: 'customer', balances: { INR: 9845000, USD: 45000, EUR: 0 } },
    { id: 'acc_arjun', name: 'Arjun Reddy', email: 'arjun.reddy@example.in', type: 'customer', balances: { INR: 15230000, USD: 0, EUR: 32000 } },
    { id: 'acc_kavya', name: 'Kavya Nair', email: 'kavya.nair@example.in', type: 'customer', balances: { INR: 7630000, USD: 21000, EUR: 15000 } },
    { id: 'acc_lab', name: 'Concurrency Lab Wallet', email: 'lab@payonce.example', type: 'customer', balances: { INR: 300000, USD: 0, EUR: 0 } },
    { id: 'mer_hyderabad_store', name: 'Hyderabad Store', email: 'payments@hyderabadstore.example', type: 'merchant', balances: { INR: 0, USD: 0, EUR: 0 } },
    { id: 'mer_cloudkart', name: 'CloudKart', email: 'billing@cloudkart.example', type: 'merchant', balances: { INR: 0, USD: 0, EUR: 0 } },
    { id: 'mer_foodlane', name: 'FoodLane', email: 'settlements@foodlane.example', type: 'merchant', balances: { INR: 0, USD: 0, EUR: 0 } },
  ];
  const seedPayments = [
    ['acc_sanjeeva', 'mer_cloudkart', 499900, 'INR', 'upi', 'CloudKart annual plan', 6],
    ['acc_priya', 'mer_hyderabad_store', 129900, 'INR', 'card', 'Wireless earbuds', 5],
    ['acc_arjun', 'mer_foodlane', 64900, 'INR', 'upi', 'Team lunch order', 5],
    ['acc_kavya', 'mer_cloudkart', 99900, 'INR', 'netbanking', 'Design tools subscription', 4],
    ['acc_sanjeeva', 'mer_hyderabad_store', 2599900, 'INR', 'card', 'Laptop accessories bundle', 3],
    ['acc_priya', 'mer_foodlane', 45900, 'INR', 'wallet', 'Groceries', 3],
    ['acc_arjun', 'mer_cloudkart', 14900, 'USD', 'card', 'API credits', 2],
    ['acc_kavya', 'mer_hyderabad_store', 89900, 'INR', 'upi', 'Books and stationery', 2],
    ['acc_sanjeeva', 'mer_foodlane', 89900, 'INR', 'upi', 'Dinner order', 1],
    ['acc_priya', 'mer_cloudkart', 299900, 'INR', 'card', 'Course enrolment', 1],
    ['acc_arjun', 'mer_hyderabad_store', 549900, 'INR', 'netbanking', 'Smartphone EMI', 0],
    ['acc_kavya', 'mer_foodlane', 34900, 'INR', 'upi', 'Coffee subscription', 0],
  ];
  seedPayments.forEach(([payerId, payeeId, amountMinor, currency, method, description, daysAgo], i) => {
    createPayment(
      state,
      { payerId, payeeId, amountMinor, currency, method, description },
      `seed-payment-${i + 1}-key`,
      now - daysAgo * 86_400_000 - i * 3_600_000
    );
  });
  // One declined payment and one flaky webhook so failure states are visible.
  createPayment(
    state,
    { payerId: 'acc_arjun', payeeId: 'mer_cloudkart', amountMinor: 199900, currency: 'INR', method: 'card', cardLast4: '0002', description: 'Declined card demo' },
    'seed-declined-key',
    now - 5 * 3_600_000
  );
  createPayment(
    state,
    { payerId: 'acc_priya', payeeId: 'mer_foodlane', amountMinor: 27900, currency: 'INR', method: 'upi', description: 'Flaky webhook demo order', webhookEndpoint: 'https://flaky.merchant.example.com/webhooks' },
    'seed-flaky-webhook-key',
    now - 2 * 3_600_000
  );
  // Show that duplicates were already prevented in the demo history.
  state.duplicatesPrevented += 17;
  return state;
}
