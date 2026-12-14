import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  seedState,
  createPayment,
  refundPayment,
  runConcurrentDebits,
  findAccount,
  fingerprint,
  analytics,
  EngineError,
} from '../src/lib/engine.js';

const baseInput = {
  payerId: 'acc_sanjeeva',
  payeeId: 'mer_cloudkart',
  amountMinor: 100000, // ₹1,000.00
  currency: 'INR',
  method: 'upi',
  description: 'Test payment',
};

test('idempotent replay: same key + same payload charges exactly once', () => {
  const state = seedState();
  const before = findAccount(state, 'acc_sanjeeva').balances.INR;
  const first = createPayment(state, baseInput, 'retry-key-0001');
  const second = createPayment(state, baseInput, 'retry-key-0001');
  const third = createPayment(state, baseInput, 'retry-key-0001');
  assert.equal(first.replayed, false);
  assert.equal(second.replayed, true);
  assert.equal(third.replayed, true);
  assert.equal(second.payment.id, first.payment.id);
  assert.equal(findAccount(state, 'acc_sanjeeva').balances.INR, before - 100000);
  assert.equal(state.duplicatesPrevented >= 2, true);
});

test('fingerprint conflict: same key + different payload is a 409 and charges nothing', () => {
  const state = seedState();
  createPayment(state, baseInput, 'conflict-key-01');
  const before = findAccount(state, 'acc_sanjeeva').balances.INR;
  assert.throws(
    () => createPayment(state, { ...baseInput, amountMinor: 200000 }, 'conflict-key-01'),
    (err) => err instanceof EngineError && err.code === 'idempotency_conflict' && err.status === 409
  );
  assert.equal(findAccount(state, 'acc_sanjeeva').balances.INR, before);
});

test('fingerprint is independent of key order', () => {
  assert.equal(fingerprint({ a: 1, b: 2 }), fingerprint({ b: 2, a: 1 }));
  assert.notEqual(fingerprint({ a: 1 }), fingerprint({ a: 2 }));
});

test('insufficient funds fails the payment without moving money', () => {
  const state = seedState();
  const payerBefore = findAccount(state, 'acc_kavya').balances.INR;
  const merchantBefore = findAccount(state, 'mer_cloudkart').balances.INR;
  const { payment, status } = createPayment(
    state,
    { payerId: 'acc_kavya', payeeId: 'mer_cloudkart', amountMinor: payerBefore + 100, currency: 'INR', method: 'upi', description: 'Too big' },
    'insufficient-01'
  );
  assert.equal(payment.status, 'failed');
  assert.equal(payment.failureReason, 'insufficient_funds');
  assert.equal(status, 402);
  assert.equal(findAccount(state, 'acc_kavya').balances.INR, payerBefore);
  assert.equal(findAccount(state, 'mer_cloudkart').balances.INR, merchantBefore);
});

test('refund is idempotent: retrying a refund never refunds twice', () => {
  const state = seedState();
  const { payment } = createPayment(state, baseInput, 'refund-flow-001');
  const afterPay = findAccount(state, 'acc_sanjeeva').balances.INR;
  const r1 = refundPayment(state, payment.id, 'refund-key-0001');
  const r2 = refundPayment(state, payment.id, 'refund-key-0001');
  assert.equal(r1.payment.status, 'refunded');
  assert.equal(r2.replayed, true);
  assert.equal(findAccount(state, 'acc_sanjeeva').balances.INR, afterPay + 100000);
  // A second, different refund attempt on a refunded payment is rejected.
  assert.throws(() => refundPayment(state, payment.id, 'refund-key-0002'), /Only a succeeded payment/);
});

test('concurrency: 50 concurrent debits keep balance integrity, never negative', () => {
  const state = seedState();
  // Lab wallet starts at ₹3,000.00; 50 debits of ₹100.00 => exactly 30 succeed.
  const result = runConcurrentDebits(state, {
    payerId: 'acc_lab',
    payeeId: 'mer_cloudkart',
    amountMinor: 10000,
    currency: 'INR',
    count: 50,
  });
  assert.equal(result.succeeded, 30);
  assert.equal(result.failed, 20);
  assert.equal(result.endBalance, 0);
  assert.equal(result.integrityOk, true);
});

test('risk rules: amount limit and velocity limit are enforced', () => {
  const state = seedState();
  assert.throws(
    () => createPayment(state, { ...baseInput, amountMinor: 50000001 }, 'amount-limit-01'),
    (err) => err.code === 'amount_limit'
  );
  const now = Date.now();
  for (let i = 0; i < 10; i++) {
    createPayment(state, { ...baseInput, amountMinor: 100 + i, description: `velocity ${i}` }, `velocity-key-${i}`, now);
  }
  assert.throws(
    () => createPayment(state, { ...baseInput, amountMinor: 999, description: 'one too many' }, 'velocity-key-x', now),
    (err) => err.code === 'velocity_limit' && err.status === 429
  );
});

test('double-entry ledger: every succeeded payment has matching debit and credit', () => {
  const state = seedState();
  const { payment } = createPayment(state, baseInput, 'ledger-check-01');
  const entries = state.ledger.filter((e) => e.paymentId === payment.id);
  assert.equal(entries.length, 2);
  assert.equal(entries.find((e) => e.direction === 'debit').amountMinor, 100000);
  assert.equal(entries.find((e) => e.direction === 'credit').amountMinor, 100000);
});

test('analytics aggregates volume, success rate and duplicates prevented', () => {
  const state = seedState();
  const a = analytics(state);
  assert.equal(a.totalPayments > 10, true);
  assert.equal(a.successRate > 80, true);
  assert.equal(a.volumeByCurrency.INR > 0, true);
  assert.equal(a.days.length, 7);
  assert.equal(a.duplicatesPrevented >= 17, true);
});

test('missing idempotency key is rejected', () => {
  const state = seedState();
  assert.throws(() => createPayment(state, baseInput, ''), (err) => err.code === 'missing_idempotency_key');
  assert.throws(() => createPayment(state, baseInput, 'short'), (err) => err.code === 'missing_idempotency_key');
});
