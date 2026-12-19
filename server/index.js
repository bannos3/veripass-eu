const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { URL } = require('node:url');
const QRCode = require('qrcode');
const {
  db,
  PLAN_CONFIG,
  hashPassword,
  verifyPassword,
  createSessionToken,
  evaluateCompliance,
  safeJson
} = require('./db');

const PORT = process.env.PORT || 4173;
const IS_PROD = process.env.NODE_ENV === 'production';
const WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || process.env.WEBHOOK_SECRET || '';
const STRIPE_STARTER_URL = (process.env.STRIPE_STARTER_URL || '').trim();
const STRIPE_PRO_URL = (process.env.STRIPE_PRO_URL || '').trim();
const DEMO_QUICK_SWITCH_EMAILS = new Set(['demo@ateliernordic.eu', 'free@indiemaker.shop']);
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

function timingSafeHexEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

function verifyWebhookSignature(req, rawBody, secret) {
  if (!secret) return false;
  const stripeSig = req.headers['stripe-signature'];
  if (stripeSig) {
    // Official Stripe signature format: "t=<unix_ts>,v1=<hex_hmac_of_t.rawBody>"
    const parts = String(stripeSig).split(',').reduce((acc, kv) => {
      const idx = kv.indexOf('=');
      if (idx > 0) {
        const k = kv.slice(0, idx).trim();
        const v = kv.slice(idx + 1).trim();
        if (!acc[k]) acc[k] = [];
        acc[k].push(v);
      }
      return acc;
    }, {});
    const timestamp = parts.t && parts.t[0];
    const v1Sigs = parts.v1 || [];
    if (!timestamp || v1Sigs.length === 0) return false;
    const ageSec = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));
    if (!Number.isFinite(ageSec) || ageSec > 300) return false;
    const expected = crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
    return v1Sigs.some(sig => timingSafeHexEqual(sig, expected));
  }

  const genericSig = req.headers['x-signature'];
  if (genericSig) {
    const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
    return timingSafeHexEqual(String(genericSig).trim(), expected);
  }
  return false;
}

function appendPrefilledEmail(checkoutUrl, email) {
  if (!checkoutUrl || !email) return checkoutUrl;
  try {
    const u = new URL(checkoutUrl);
    if (!u.searchParams.has('prefilled_email')) {
      u.searchParams.set('prefilled_email', email);
    }
    return u.toString();
  } catch {
    return checkoutUrl;
  }
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function getAuthenticatedUser(req) {
  let token = '';
  const authHeader = req.headers['authorization'] || '';
  if (authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
  } else if (req.headers.cookie) {
    const match = req.headers.cookie.match(/vp_session=([a-f0-9]+)/);
    if (match) token = match[1];
  }

  if (token) {
    const session = db.prepare('SELECT * FROM sessions WHERE token = ?').get(token);
    if (session && new Date(session.expires_at) > new Date()) {
      const user = db.prepare('SELECT id, email, workspace_name, plan_id, sku_limit, stripe_checkout_url, lemonsqueezy_url, whitelabel_enabled, created_at FROM users WHERE id = ?').get(session.user_id);
      if (user) return { user, isAuthenticated: true, token };
    }
  }

  // Fallback to default Demo Starter workspace (user_id = 1) when browsing anonymously
  const demoUser = db.prepare('SELECT id, email, workspace_name, plan_id, sku_limit, stripe_checkout_url, lemonsqueezy_url, whitelabel_enabled, created_at FROM users WHERE id = 1').get();
  return { user: demoUser, isAuthenticated: false, token: null };
}

function getEntitiesMap(userId = null) {
  const rows = userId
    ? db.prepare('SELECT * FROM entities WHERE user_id = ? ORDER BY is_default DESC, id ASC').all(userId)
    : db.prepare('SELECT * FROM entities ORDER BY is_default DESC, id ASC').all();
  const byId = {};
  rows.forEach(r => { byId[r.id] = r; });
  return { rows, byId };
}

async function generateQrSvg(url, darkColor = '#141413', lightColor = '#FFFFFF') {
  return QRCode.toString(url, {
    type: 'svg',
    margin: 1,
    width: 220,
    errorCorrectionLevel: 'M',
    color: {
      dark: darkColor,
      light: lightColor
    }
  });
}

async function hydrateProduct(row, entitiesById, baseUrl) {
  if (!row) return null;
  const manufacturer = entitiesById[row.manufacturer_id] || null;
  const eu_rp = entitiesById[row.eu_rp_id] || null;
  const compliance = evaluateCompliance(row, manufacturer, eu_rp);

  if (row.compliance_score !== compliance.score || row.status !== compliance.status) {
    db.prepare('UPDATE products SET compliance_score = ?, status = ? WHERE id = ?')
      .run(compliance.score, compliance.status, row.id);
    row.compliance_score = compliance.score;
    row.status = compliance.status;
  }

  const passportUrl = `${baseUrl}/p/${encodeURIComponent(row.sku)}`;
  const qr_svg = await generateQrSvg(passportUrl);

  return {
    ...row,
    materials: safeJson(row.materials_json, []),
    safety_flags: safeJson(row.safety_flags_json, []),
    packaging: safeJson(row.packaging_json, []),
    sustainability: safeJson(row.sustainability_json, {}),
    translations: safeJson(row.translations_json, {}),
    manufacturer,
    eu_rp,
    compliance,
    passport_url: passportUrl,
    qr_svg
  };
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > 5 * 1024 * 1024) {
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      if (!body) return resolve({ __raw: '' });
      try {
        const parsed = JSON.parse(body);
        parsed.__raw = body;
        resolve(parsed);
      } catch {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(JSON.stringify(payload));
}

function loadToolsRegistry() {
  const registryPath = path.join(PUBLIC_DIR, 'data', 'tools-registry.json');
  try {
    const parsed = JSON.parse(fs.readFileSync(registryPath, 'utf-8'));
    return Array.isArray(parsed.tools) ? parsed.tools : [];
  } catch {
    return [];
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildSocialMetaTags({ title, description, url, imageUrl, type = 'website' }) {
  const t = escapeHtml(title);
  const d = escapeHtml(description);
  const u = escapeHtml(url);
  const img = escapeHtml(imageUrl);
  return [
    `<link rel="canonical" href="${u}" />`,
    `<meta property="og:site_name" content="VeriPass EU" />`,
    `<meta property="og:type" content="${escapeHtml(type)}" />`,
    `<meta property="og:title" content="${t}" />`,
    `<meta property="og:description" content="${d}" />`,
    `<meta property="og:url" content="${u}" />`,
    `<meta property="og:image" content="${img}" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${t}" />`,
    `<meta name="twitter:description" content="${d}" />`,
    `<meta name="twitter:image" content="${img}" />`
  ].join('\n  ');
}

function renderLandingToolsHtml(tools) {
  return tools.map(t => `
          <a href="/tools/${encodeURIComponent(t.slug)}" class="card" style="text-decoration:none; color:inherit; display:flex; flex-direction:column; justify-content:space-between; padding:1rem 1.15rem; transition:border-color 140ms ease;">
            <div>
              <div class="facts-kicker" style="color:var(--brand-emerald); font-weight:700; margin-bottom:0.35rem;">FREE GENERATOR</div>
              <h4 style="font-family:var(--font-display); font-size:1rem; font-weight:700; margin:0 0 0.35rem; color:var(--text-primary);">${escapeHtml(t.tab_label || t.headline)}</h4>
              <p style="font-size:0.82rem; color:var(--text-secondary); margin:0 0 0.75rem; line-height:1.45;">${escapeHtml(t.subtitle)}</p>
            </div>
            <span style="font-size:0.8rem; font-weight:600; color:var(--brand-emerald);">Open Free Tool →</span>
          </a>`).join('\n');
}

const server = http.createServer(async (req, res) => {
  try {
    const host = req.headers.host || `localhost:${PORT}`;
    const protocol = req.headers['x-forwarded-proto'] || 'http';
    const baseUrl = `${protocol}://${host}`;
    const parsedUrl = new URL(req.url, baseUrl);
    const pathname = parsedUrl.pathname;

    const { user: currentUser, isAuthenticated, token: currentToken } = getAuthenticatedUser(req);

    // --- SEO SITEMAP & ROBOTS ---
    if (pathname === '/robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end(`User-agent: *\nAllow: /\nSitemap: ${baseUrl}/sitemap.xml\n`);
    }

    if (pathname === '/sitemap.xml') {
      const publicSkus = db.prepare('SELECT sku, updated_at FROM products LIMIT 100').all();
      const registeredTools = loadToolsRegistry();
      const toolUrls = registeredTools.length > 0
        ? registeredTools.map(t => `${baseUrl}/tools/${encodeURIComponent(t.slug)}`)
        : [
          `${baseUrl}/tools/etsy-eu-gpsr-safety-generator`,
          `${baseUrl}/tools/shopify-digital-product-passport-qr`,
          `${baseUrl}/tools/candle-en15494-clp-label-generator`
        ];
      const urls = [
        `${baseUrl}/`,
        ...toolUrls,
        `${baseUrl}/legal`,
        ...publicSkus.map(s => `${baseUrl}/p/${encodeURIComponent(s.sku)}`)
      ];
      const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
        urls.map(u => `  <url><loc>${u}</loc></url>`).join('\n') +
        `\n</urlset>`;
      res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
      return res.end(xml);
    }

    // --- AUTHENTICATION ENDPOINTS ---
    if (pathname === '/api/auth/register' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const email = (body.email || '').trim().toLowerCase();
      const password = body.password || '';
      const workspaceName = (body.workspace_name || 'My Brand Studio').trim();

      if (!email || !email.includes('@') || password.length < 6) {
        return sendJson(res, 400, { error: 'Provide a valid email and a password of at least 6 characters.' });
      }

      const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
      if (existing) {
        return sendJson(res, 400, { error: 'An account with this email already exists. Please sign in.' });
      }

      const info = db.prepare(`
        INSERT INTO users (email, password_hash, workspace_name, plan_id, sku_limit)
        VALUES (?, ?, ?, 'free', 3)
      `).run(email, hashPassword(password), workspaceName);

      const newUserId = info.lastInsertRowid;

      // Seed starter Manufacturer & EU Responsible Person templates for this new merchant
      const mfgId = db.prepare(`
        INSERT INTO entities (user_id, role, name, contact_person, street, postal_code, city, country, email, is_default)
        VALUES (?, 'manufacturer', ?, 'Compliance Officer', '100 Maker Street', '10001', 'New York / London', 'United States / UK', ?, 1)
      `).run(newUserId, workspaceName, email).lastInsertRowid;

      const rpId = db.prepare(`
        INSERT INTO entities (user_id, role, name, contact_person, street, postal_code, city, country, email, is_default)
        VALUES (?, 'eu_rp', 'EuVerify Compliance Services GmbH', 'Article 16 Desk', 'Friedrichstraße 114A', '10117', 'Berlin', 'Germany (DE)', 'gpsr-desk@euverify-rp.de', 1)
      `).run(newUserId).lastInsertRowid;

      // Seed 1 sample SKU so their workspace has an immediate example
      const sampleSku = `SKU-${newUserId}01`;
      db.prepare(`
        INSERT INTO products (
          user_id, sku, gtin, name, brand_name, category, batch_number, production_date,
          origin_country, factory_location, manufacturer_id, eu_rp_id,
          materials_json, safety_flags_json, safety_text, care_instructions,
          repair_instructions, packaging_json, sustainability_json, compliance_score, status, scan_count
        ) VALUES (?, ?, '05600000000101', 'Sample EU Compliant Product', ?, 'Apparel & Textiles', 'BATCH-2026-01', '2026-11-16', 'Portugal', 'Partner Studio', ?, ?, ?, '["reach_compliant"]', 'Complies with EU Regulation (EU) 2023/988 (GPSR) Article 19.', 'Follow standard care label.', 'Contact brand for repair kit.', ?, '{"carbon_footprint_kg":"2.4 kg CO2e","recyclability_pct":95}', 100, 'verified', 1)
      `).run(
        newUserId,
        sampleSku,
        workspaceName,
        mfgId,
        rpId,
        JSON.stringify([{ name: '100% Certified Organic Cotton', percentage: 100, origin_country: 'Portugal', certified: true, cert_name: 'GOTS Certified' }]),
        JSON.stringify([{ component: 'Unit Packaging Box', material_code: 'PAP 21', disposal_bin: 'Paper Recycling Bin', triman_rule: 'FR Triman: Bac Papier' }])
      );

      const sessionToken = createSessionToken(newUserId);
      const secureFlag = protocol === 'https' ? '; Secure' : '';
      const user = db.prepare('SELECT id, email, workspace_name, plan_id, sku_limit, stripe_checkout_url, lemonsqueezy_url FROM users WHERE id = ?').get(newUserId);
      return sendJson(res, 201, { token: sessionToken, user }, {
        'Set-Cookie': `vp_session=${sessionToken}; Path=/; HttpOnly; SameSite=Lax${secureFlag}; Max-Age=2592000`
      });
    }

    if (pathname === '/api/auth/login' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const secureFlag = protocol === 'https' ? '; Secure' : '';

      // 1-click preset demo switcher is disabled in production and restricted to built-in demo accounts in dev
      if (body.quick_switch_email) {
        if (IS_PROD) {
          return sendJson(res, 403, { error: 'Quick account switching is disabled in production. Sign in with your email and password.' });
        }
        const quickEmail = String(body.quick_switch_email).trim().toLowerCase();
        if (!DEMO_QUICK_SWITCH_EMAILS.has(quickEmail)) {
          return sendJson(res, 403, { error: 'Quick switching is limited to built-in demo accounts.' });
        }
        const target = db.prepare('SELECT * FROM users WHERE email = ?').get(quickEmail);
        if (target) {
          const sessionToken = createSessionToken(target.id);
          return sendJson(res, 200, {
            token: sessionToken,
            user: {
              id: target.id,
              email: target.email,
              workspace_name: target.workspace_name,
              plan_id: target.plan_id,
              sku_limit: target.sku_limit
            }
          }, {
            'Set-Cookie': `vp_session=${sessionToken}; Path=/; HttpOnly; SameSite=Lax${secureFlag}; Max-Age=2592000`
          });
        }
      }

      const email = (body.email || '').trim().toLowerCase();
      const password = body.password || '';
      const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
      if (!row || !verifyPassword(password, row.password_hash)) {
        return sendJson(res, 401, { error: 'Invalid email or password.' });
      }

      const sessionToken = createSessionToken(row.id);
      return sendJson(res, 200, {
        token: sessionToken,
        user: {
          id: row.id,
          email: row.email,
          workspace_name: row.workspace_name,
          plan_id: row.plan_id,
          sku_limit: row.sku_limit
        }
      }, {
        'Set-Cookie': `vp_session=${sessionToken}; Path=/; HttpOnly; SameSite=Lax${secureFlag}; Max-Age=2592000`
      });
    }

    if (pathname === '/api/auth/logout' && req.method === 'POST') {
      if (currentToken) {
        db.prepare('DELETE FROM sessions WHERE token = ?').run(currentToken);
      }
      return sendJson(res, 200, { ok: true }, {
        'Set-Cookie': 'vp_session=; Path=/; HttpOnly; Max-Age=0'
      });
    }

    // --- STRIPE PAYMENT WEBHOOK ---
    if (pathname === '/api/webhooks/payment' && req.method === 'POST') {
      const body = await readJsonBody(req);

      if (IS_PROD) {
        if (body.simulated) {
          return sendJson(res, 403, { error: 'Simulated webhooks are disabled in production.' });
        }
        if (!WEBHOOK_SECRET) {
          return sendJson(res, 503, { error: 'STRIPE_WEBHOOK_SECRET is not configured on the server.' });
        }
        if (!verifyWebhookSignature(req, body.__raw || '', WEBHOOK_SECRET)) {
          return sendJson(res, 401, { error: 'Invalid webhook signature' });
        }
      } else if (WEBHOOK_SECRET && !body.simulated) {
        if (!verifyWebhookSignature(req, body.__raw || '', WEBHOOK_SECRET)) {
          return sendJson(res, 401, { error: 'Invalid webhook signature' });
        }
      }

      // Normalize Stripe (checkout.session.completed) and generic payment events
      const sessionObj = (body.data && body.data.object) || {};
      const provider = body.provider || (body.data && body.data.object ? 'stripe' : 'lemonsqueezy');
      const eventType = body.type || (body.meta && body.meta.event_name) || 'checkout.session.completed';
      const customerEmail = String(
        body.customer_email ||
        (sessionObj.customer_details && sessionObj.customer_details.email) ||
        sessionObj.customer_email ||
        (body.data && body.data.attributes && body.data.attributes.user_email) ||
        (!IS_PROD ? currentUser.email : '')
      ).trim().toLowerCase();

      if (!customerEmail) {
        return sendJson(res, 400, { error: 'Webhook payload missing customer email.' });
      }

      const explicitPlan = body.plan_id || (sessionObj.metadata && sessionObj.metadata.plan_id);
      const amountTotal = Number(sessionObj.amount_total || 0);
      const targetPlanId = explicitPlan === 'pro' || amountTotal >= 4000 ? 'pro' : 'starter';
      const planInfo = PLAN_CONFIG[targetPlanId] || PLAN_CONFIG.starter;

      db.prepare('UPDATE users SET plan_id = ?, sku_limit = ? WHERE email = ?')
        .run(planInfo.id, planInfo.sku_limit, customerEmail);

      db.prepare(`
        INSERT INTO webhook_logs (provider, event_type, customer_email, plan_id, payload_json)
        VALUES (?, ?, ?, ?, ?)
      `).run(provider, eventType, customerEmail, planInfo.id, JSON.stringify({ provider, eventType, customerEmail, plan: planInfo.id }));

      const updatedUser = db.prepare('SELECT id, email, workspace_name, plan_id, sku_limit FROM users WHERE email = ?').get(customerEmail);
      return sendJson(res, 200, {
        received: true,
        upgraded_user: updatedUser,
        plan: planInfo
      });
    }

    // --- BOOTSTRAP DATA FOR CURRENT USER WORKSPACE ---
    if (pathname === '/api/bootstrap' && req.method === 'GET') {
      const { rows: entities, byId: entitiesById } = getEntitiesMap(currentUser.id);
      const allEntitiesById = getEntitiesMap(null).byId;
      const productRows = db.prepare('SELECT * FROM products WHERE user_id = ? ORDER BY id ASC').all(currentUser.id);
      const products = [];
      for (const p of productRows) {
        products.push(await hydrateProduct(p, allEntitiesById, baseUrl));
      }

      const verifiedCount = products.filter(p => p.compliance_score === 100).length;
      const avgScore = products.length
        ? Math.round(products.reduce((acc, p) => acc + p.compliance_score, 0) / products.length)
        : 100;
      const totalScans = products.reduce((acc, p) => acc + (p.scan_count || 0), 0);

      const planMeta = PLAN_CONFIG[currentUser.plan_id] || PLAN_CONFIG.free;
      const recentWebhooks = IS_PROD
        ? (isAuthenticated
          ? db.prepare('SELECT id, provider, event_type, customer_email, plan_id, created_at FROM webhook_logs WHERE customer_email = ? ORDER BY id DESC LIMIT 5').all(currentUser.email)
          : [])
        : db.prepare('SELECT id, provider, event_type, customer_email, plan_id, created_at FROM webhook_logs ORDER BY id DESC LIMIT 5').all();

      const rawStarterUrl = STRIPE_STARTER_URL || currentUser.stripe_checkout_url;
      const rawProUrl = STRIPE_PRO_URL || currentUser.lemonsqueezy_url || rawStarterUrl;
      const prefillEmail = isAuthenticated ? currentUser.email : '';
      const seoTools = loadToolsRegistry().map(t => ({ slug: t.slug, tab_label: t.tab_label || t.slug, headline: t.headline }));

      return sendJson(res, 200, {
        user: {
          ...currentUser,
          is_authenticated: isAuthenticated,
          plan_name: planMeta.name,
          allow_csv_bulk: planMeta.allow_csv_bulk
        },
        settings: {
          is_production: IS_PROD,
          workspace_name: currentUser.workspace_name,
          plan_tier: planMeta.name,
          plan_id: currentUser.plan_id,
          sku_limit: currentUser.sku_limit,
          stripe_checkout_url: appendPrefilledEmail(rawStarterUrl, prefillEmail),
          stripe_pro_url: appendPrefilledEmail(rawProUrl, prefillEmail),
          lemonsqueezy_url: appendPrefilledEmail(rawProUrl, prefillEmail),
          stripe_configured: Boolean(STRIPE_STARTER_URL)
        },
        seo_tools: seoTools,
        entities,
        products,
        webhook_logs: recentWebhooks,
        stats: {
          total_skus: products.length,
          sku_limit: currentUser.sku_limit,
          verified_skus: verifiedCount,
          avg_score: avgScore,
          total_scans: totalScans
        }
      });
    }

    // --- PUBLIC PRODUCT PASSPORT LOOKUP (Accessible to shoppers/customs regardless of user session) ---
    if (pathname.startsWith('/api/products/') && req.method === 'GET') {
      const sku = decodeURIComponent(pathname.replace('/api/products/', ''));
      const row = db.prepare('SELECT * FROM products WHERE sku = ?').get(sku);
      if (!row) return sendJson(res, 404, { error: 'Product passport not found' });

      if (parsedUrl.searchParams.get('scan') === '1') {
        db.prepare('UPDATE products SET scan_count = scan_count + 1 WHERE id = ?').run(row.id);
        row.scan_count += 1;
      }

      const { byId } = getEntitiesMap(null);
      const hydrated = await hydrateProduct(row, byId, baseUrl);
      const owner = db.prepare('SELECT plan_id, whitelabel_enabled FROM users WHERE id = ?').get(row.user_id);
      hydrated.owner_whitelabel = Boolean(owner && owner.plan_id === 'pro' && owner.whitelabel_enabled);
      return sendJson(res, 200, hydrated);
    }

    // --- CREATE PRODUCT (Enforces Plan SKU Limit!) ---
    if (pathname === '/api/products' && req.method === 'POST') {
      const currentCount = db.prepare('SELECT COUNT(*) as c FROM products WHERE user_id = ?').get(currentUser.id).c;
      if (currentCount >= currentUser.sku_limit) {
        return sendJson(res, 402, {
          code: 'PLAN_LIMIT_REACHED',
          upgrade_needed: true,
          current_plan: currentUser.plan_id,
          sku_limit: currentUser.sku_limit,
          error: `Your ${PLAN_CONFIG[currentUser.plan_id]?.name || 'Free'} plan is capped at ${currentUser.sku_limit} SKUs (${currentCount}/${currentUser.sku_limit} used). Upgrade to Starter (€19/mo) to unlock 100 SKUs and Bulk CSV Import.`
        });
      }

      const body = await readJsonBody(req);
      const sku = (body.sku || `SKU-${Date.now().toString().slice(-4)}`).trim().toUpperCase();
      const existing = db.prepare('SELECT id FROM products WHERE sku = ?').get(sku);
      if (existing) {
        return sendJson(res, 400, { error: `SKU "${sku}" already exists. Use a unique SKU code.` });
      }

      const { byId } = getEntitiesMap(null);
      const mfgId = Number(body.manufacturer_id) || 0;
      const rpId = Number(body.eu_rp_id) || 0;

      const tempRow = {
        sku,
        gtin: body.gtin || '',
        name: body.name || 'Untitled Product',
        brand_name: body.brand_name || currentUser.workspace_name,
        category: body.category || 'Apparel & Textiles',
        batch_number: body.batch_number || 'BATCH-2026-01',
        production_date: body.production_date || new Date().toISOString().slice(0, 10),
        origin_country: body.origin_country || 'Portugal',
        factory_location: body.factory_location || '',
        manufacturer_id: mfgId,
        eu_rp_id: rpId,
        materials_json: JSON.stringify(body.materials || []),
        safety_flags_json: JSON.stringify(body.safety_flags || []),
        safety_text: body.safety_text || '',
        care_instructions: body.care_instructions || '',
        repair_instructions: body.repair_instructions || '',
        packaging_json: JSON.stringify(body.packaging || []),
        sustainability_json: JSON.stringify(body.sustainability || {}),
        translations_json: JSON.stringify(body.translations || {})
      };

      const comp = evaluateCompliance(tempRow, byId[mfgId], byId[rpId]);

      db.prepare(`
        INSERT INTO products (
          user_id, sku, gtin, name, brand_name, category, batch_number, production_date,
          origin_country, factory_location, manufacturer_id, eu_rp_id,
          materials_json, safety_flags_json, safety_text, care_instructions,
          repair_instructions, packaging_json, sustainability_json, translations_json,
          compliance_score, status, scan_count
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
      `).run(
        currentUser.id,
        tempRow.sku, tempRow.gtin, tempRow.name, tempRow.brand_name, tempRow.category,
        tempRow.batch_number, tempRow.production_date, tempRow.origin_country, tempRow.factory_location,
        tempRow.manufacturer_id, tempRow.eu_rp_id, tempRow.materials_json, tempRow.safety_flags_json,
        tempRow.safety_text, tempRow.care_instructions, tempRow.repair_instructions,
        tempRow.packaging_json, tempRow.sustainability_json, tempRow.translations_json,
        comp.score, comp.status
      );

      const saved = db.prepare('SELECT * FROM products WHERE sku = ?').get(sku);
      return sendJson(res, 201, await hydrateProduct(saved, byId, baseUrl));
    }

    if (pathname.startsWith('/api/products/') && req.method === 'PUT') {
      const targetSku = decodeURIComponent(pathname.replace('/api/products/', ''));
      const existing = db.prepare('SELECT * FROM products WHERE sku = ? AND user_id = ?').get(targetSku, currentUser.id);
      if (!existing) return sendJson(res, 404, { error: 'Product not found in your workspace' });

      const body = await readJsonBody(req);
      const { byId } = getEntitiesMap(null);

      const updated = {
        sku: (body.sku || existing.sku).trim().toUpperCase(),
        gtin: body.gtin !== undefined ? body.gtin : existing.gtin,
        name: body.name !== undefined ? body.name : existing.name,
        brand_name: body.brand_name !== undefined ? body.brand_name : existing.brand_name,
        category: body.category !== undefined ? body.category : existing.category,
        batch_number: body.batch_number !== undefined ? body.batch_number : existing.batch_number,
        production_date: body.production_date !== undefined ? body.production_date : existing.production_date,
        origin_country: body.origin_country !== undefined ? body.origin_country : existing.origin_country,
        factory_location: body.factory_location !== undefined ? body.factory_location : existing.factory_location,
        manufacturer_id: body.manufacturer_id !== undefined ? Number(body.manufacturer_id) : existing.manufacturer_id,
        eu_rp_id: body.eu_rp_id !== undefined ? Number(body.eu_rp_id) : existing.eu_rp_id,
        materials_json: body.materials !== undefined ? JSON.stringify(body.materials) : existing.materials_json,
        safety_flags_json: body.safety_flags !== undefined ? JSON.stringify(body.safety_flags) : existing.safety_flags_json,
        safety_text: body.safety_text !== undefined ? body.safety_text : existing.safety_text,
        care_instructions: body.care_instructions !== undefined ? body.care_instructions : existing.care_instructions,
        repair_instructions: body.repair_instructions !== undefined ? body.repair_instructions : existing.repair_instructions,
        packaging_json: body.packaging !== undefined ? JSON.stringify(body.packaging) : existing.packaging_json,
        sustainability_json: body.sustainability !== undefined ? JSON.stringify(body.sustainability) : existing.sustainability_json,
        translations_json: body.translations !== undefined ? JSON.stringify(body.translations) : existing.translations_json
      };

      const comp = evaluateCompliance(updated, byId[updated.manufacturer_id], byId[updated.eu_rp_id]);

      db.prepare(`
        UPDATE products SET
          sku = ?, gtin = ?, name = ?, brand_name = ?, category = ?,
          batch_number = ?, production_date = ?, origin_country = ?, factory_location = ?,
          manufacturer_id = ?, eu_rp_id = ?, materials_json = ?, safety_flags_json = ?,
          safety_text = ?, care_instructions = ?, repair_instructions = ?,
          packaging_json = ?, sustainability_json = ?, translations_json = ?,
          compliance_score = ?, status = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(
        updated.sku, updated.gtin, updated.name, updated.brand_name, updated.category,
        updated.batch_number, updated.production_date, updated.origin_country, updated.factory_location,
        updated.manufacturer_id, updated.eu_rp_id, updated.materials_json, updated.safety_flags_json,
        updated.safety_text, updated.care_instructions, updated.repair_instructions,
        updated.packaging_json, updated.sustainability_json, updated.translations_json,
        comp.score, comp.status, existing.id
      );

      const saved = db.prepare('SELECT * FROM products WHERE id = ?').get(existing.id);
      return sendJson(res, 200, await hydrateProduct(saved, byId, baseUrl));
    }

    if (pathname.startsWith('/api/products/') && req.method === 'DELETE') {
      const targetSku = decodeURIComponent(pathname.replace('/api/products/', ''));
      db.prepare('DELETE FROM products WHERE sku = ? AND user_id = ?').run(targetSku, currentUser.id);
      return sendJson(res, 200, { deleted: targetSku });
    }

    // --- BULK CSV IMPORT (Gated for Paid Plans) ---
    if (pathname === '/api/bulk-import' && req.method === 'POST') {
      const planMeta = PLAN_CONFIG[currentUser.plan_id] || PLAN_CONFIG.free;
      if (!planMeta.allow_csv_bulk) {
        return sendJson(res, 402, {
          code: 'CSV_BULK_LOCKED',
          upgrade_needed: true,
          current_plan: currentUser.plan_id,
          error: 'Bulk Shopify/Etsy CSV Import is a Starter (€19/mo) & Growth Pro (€49/mo) feature. Upgrade your plan to bulk-import up to 100+ SKUs.'
        });
      }

      const body = await readJsonBody(req);
      const items = Array.isArray(body.items) ? body.items : [];
      const { rows: entities, byId } = getEntitiesMap(currentUser.id);
      const defaultMfg = entities.find(e => e.role === 'manufacturer');
      const defaultRp = entities.find(e => e.role === 'eu_rp');

      let imported = 0;
      for (const item of items) {
        if (!item.sku || !item.name) continue;
        const sku = String(item.sku).trim().toUpperCase();
        const mfgId = Number(item.manufacturer_id) || (defaultMfg ? defaultMfg.id : 0);
        const rpId = Number(item.eu_rp_id) || (defaultRp ? defaultRp.id : 0);
        const materials = item.materials || [
          { name: item.primary_material || 'Organic Cotton / Natural Fiber', percentage: 100, origin_country: item.origin_country || 'Portugal', certified: true, cert_name: 'Standard Verified' }
        ];
        const packaging = item.packaging || [
          { component: 'Unit Packaging Box', material_code: 'PAP 21 (Paperboard)', disposal_bin: 'Paper Recycling Bin', triman_rule: 'FR Triman: Bac Papier' }
        ];
        const rowObj = {
          sku,
          gtin: item.gtin || '',
          name: item.name,
          brand_name: item.brand_name || currentUser.workspace_name,
          category: item.category || 'Apparel & Textiles',
          batch_number: item.batch_number || 'BATCH-2026-CSV',
          production_date: item.production_date || '2026-11-16',
          origin_country: item.origin_country || 'Portugal',
          factory_location: item.factory_location || 'EU Partner Facility',
          manufacturer_id: mfgId,
          eu_rp_id: rpId,
          materials_json: JSON.stringify(materials),
          safety_flags_json: JSON.stringify(['reach_compliant']),
          safety_text: item.safety_text || 'Complies with EU General Product Safety Regulation (EU) 2023/988 Article 19.',
          care_instructions: item.care_instructions || 'Follow standard garment/product care label instructions.',
          repair_instructions: item.repair_instructions || 'Contact manufacturer for spare parts or repair guidance.',
          packaging_json: JSON.stringify(packaging),
          sustainability_json: JSON.stringify({ carbon_footprint_kg: '3.2 kg CO2e', recyclability_pct: 95 }),
          translations_json: JSON.stringify({})
        };
        const comp = evaluateCompliance(rowObj, byId[mfgId], byId[rpId]);
        db.prepare(`
          INSERT OR REPLACE INTO products (
            user_id, sku, gtin, name, brand_name, category, batch_number, production_date,
            origin_country, factory_location, manufacturer_id, eu_rp_id,
            materials_json, safety_flags_json, safety_text, care_instructions,
            repair_instructions, packaging_json, sustainability_json, translations_json,
            compliance_score, status, scan_count
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
        `).run(
          currentUser.id, rowObj.sku, rowObj.gtin, rowObj.name, rowObj.brand_name, rowObj.category,
          rowObj.batch_number, rowObj.production_date, rowObj.origin_country, rowObj.factory_location,
          rowObj.manufacturer_id, rowObj.eu_rp_id, rowObj.materials_json, rowObj.safety_flags_json,
          rowObj.safety_text, rowObj.care_instructions, rowObj.repair_instructions,
          rowObj.packaging_json, rowObj.sustainability_json, rowObj.translations_json,
          comp.score, comp.status
        );
        imported++;
      }
      return sendJson(res, 200, { imported });
    }

    if (pathname === '/api/entities' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const info = db.prepare(`
        INSERT INTO entities (user_id, role, name, contact_person, street, postal_code, city, country, email, phone, reg_number, is_default)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        currentUser.id,
        body.role || 'manufacturer',
        body.name || '',
        body.contact_person || '',
        body.street || '',
        body.postal_code || '',
        body.city || '',
        body.country || '',
        body.email || '',
        body.phone || '',
        body.reg_number || '',
        body.is_default ? 1 : 0
      );
      const created = db.prepare('SELECT * FROM entities WHERE id = ?').get(info.lastInsertRowid);
      return sendJson(res, 201, created);
    }

    if (pathname === '/api/settings' && req.method === 'PUT') {
      const body = await readJsonBody(req);
      const workspaceName = (body.workspace_name || currentUser.workspace_name).trim();

      if (IS_PROD) {
        if (!isAuthenticated) {
          return sendJson(res, 401, { error: 'Sign in to update workspace settings.' });
        }
        if (body.plan_id && body.plan_id !== currentUser.plan_id) {
          return sendJson(res, 403, { error: 'Plan upgrades are processed automatically via Stripe Checkout.' });
        }
        db.prepare('UPDATE users SET workspace_name = ? WHERE id = ?')
          .run(workspaceName, currentUser.id);
        return sendJson(res, 200, { ok: true });
      }

      const stripeUrl = body.stripe_checkout_url || currentUser.stripe_checkout_url;
      const lsUrl = body.lemonsqueezy_url || currentUser.lemonsqueezy_url;
      const planId = body.plan_id && PLAN_CONFIG[body.plan_id] ? body.plan_id : currentUser.plan_id;
      const skuLimit = PLAN_CONFIG[planId].sku_limit;

      db.prepare(`
        UPDATE users SET workspace_name = ?, stripe_checkout_url = ?, lemonsqueezy_url = ?, plan_id = ?, sku_limit = ?
        WHERE id = ?
      `).run(workspaceName, stripeUrl, lsUrl, planId, skuLimit, currentUser.id);

      return sendJson(res, 200, { ok: true });
    }

    if (pathname.startsWith('/api/qr/') && pathname.endsWith('.svg') && req.method === 'GET') {
      const sku = decodeURIComponent(pathname.replace('/api/qr/', '').replace('.svg', ''));
      const passportUrl = `${baseUrl}/p/${encodeURIComponent(sku)}`;
      const svg = await generateQrSvg(passportUrl);
      res.writeHead(200, {
        'Content-Type': 'image/svg+xml',
        'Content-Disposition': `attachment; filename="${sku}-DPP-QR.svg"`
      });
      return res.end(svg);
    }

    // --- PUBLIC CONSUMER PASSPORT ROUTE (/p/:sku) ---
    if (pathname.startsWith('/p/')) {
      const passportHtmlPath = path.join(PUBLIC_DIR, 'passport.html');
      let content = fs.readFileSync(passportHtmlPath, 'utf-8');
      const sku = decodeURIComponent(pathname.replace(/^\/p\//, '').replace(/\/$/, ''));
      const row = sku ? db.prepare('SELECT sku, name, brand_name, category FROM products WHERE sku = ?').get(sku) : null;
      const ogTitle = row
        ? `${row.name} (${row.sku}) — EU Digital Product Passport`
        : 'Digital Product Passport — EU GPSR & ESPR Verified';
      const ogDesc = row
        ? `Verified EU GPSR Article 19 & ESPR Digital Product Passport for ${row.name} by ${row.brand_name}. Scan-ready safety, material origin, and packaging sorting record.`
        : 'Official EU Digital Product Passport (ESPR) and General Product Safety Regulation (EU) 2023/988 Article 19 compliance record.';
      const socialMeta = buildSocialMetaTags({
        title: ogTitle,
        description: ogDesc,
        url: `${baseUrl}/p/${encodeURIComponent(sku || 'SKU-MW-204')}`,
        imageUrl: `${baseUrl}/og-card.png`,
        type: 'article'
      });
      content = content
        .replace(/<title>[\s\S]*?<\/title>/, `<title>${escapeHtml(ogTitle)}</title>`)
        .replace(/<meta name="description" content="[^"]*"\s*\/>/, `<meta name="description" content="${escapeHtml(ogDesc)}" />`)
        .replace('<!--SSR_SOCIAL_META-->', socialMeta);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(content);
    }

    // --- PROGRAMMATIC SEO FREE MICRO-TOOL ROUTES (/tools/:slug) ---
    if (pathname.startsWith('/tools/')) {
      const toolsHtmlPath = path.join(PUBLIC_DIR, 'tools.html');
      let content = fs.readFileSync(toolsHtmlPath, 'utf-8');
      const tools = loadToolsRegistry();
      const slug = decodeURIComponent(pathname.replace(/^\/tools\//, '').replace(/\/$/, ''));
      const cfg = tools.find(t => t.slug === slug) || tools[0];
      if (cfg) {
        const canonicalUrl = `${baseUrl}/tools/${encodeURIComponent(cfg.slug)}`;
        const socialMeta = buildSocialMetaTags({
          title: cfg.title,
          description: cfg.subtitle,
          url: canonicalUrl,
          imageUrl: `${baseUrl}/og-card.png`,
          type: 'website'
        });
        const navHtml = tools.map(t =>
          `<a href="/tools/${encodeURIComponent(t.slug)}" class="nav-tab${t.slug === cfg.slug ? ' active' : ''}" data-slug="${escapeHtml(t.slug)}" style="text-decoration:none;">${escapeHtml(t.tab_label || t.slug)}</a>`
        ).join('\n        ');
        const faqHtml = (cfg.faqs || []).map(f =>
          `<div><strong>${escapeHtml(f.question)}</strong><p style="margin:0.25rem 0 0; color:var(--text-secondary);">${escapeHtml(f.answer)}</p></div>`
        ).join('\n        ');
        const regsHtml = (cfg.regulations || []).map(r =>
          `<li><a href="${escapeHtml(r.source_url)}" target="_blank" rel="noopener noreferrer" style="color:var(--brand-emerald); font-weight:600;">${escapeHtml(r.id)}</a> — ${escapeHtml(r.title)} (${escapeHtml(r.scope)})</li>`
        ).join('\n        ');
        const graph = [
          {
            '@type': 'SoftwareApplication',
            name: cfg.headline,
            description: cfg.subtitle,
            url: canonicalUrl,
            applicationCategory: 'BusinessApplication',
            operatingSystem: 'Web',
            offers: { '@type': 'Offer', price: '0', priceCurrency: 'EUR' }
          }
        ];
        if (Array.isArray(cfg.faqs) && cfg.faqs.length > 0) {
          graph.push({
            '@type': 'FAQPage',
            mainEntity: cfg.faqs.map(f => ({
              '@type': 'Question',
              name: f.question,
              acceptedAnswer: { '@type': 'Answer', text: f.answer }
            }))
          });
        }
        const jsonLd = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c');
        const safeRegistryJson = JSON.stringify(tools).replace(/</g, '\\u003c');

        content = content
          .replace(/<title id="seoPageTitle">[\s\S]*?<\/title>/, `<title id="seoPageTitle">${escapeHtml(cfg.title)}</title>`)
          .replace(/<meta name="description" id="seoMetaDesc" content="[^"]*"\s*\/>/, `<meta name="description" id="seoMetaDesc" content="${escapeHtml(cfg.subtitle)}" />`)
          .replace('<!--SSR_SOCIAL_META-->', socialMeta)
          .replace(/<script id="seoJsonLd" type="application\/ld\+json">[\s\S]*?<\/script>/, `<script id="seoJsonLd" type="application/ld+json">${jsonLd}</script>`)
          .replace('<!--SSR_NAV_TABS-->', navHtml)
          .replace('<!--SSR_KICKER-->', escapeHtml(cfg.kicker))
          .replace('<!--SSR_HEADLINE-->', escapeHtml(cfg.headline))
          .replace('<!--SSR_SUBTITLE-->', escapeHtml(cfg.subtitle))
          .replace('<!--SSR_REGS-->', regsHtml)
          .replace('<!--SSR_FAQS-->', faqHtml)
          .replace('<!--SSR_DISCLAIMER-->', escapeHtml(cfg.legal_disclaimer || 'Generated disclosures are merchant-declared formatting templates for informational use only and do not constitute formal legal advice.'))
          .replace('__TOOLS_REGISTRY_JSON__', safeRegistryJson);
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(content);
    }

    // --- LEGAL TERMS, PRIVACY & LIABILITY SHIELD ROUTE (/legal) ---
    if (pathname === '/legal') {
      const legalHtmlPath = path.join(PUBLIC_DIR, 'legal.html');
      let content = fs.readFileSync(legalHtmlPath, 'utf-8');
      const socialMeta = buildSocialMetaTags({
        title: 'Terms of Service, Privacy Policy & Liability Disclaimer — VeriPass EU',
        description: 'VeriPass EU Terms of Service, GDPR Privacy Policy, and Merchant-Declared EU GPSR & ESPR Compliance Liability Disclaimer.',
        url: `${baseUrl}/legal`,
        imageUrl: `${baseUrl}/og-card.png`
      });
      content = content.replace('<!--SSR_SOCIAL_META-->', socialMeta);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(content);
    }

    // --- SSR HOMEPAGE ROUTE (/) ---
    const renderIndexHtml = () => {
      const registeredTools = loadToolsRegistry();
      const socialMeta = buildSocialMetaTags({
        title: 'VeriPass EU — Digital Product Passport & EU GPSR Compliance Studio',
        description: 'Generate EU GPSR Article 19 disclosures, 5-language Digital Product Passports, and print-ready QR labels for Etsy & Shopify in 5 minutes. Free 3-SKU tier.',
        url: `${baseUrl}/`,
        imageUrl: `${baseUrl}/og-card.png`
      });
      return fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf-8')
        .replace('<!--SSR_SOCIAL_META-->', socialMeta)
        .replace('<!--SSR_LANDING_TOOLS-->', renderLandingToolsHtml(registeredTools));
    };

    if (pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(renderIndexHtml());
    }

    // --- STATIC ASSET SERVING ---
    const filePath = path.join(PUBLIC_DIR, pathname);
    if (!filePath.startsWith(PUBLIC_DIR)) {
      res.writeHead(403);
      return res.end('Forbidden');
    }

    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': contentType });
      return fs.createReadStream(filePath).pipe(res);
    }

    // Fallback to index.html
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(renderIndexHtml());
  } catch (err) {
    console.error('Server error:', err);
    sendJson(res, 500, { error: err.message || 'Internal server error' });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`VeriPass EU Production Server running at http://localhost:${PORT}`);
});
