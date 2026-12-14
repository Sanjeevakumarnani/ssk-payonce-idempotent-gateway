# SSK PayOnce — Idempotent Payment Gateway

**Double-clicks, retries and network timeouts can never double-charge a customer.**

An original project by **Suguru Sanjeeva Kumar** (B.Tech CSE, Geethanjali College of Engineering and Technology, Hyderabad) — part of the SSK series of practical systems that solve real problems.

- **Live demo: https://ssk-payonce.vercel.app**
- Repository: https://github.com/Sanjeevakumarnani/ssk-payonce-idempotent-gateway
- Portfolio: https://www.ssksanjeevakumar.in
- GitHub: https://github.com/Sanjeevakumarnani
- LinkedIn: https://www.linkedin.com/in/ssksanjeevakumar

> Inspired only by the *idea* of idempotent payments. This is a completely original build — own engine, own UI, own features, own stack (React + Vite + Vercel serverless). No code or design was copied from any existing repository.

## The problem

A customer taps **Pay**. The network drops the response. The app retries. Without protection, that retry is a second charge — and a support ticket, a refund, and lost trust.

## How PayOnce solves it

1. The client generates a unique **Idempotency-Key** per checkout attempt and reuses it on every retry.
2. The server **fingerprints the payload** (payer, payee, amount, currency, method, description) and stores it with the key.
3. The first request processes **exactly once**: funds move atomically, a double-entry ledger pair is written, and the response is stored against the key.
4. Retries with the same key + same fingerprint **replay the stored response** (`Idempotent-Replay: true`) — same payment id, zero extra debits.
5. Same key + **different** fingerprint is refused with **409 `idempotency_conflict`** — the server never guesses.

Refunds are idempotent too: retrying a refund returns the original refund instead of paying out twice.

## Features

- **Dashboard** — KPIs, 7-day INR volume chart, success rate, duplicates prevented, multi-currency wallets (INR / USD / EUR)
- **Payments** — create payments with a visible idempotency key, search + filter by status/method, detail drawer with state timeline, fingerprint, risk flags, and one-click idempotent refund
- **Retry Simulator** — fire the same request 5× concurrently, simulate a double-click, or a network timeout with retries; watch 1 charge + safe replays
- **Concurrency Lab** — 50 concurrent ₹100 debits against a ₹3,000 wallet; exactly 30 succeed, balance integrity verified, never negative
- **Double-entry Ledger** — every payment writes matching debit + credit entries; CSV export for audit
- **Webhooks** — signed event log (`payment.succeeded` / `failed` / `refunded`), failed-delivery retry, flaky-endpoint demo
- **API Playground** — send `POST /api/payments` with an `Idempotency-Key` header, replay it, and trigger the 409 conflict on purpose
- **Risk rules** — per-transaction amount limits, velocity limit (10/min per payer), possible-duplicate detection
- **Payment state machine** — `created → processing → succeeded / failed → refunded`
- Money handled in **minor units** (paise/cents) everywhere — never floats
- Demo state persists in `localStorage`; one-click reset to seed data

## Architecture

```
src/lib/engine.js   Pure payment engine — idempotency, fingerprinting, state
                    machine, ledger, risk rules, webhooks, analytics.
                    The same code powers the UI, the API, and the tests.
src/App.jsx         React dashboard (8 sections, all functional)
api/payments.js     Vercel serverless API (POST/GET /api/payments)
api/health.js       GET /api/health
tests/              node --test suite for the engine (10 tests)
```

**Honest scope:** the serverless API uses an in-memory store and the dashboard persists to `localStorage` — demo-grade by design. A production gateway would persist idempotency records in **Postgres** (unique constraint on the key), cache replays in **Redis**, sign webhooks with **HMAC-SHA256**, and settle through a licensed payment processor.

## API

```http
POST /api/payments
Idempotency-Key: checkout-9f27c1ab
Content-Type: application/json

{
  "payerId": "acc_sanjeeva",
  "payeeId": "mer_cloudkart",
  "amountMinor": 149900,
  "currency": "INR",
  "method": "upi",
  "description": "CloudKart Pro — monthly plan"
}
```

| Case | Result |
| --- | --- |
| First request | `201` + payment |
| Retry, same key + same payload | Same response + `Idempotent-Replay: true` |
| Same key + different payload | `409 idempotency_conflict` |
| Missing/short key | `400 missing_idempotency_key` |
| Insufficient funds / declined | `402`, payment `failed`, no money moved |
| Refund | `POST` with `{ "action": "refund", "paymentId": "pay_…" }` + key |
| `GET /api/payments` | Recent payments + analytics |
| `GET /api/health` | Service status |

## Run locally

```bash
npm install
npm test        # engine test suite (node --test)
npm run dev     # dashboard at http://localhost:5173
npm run build   # production build
```

## Deploy (Vercel)

Import the repo in Vercel — framework preset **Vite**, no environment variables needed. The static dashboard and the `/api` serverless functions deploy together.

## Author

**Suguru Sanjeeva Kumar** — Full-stack & AI product developer. Builder of OmniRep, CrisisOps, EngramOps and LinkShield (HiDeathon 2025 Top 10 of 4,000+ ideas).

SSK PayOnce · Built end to end: engine, dashboard, API, tests.
