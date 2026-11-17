const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'veripass.db');
const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');

const PLAN_CONFIG = {
  free: {
    id: 'free',
    name: 'Free Forever (3 SKUs)',
    sku_limit: 3,
    allow_csv_bulk: false,
    allow_whitelabel: false,
    price_eur: 0
  },
  starter: {
    id: 'starter',
    name: 'Starter Compliance (€19/mo)',
    sku_limit: 100,
    allow_csv_bulk: true,
    allow_whitelabel: false,
    price_eur: 19
  },
  pro: {
    id: 'pro',
    name: 'Growth Pro (€49/mo)',
    sku_limit: 999999,
    allow_csv_bulk: true,
    allow_whitelabel: true,
    price_eur: 49
  }
};

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, originalHash] = stored.split(':');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(originalHash, 'hex'));
}

function createSessionToken(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, userId, expiresAt);
  return token;
}

function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      workspace_name TEXT NOT NULL,
      plan_id TEXT NOT NULL DEFAULT 'free',
      sku_limit INTEGER NOT NULL DEFAULT 3,
      stripe_checkout_url TEXT DEFAULT 'https://buy.stripe.com/test_veripass_starter',
      lemonsqueezy_url TEXT DEFAULT 'https://veripass.lemonsqueezy.com/checkout/buy/starter',
      whitelabel_enabled INTEGER DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS entities (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER DEFAULT 1,
      role TEXT NOT NULL,
      name TEXT NOT NULL,
      contact_person TEXT DEFAULT '',
      street TEXT NOT NULL,
      postal_code TEXT NOT NULL,
      city TEXT NOT NULL,
      country TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT DEFAULT '',
      reg_number TEXT DEFAULT '',
      is_default INTEGER DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER DEFAULT 1,
      sku TEXT UNIQUE NOT NULL,
      gtin TEXT DEFAULT '',
      name TEXT NOT NULL,
      brand_name TEXT NOT NULL,
      category TEXT NOT NULL,
      batch_number TEXT NOT NULL,
      production_date TEXT DEFAULT '',
      origin_country TEXT NOT NULL,
      factory_location TEXT DEFAULT '',
      manufacturer_id INTEGER,
      eu_rp_id INTEGER,
      materials_json TEXT NOT NULL DEFAULT '[]',
      safety_flags_json TEXT NOT NULL DEFAULT '[]',
      safety_text TEXT DEFAULT '',
      care_instructions TEXT DEFAULT '',
      repair_instructions TEXT DEFAULT '',
      packaging_json TEXT NOT NULL DEFAULT '[]',
      sustainability_json TEXT NOT NULL DEFAULT '{}',
      translations_json TEXT NOT NULL DEFAULT '{}',
      compliance_score INTEGER DEFAULT 100,
      status TEXT DEFAULT 'verified',
      scan_count INTEGER DEFAULT 0,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS webhook_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      provider TEXT NOT NULL,
      event_type TEXT NOT NULL,
      customer_email TEXT NOT NULL,
      plan_id TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Ensure user_id columns exist if upgrading from Phase 1 schema
  const entityCols = db.prepare("PRAGMA table_info('entities')").all().map(c => c.name);
  if (!entityCols.includes('user_id')) {
    db.exec('ALTER TABLE entities ADD COLUMN user_id INTEGER DEFAULT 1;');
  }
  const prodCols = db.prepare("PRAGMA table_info('products')").all().map(c => c.name);
  if (!prodCols.includes('user_id')) {
    db.exec('ALTER TABLE products ADD COLUMN user_id INTEGER DEFAULT 1;');
  }
}

function evaluateCompliance(product, manufacturer, euRp) {
  const checks = [];
  const materials = safeJson(product.materials_json, []);
  const packaging = safeJson(product.packaging_json, []);
  const safetyFlags = safeJson(product.safety_flags_json, []);

  const hasTraceability = Boolean(product.sku && product.name && product.batch_number);
  checks.push({
    id: 'traceability',
    label: 'SKU, Model & Batch Traceability (GPSR Art. 9)',
    passed: hasTraceability,
    points: 15,
    hint: 'Requires unique SKU, product name, and batch/serial number.'
  });

  const hasMfg = Boolean(manufacturer && manufacturer.name && manufacturer.street && manufacturer.email);
  checks.push({
    id: 'manufacturer',
    label: 'Manufacturer Postal & Electronic Address (GPSR Art. 19a)',
    passed: hasMfg,
    points: 20,
    hint: 'Must display legal name, physical address, and electronic contact.'
  });

  const hasEuRp = Boolean(euRp && euRp.name && euRp.street && euRp.email && euRp.country);
  checks.push({
    id: 'eu_rp',
    label: 'EU Responsible Person Entity in Union (GPSR Art. 16)',
    passed: hasEuRp,
    points: 20,
    hint: 'Non-EU and EU distance sellers must designate an EU-based economic operator.'
  });

  const totalPct = materials.reduce((sum, m) => sum + (Number(m.percentage) || 0), 0);
  const hasMaterials = materials.length > 0 && totalPct >= 95 && totalPct <= 100;
  checks.push({
    id: 'materials',
    label: 'ESPR Material Composition Breakdown (95–100%)',
    passed: hasMaterials,
    points: 15,
    hint: 'Declare primary material components, percentages, and country of origin.'
  });

  const hasSafety = Boolean((product.safety_text && product.safety_text.trim().length >= 10) || safetyFlags.length > 0);
  checks.push({
    id: 'safety',
    label: 'Safety Warnings & Pictograms (GPSR Art. 19d)',
    passed: hasSafety,
    points: 15,
    hint: 'Include applicable safety warnings, age suitability, or CE/standard markings.'
  });

  const hasPackaging = packaging.length > 0 && packaging.every(p => p.material_code && p.disposal_bin);
  checks.push({
    id: 'packaging',
    label: 'Packaging Material Codes (FR Triman / IT CONAI / PPWR)',
    passed: hasPackaging,
    points: 10,
    hint: 'Specify ISO/EU packaging code (e.g., PAP 21, GL 72) and sorting bin.'
  });

  const hasCare = Boolean(product.care_instructions && product.care_instructions.trim().length >= 8);
  checks.push({
    id: 'care',
    label: 'Care, Repair & End-of-Life Circularity Guide (ESPR)',
    passed: hasCare,
    points: 5,
    hint: 'Provide care, maintenance, or end-of-life recycling instructions.'
  });

  const score = checks.reduce((sum, c) => sum + (c.passed ? c.points : 0), 0);
  const status = score === 100 ? 'verified' : score >= 70 ? 'incomplete' : 'draft';

  return { score, status, checks };
}

function safeJson(str, fallback) {
  if (!str) return fallback;
  if (typeof str === 'object') return str;
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

function seedUsersAndStarterWorkspace() {
  const userCount = db.prepare('SELECT COUNT(*) as c FROM users').get().c;
  if (userCount === 0) {
    const insertUser = db.prepare(`
      INSERT INTO users (email, password_hash, workspace_name, plan_id, sku_limit, stripe_checkout_url, lemonsqueezy_url)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);

    // User 1: Paid Starter Demo Merchant (owns the 5 initial seeded SKUs)
    insertUser.run(
      'demo@ateliernordic.eu',
      hashPassword('veripass123'),
      'Atelier Nordic & Co.',
      'starter',
      100,
      'https://buy.stripe.com/test_veripass_starter',
      'https://veripass.lemonsqueezy.com/checkout/buy/starter'
    );

    // User 2: Free-Tier Maker Account (with 3 SKUs already at the Free limit so the owner can test the paywall!)
    const freeUserId = insertUser.run(
      'free@indiemaker.shop',
      hashPassword('veripass123'),
      'Indie Maker Studio (Free Plan)',
      'free',
      3,
      'https://buy.stripe.com/test_veripass_starter',
      'https://veripass.lemonsqueezy.com/checkout/buy/starter'
    ).lastInsertRowid;

    // Seed entities and 3 SKUs for the Free-Tier test account
    const mfgFree = db.prepare(`
      INSERT INTO entities (user_id, role, name, contact_person, street, postal_code, city, country, email, is_default)
      VALUES (?, 'manufacturer', 'Indie Maker Workshop LLC', 'Alex Rivera', '88 Artisan Way', '97204', 'Portland, OR', 'United States', 'hello@indiemaker.shop', 1)
    `).run(freeUserId).lastInsertRowid;

    const rpFree = db.prepare(`
      INSERT INTO entities (user_id, role, name, contact_person, street, postal_code, city, country, email, is_default)
      VALUES (?, 'eu_rp', 'EaseCert Atlantic Compliance Ltd.', 'Liam O’Connor', '22 Harcourt Street', 'D02 H364', 'Dublin', 'Ireland (EU)', 'eu-rp@easecert.ie', 1)
    `).run(freeUserId).lastInsertRowid;

    const insertProd = db.prepare(`
      INSERT OR IGNORE INTO products (
        user_id, sku, gtin, name, brand_name, category, batch_number, production_date,
        origin_country, factory_location, manufacturer_id, eu_rp_id,
        materials_json, safety_flags_json, safety_text, care_instructions,
        repair_instructions, packaging_json, sustainability_json, compliance_score, status, scan_count
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 100, 'verified', ?)
    `);

    [
      ['SKU-FREE-01', 'Hand-Poured Cedarwood Soy Candle', 'Home & Candles', 24],
      ['SKU-FREE-02', 'Botanical Lavender Linen Mist (100 ml)', 'Home & Candles', 19],
      ['SKU-FREE-03', 'Organic Hemp Macramé Plant Hanger', 'Crafts & Toys', 11]
    ].forEach(([sku, name, cat, scans], i) => {
      insertProd.run(
        freeUserId,
        sku,
        `0071829304910${i}`,
        name,
        'Indie Maker Studio',
        cat,
        `BATCH-2026-F${i + 1}`,
        '2026-11-10',
        'United States',
        'Portland Studio, OR, US',
        mfgFree,
        rpFree,
        JSON.stringify([{ name: '100% Certified Natural Material', percentage: 100, origin_country: 'United States', certified: true, cert_name: 'GPSR Verified' }]),
        JSON.stringify(['reach_compliant']),
        'Complies with EU General Product Safety Regulation (EU) 2023/988 Article 19.',
        'Keep away from open flames and direct moisture.',
        'Reusable glass/fiber vessel.',
        JSON.stringify([{ component: 'Recycled Kraft Box', material_code: 'PAP 21', disposal_bin: 'Paper Bin', triman_rule: 'FR Triman: Bac Papier' }]),
        JSON.stringify({ carbon_footprint_kg: '1.2 kg CO2e', recyclability_pct: 96 }),
        scans
      );
    });
  }
}

initSchema();
seedUsersAndStarterWorkspace();

module.exports = {
  db,
  PLAN_CONFIG,
  hashPassword,
  verifyPassword,
  createSessionToken,
  evaluateCompliance,
  safeJson
};
