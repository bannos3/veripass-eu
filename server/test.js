const assert = require('node:assert');

const BASE = 'http://localhost:4173';

async function runTests() {
  console.log('1. Testing GET /api/bootstrap (Default Starter Workspace)...');
  const bootRes = await fetch(`${BASE}/api/bootstrap`);
  assert.strictEqual(bootRes.status, 200);
  const boot = await bootRes.json();
  assert.ok(boot.products.length >= 5, 'Expected at least 5 seeded products for Starter user');
  console.log(`   ✓ Loaded ${boot.products.length} products for ${boot.user.email} (${boot.user.plan_name})`);

  console.log('2. Testing Multi-Tenant Isolation & Free-Tier 3-SKU Hard Cap (HTTP 402 Paywall)...');
  const loginRes = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ quick_switch_email: 'free@indiemaker.shop' })
  });
  assert.strictEqual(loginRes.status, 200);
  const { token: freeToken, user: freeUser } = await loginRes.json();
  assert.strictEqual(freeUser.plan_id, 'free');
  assert.strictEqual(freeUser.sku_limit, 3);

  // Attempt to create a 4th SKU on the Free account -> must return 402 Payment Required!
  const blockedRes = await fetch(`${BASE}/api/products`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${freeToken}`
    },
    body: JSON.stringify({ sku: 'SKU-OVER-LIMIT', name: '4th Product Blocked' })
  });
  assert.strictEqual(blockedRes.status, 402, 'Expected 402 Payment Required when Free user exceeds 3 SKUs');
  const blockedBody = await blockedRes.json();
  assert.strictEqual(blockedBody.code, 'PLAN_LIMIT_REACHED');
  console.log(`   ✓ Verified Free Tier 3-SKU Paywall Gate (HTTP 402: ${blockedBody.code})`);

  // Attempt CSV Bulk Import on Free account -> must return 402 Payment Required!
  const csvBlocked = await fetch(`${BASE}/api/bulk-import`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${freeToken}`
    },
    body: JSON.stringify({ items: [{ sku: 'SKU-CSV-1', name: 'CSV Item' }] })
  });
  assert.strictEqual(csvBlocked.status, 402, 'Expected 402 Payment Required for Bulk CSV on Free Tier');
  console.log('   ✓ Verified Bulk CSV Import Paywall Gate on Free Tier');

  console.log('3. Testing New Merchant Registration & Automatic Webhook Upgrade...');
  const testEmail = `merchant_${Date.now()}@example.com`;
  const regRes = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: testEmail,
      password: 'password123',
      workspace_name: 'Test Botanicals Shop'
    })
  });
  assert.strictEqual(regRes.status, 201);
  const regData = await regRes.json();
  assert.strictEqual(regData.user.plan_id, 'free');
  assert.strictEqual(regData.user.sku_limit, 3);

  const newBootRes = await fetch(`${BASE}/api/bootstrap`, {
    headers: { Authorization: `Bearer ${regData.token}` }
  });
  assert.strictEqual(newBootRes.status, 200);
  const newBoot = await newBootRes.json();
  assert.strictEqual(newBoot.products.length, 0, 'Expected brand-new merchant to start with 0 SKUs (all 3 free slots available)');

  // Trigger Stripe/Lemon Squeezy payment webhook to upgrade new merchant to Starter (100 SKUs)
  const whRes = await fetch(`${BASE}/api/webhooks/payment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      simulated: true,
      provider: 'stripe',
      type: 'checkout.session.completed',
      customer_email: testEmail,
      plan_id: 'starter'
    })
  });
  assert.strictEqual(whRes.status, 200);
  const whData = await whRes.json();
  assert.strictEqual(whData.upgraded_user.plan_id, 'starter');
  assert.strictEqual(whData.upgraded_user.sku_limit, 100);
  console.log(`   ✓ Verified Payment Webhook upgraded ${testEmail} from Free (3 SKUs) -> Starter (100 SKUs)`);

  console.log('4. Testing Programmatic SEO Free Micro-Tools, Legal Shield & XML Sitemap...');
  const fs = require('node:fs');
  const path = require('node:path');
  const registry = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', 'public', 'data', 'tools-registry.json'), 'utf-8')
  );
  assert.ok(Array.isArray(registry.tools) && registry.tools.length >= 3, 'Expected at least 3 micro-tools in registry');

  const sitemapRes = await fetch(`${BASE}/sitemap.xml`);
  assert.strictEqual(sitemapRes.status, 200, 'Expected 200 OK for /sitemap.xml');
  const sitemapXml = await sitemapRes.text();

  const homeRes = await fetch(`${BASE}/`);
  assert.strictEqual(homeRes.status, 200, 'Expected 200 OK for /');
  const homeHtml = await homeRes.text();
  assert.ok(homeHtml.includes('property="og:image"'), 'Expected og:image on /');
  assert.ok(homeHtml.includes('rel="canonical"'), 'Expected canonical link on /');
  assert.ok(homeHtml.includes('name="twitter:card"'), 'Expected twitter:card on /');

  const ogImgRes = await fetch(`${BASE}/og-card.png`);
  assert.strictEqual(ogImgRes.status, 200, 'Expected 200 OK for /og-card.png');
  assert.ok((ogImgRes.headers.get('content-type') || '').includes('image/png'), 'Expected image/png for /og-card.png');

  for (const tool of registry.tools) {
    const toolPath = `/tools/${tool.slug}`;
    const r = await fetch(`${BASE}${toolPath}`);
    assert.strictEqual(r.status, 200, `Expected 200 OK for ${toolPath}`);
    const html = await r.text();
    assert.ok(html.includes(tool.headline), `Expected headline on ${toolPath}`);
    assert.ok(html.includes('application/ld+json'), `Expected JSON-LD on ${toolPath}`);
    assert.ok(html.includes('FAQPage'), `Expected FAQPage schema on ${toolPath}`);
    assert.ok(html.includes('property="og:title"'), `Expected og:title on ${toolPath}`);
    assert.ok(html.includes('rel="canonical"'), `Expected canonical link on ${toolPath}`);
    assert.ok(html.includes('/legal'), `Expected /legal link on ${toolPath}`);
    assert.ok(sitemapXml.includes(toolPath), `Expected ${toolPath} in /sitemap.xml`);
    assert.ok(homeHtml.includes(toolPath), `Expected ${toolPath} linked from / landing page`);
  }

  const passRes = await fetch(`${BASE}/p/SKU-MW-204`);
  assert.strictEqual(passRes.status, 200, 'Expected 200 OK for /p/SKU-MW-204');
  const passHtml = await passRes.text();
  assert.ok(passHtml.includes('property="og:title"'), 'Expected og:title on /p/:sku');
  assert.ok(passHtml.includes('rel="canonical"'), 'Expected canonical link on /p/:sku');

  for (const pathUrl of ['/legal', '/robots.txt']) {
    const r = await fetch(`${BASE}${pathUrl}`);
    assert.strictEqual(r.status, 200, `Expected 200 OK for ${pathUrl}`);
  }
  console.log(`   ✓ Verified all ${registry.tools.length} SEO Micro-Tool pages, OG cards, FAQPage schema, /legal, and /sitemap.xml`);

  console.log('All production SaaS checks passed!');
}

runTests().catch(err => {
  console.error(err);
  process.exit(1);
});
