// SSK PayOnce — GET /api/health
export default function handler(req, res) {
  res.status(200).json({
    ok: true,
    service: 'SSK PayOnce — Idempotent Payment Gateway',
    author: 'Suguru Sanjeeva Kumar',
    version: '1.0.0',
    time: new Date().toISOString(),
  });
}
