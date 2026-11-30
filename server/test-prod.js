'use strict';

const assert = require('node:assert');
const crypto = require('node:crypto');
const path = require('node:path');
const { spawn } = require('node:child_process');

const PORT = 4199;
const BASE = `http://localhost:${PORT}`;
const SECRET = 'whsec_test_stage1_lockdown_secret';
const STARTER_LINK = 'https://buy.stripe.com/live_starter_example';
const PRO_LINK = 'https://buy.stripe.com/live_pro_example';

function signStripe(rawPayload, secret) {
  const ts = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac('sha256', secret).update(`${ts}.${rawPayload}`).digest('hex');
  return `t=${ts},v1=${sig}`;
}

async function runProdSecurityTests() {
  const server = spawn(process.execPath, [path.join(__dirname, 'index.js')], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(PORT),
      STRIPE_WEBHOOK_SECRET: SECRET,
      STRIPE_STARTER_URL: STARTER_LINK,
      STRIPE_PRO_URL: PRO_LINK
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  await new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error('Prod server startup timeout')), 8000);
    server.stdout.on('data', d => {
      out += d.toString();
      if (out.includes('VeriPass EU Production Server running')) {
        clearTimeout(timer);
        resolve();
      }
    });
    server.stderr.on('data', d => { out += d.toString(); });
    server.on('exit', code => {
      clearTimeout(timer);
      reject(new Error(`Server exited early (${code}): ${out}`));
    });
  });

  try {
    console.log('1. Verifying quick_switch_email is blocked in production...');
    const qsRes = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ quick_switch_email: 'demo@ateliernordic.eu' })
    });
    assert.strictEqual(qsRes.status, 403, 'Expected 403 for quick_switch_email in production');
    console.log('   ✓ Blocked quick_switch_email (HTTP 403)');

    console.log('2. Verifying simulated webhooks and unsigned webhooks are rejected...');
    const simRes = await fetch(`${BASE}/api/webhooks/payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ simulated: true, customer_email: 'free@indiemaker.shop', plan_id: 'pro' })
    });
    assert.strictEqual(simRes.status, 403, 'Expected 403 for simulated webhook in production');

    const badSigRes = await fetch(`${BASE}/api/webhooks/payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Stripe-Signature': 't=1700000000,v1=deadbeef' },
      body: JSON.stringify({ type: 'checkout.session.completed', data: { object: { customer_details: { email: 'free@indiemaker.shop' } } } })
    });
    assert.strictEqual(badSigRes.status, 401, 'Expected 401 for invalid Stripe-Signature');
    console.log('   ✓ Blocked simulated (HTTP 403) and unsigned/bad-signature (HTTP 401) webhooks');

    console.log('3. Registering real customer, verifying env Stripe links + self-upgrade block...');
    const email = `prod_buyer_${Date.now()}@example.com`;
    const regRes = await fetch(`${BASE}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'strongpassword123', workspace_name: 'Prod Ceramic Studio' })
    });
    assert.strictEqual(regRes.status, 201);
    const { token } = await regRes.json();

    const bootRes = await fetch(`${BASE}/api/bootstrap`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    const boot = await bootRes.json();
    assert.strictEqual(boot.settings.is_production, true);
    assert.ok(boot.settings.stripe_checkout_url.startsWith(STARTER_LINK), 'Expected STRIPE_STARTER_URL');
    assert.ok(boot.settings.stripe_checkout_url.includes(`prefilled_email=${encodeURIComponent(email)}`), 'Expected prefilled_email on Starter link');
    assert.ok(boot.settings.stripe_pro_url.startsWith(PRO_LINK), 'Expected STRIPE_PRO_URL');
    assert.strictEqual(boot.webhook_logs.length, 0, 'New user must not see other tenants webhook logs');

    const selfUpgradeRes = await fetch(`${BASE}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ workspace_name: 'Prod Ceramic Studio', plan_id: 'pro' })
    });
    assert.strictEqual(selfUpgradeRes.status, 403, 'Expected 403 when user tries to self-upgrade via /api/settings');
    console.log('   ✓ Verified env Stripe URLs with prefilled_email, tenant log isolation, and self-upgrade block (HTTP 403)');

    console.log('4. Verifying real Stripe-Signature checkout.session.completed upgrades account to Pro...');
    const rawStripeEvent = JSON.stringify({
      type: 'checkout.session.completed',
      data: {
        object: {
          amount_total: 4900,
          customer_details: { email }
        }
      }
    });
    const okWhRes = await fetch(`${BASE}/api/webhooks/payment`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Stripe-Signature': signStripe(rawStripeEvent, SECRET)
      },
      body: rawStripeEvent
    });
    assert.strictEqual(okWhRes.status, 200, 'Expected 200 for validly signed Stripe webhook');
    const okWh = await okWhRes.json();
    assert.strictEqual(okWh.upgraded_user.plan_id, 'pro');
    assert.strictEqual(okWh.upgraded_user.sku_limit, 999999);
    console.log(`   ✓ Verified real Stripe-signed webhook upgraded ${email} -> Growth Pro (Unlimited SKUs)`);

    console.log('All production Stage 1 security & Stripe checks passed!');
  } finally {
    server.kill('SIGTERM');
  }
}

runProdSecurityTests().catch(err => {
  console.error(err);
  process.exit(1);
});
