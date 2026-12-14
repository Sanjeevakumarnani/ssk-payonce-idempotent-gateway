// SSK PayOnce — POST /api/payments (Vercel serverless function)
//
// Demo-grade in-memory store: state lives in this function instance and
// resets on cold start. Production would persist idempotency records in
// Postgres (unique constraint on the key) with Redis for hot replay lookups.
//
// Behaviour:
//   First request with an Idempotency-Key  -> processes once, 201.
//   Retry, same key + same payload         -> same response, Idempotent-Replay: true.
//   Same key + different payload           -> 409 idempotency_conflict.
import { seedState, createPayment, refundPayment, analytics, EngineError } from '../src/lib/engine.js';

let state = null;
function getState() {
  if (!state) state = seedState();
  return state;
}

function publicPayment(p) {
  return {
    id: p.id,
    status: p.status,
    amountMinor: p.amountMinor,
    currency: p.currency,
    method: p.method,
    payer: p.payerName,
    payee: p.payeeName,
    description: p.description,
    fingerprint: p.fingerprint,
    riskFlags: p.riskFlags,
    failureReason: p.failureReason,
    createdAt: new Date(p.createdAt).toISOString(),
  };
}

export default async function handler(req, res) {
  const store = getState();
  if (req.method === 'GET') {
    return res.status(200).json({
      service: 'SSK PayOnce',
      payments: store.payments.slice(0, 25).map(publicPayment),
      analytics: analytics(store),
    });
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ error: { code: 'method_not_allowed', message: 'Use GET or POST' } });
  }
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const key = req.headers['idempotency-key'];
    if (body.action === 'refund') {
      const { payment, replayed, status } = refundPayment(store, body.paymentId, key);
      if (replayed) res.setHeader('Idempotent-Replay', 'true');
      return res.status(status).json({ payment: publicPayment(payment), replayed });
    }
    const input = {
      payerId: body.payerId || 'acc_sanjeeva',
      payeeId: body.payeeId || 'mer_cloudkart',
      amountMinor: body.amountMinor,
      currency: body.currency || 'INR',
      method: body.method || 'upi',
      description: body.description || '',
      cardLast4: body.cardLast4,
      simulateFailure: body.simulateFailure,
    };
    const { payment, replayed, status } = createPayment(store, input, key);
    if (replayed) res.setHeader('Idempotent-Replay', 'true');
    return res.status(status).json({ payment: publicPayment(payment), replayed });
  } catch (err) {
    if (err instanceof EngineError) {
      return res.status(err.status).json({ error: { code: err.code, message: err.message } });
    }
    return res.status(500).json({ error: { code: 'internal_error', message: 'Unexpected server error' } });
  }
}
