// Loopback webhook-only fixture. Never expose checkout actions or register
// a receiver with Razorpay. Callers supply a fresh local signing secret.
const express = require('express');
const { once } = require('node:events');
const { createHmac } = require('node:crypto');

async function listen() {
  const app = express();
  const path = '/api/payments/webhook/razorpay';
  app.post(path, express.raw({ type: 'application/json', limit: '128kb', inflate: false }));
  app.use((req, res, next) => req.method === 'POST' && req.path === path ? next() : res.sendStatus(404));
  app.use('/api/payments', require('../routes/paymentRoutes'));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server;
}

async function deliver(port, secret, event, tamper = false, timeout = 15000) {
  const body = JSON.stringify(event, null, 2);
  const signature = createHmac('sha256', secret).update(body).digest('hex');
  const response = await fetch('http://127.0.0.1:' + port + '/api/payments/webhook/razorpay', {
    method: 'POST', body: tamper ? body + ' ' : body,
    headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': signature },
    redirect: 'error', signal: AbortSignal.timeout(timeout),
  });
  await response.arrayBuffer();
  return response.status;
}

module.exports = { listen, deliver };
