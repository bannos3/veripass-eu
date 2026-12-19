const state = {
  user: {},
  settings: {},
  entities: [],
  products: [],
  webhook_logs: [],
  stats: {},
  currentView: 'catalog',
  editingSku: null,
  studioMaterials: [],
  studioPackaging: [],
  authMode: 'signup'
};

const INDUSTRY_PRESETS = {
  apparel: {
    category: 'Apparel & Textiles',
    name: 'Organic Cotton Heavyweight Overshirt',
    brand_name: 'Atelier Nordic',
    origin_country: 'Portugal',
    factory_location: 'Barcelos Circular Textile Mill, Braga, PT',
    materials: [
      { name: 'GOTS Certified Organic Ring-Spun Cotton', percentage: 96, origin_country: 'Turkey (Izmir)', certified: true, cert_name: 'GOTS-2026-8810' },
      { name: 'Corozo Nut Natural Buttons', percentage: 4, origin_country: 'Ecuador', certified: true, cert_name: 'Biodegradable Natural Seed' }
    ],
    safety_text: 'Complies with EU Regulation (EU) 2023/988 (GPSR) and EU Textile Regulation 1007/2011. Tested free of REACH Annex XVII restricted aromatic amines and formaldehyde. Keep away from fire.',
    care_instructions: 'Machine wash cold at 30°C on gentle cycle. Line dry in shade. Warm iron if needed.',
    repair_instructions: 'Two spare Corozo buttons stitched to interior care seam. Eligible for free seam repair or store take-back.',
    packaging: [
      { component: 'Swing Tag & String', material_code: 'PAP 21 (Paperboard)', disposal_bin: 'Paper Recycling Bin', triman_rule: 'FR Triman: Bac Papier' },
      { component: 'Compostable Garment Mailer', material_code: 'PLA / EN 13432', disposal_bin: 'Organic / Plastic Sorting', triman_rule: 'IT CONAI: Raccolta Differenziata' }
    ]
  },
  candle: {
    category: 'Home & Candles',
    name: 'Wild Fig & Hinoki Soy Apothecary Candle',
    brand_name: 'Lumen Botanica',
    origin_country: 'United States',
    factory_location: 'Austin Botanical Studio, TX, US',
    materials: [
      { name: '100% Hydrogenated Soybean Wax', percentage: 88, origin_country: 'United States', certified: true, cert_name: 'Non-GMO Biobased' },
      { name: 'IFRA-Compliant Botanical Fragrance Oils', percentage: 9, origin_country: 'France (Grasse)', certified: true, cert_name: 'IFRA 51st Amendment' },
      { name: 'Coreless Braided Cotton Wick', percentage: 3, origin_country: 'Germany', certified: true, cert_name: 'RAL-GZ 041 Lead-Free' }
    ],
    safety_text: 'WARNING (EN 15494 & CLP 1272/2008): Never leave a burning candle unattended. Keep away from children, pets, and flammable objects. Always leave 10 cm between burning candles.',
    care_instructions: 'Trim wick to 5 mm before each burn. Do not burn for more than 4 hours at a time.',
    repair_instructions: 'Clean empty glass vessel with warm water for reuse as storage jar.',
    packaging: [
      { component: 'Amber Glass Jar', material_code: 'GL 72 (Brown Glass)', disposal_bin: 'Glass Recycling Bin', triman_rule: 'FR Triman: Bac Verre' },
      { component: 'Rigid Gift Box', material_code: 'PAP 21 (Paperboard)', disposal_bin: 'Paper Recycling Bin', triman_rule: 'FR Triman: Bac Carton' }
    ]
  },
  cosmetics: {
    category: 'Cosmetics & Skincare',
    name: 'Niacinamide 5% + Ectoin Barrier Cream (50 ml)',
    brand_name: 'Dermaflora Labs',
    origin_country: 'United Kingdom',
    factory_location: 'Brighton ISO 22716 GMP Cleanroom, UK',
    materials: [
      { name: 'Aqua & Organic Aloe Barbadensis Juice', percentage: 75, origin_country: 'Spain', certified: true, cert_name: 'COSMOS Organic' },
      { name: 'Pharmaceutical Grade Niacinamide & Ectoin', percentage: 15, origin_country: 'Germany', certified: true, cert_name: 'Ph. Eur. Grade' },
      { name: 'Shea Butter & Jojoba Esters', percentage: 10, origin_country: 'Ghana / Israel', certified: true, cert_name: 'FairWild Verified' }
    ],
    safety_text: 'Complies with Regulation (EC) No 1223/2009 on Cosmetic Products & EU GPSR. For external use only. Avoid direct eye contact. PAO: 12 Months after opening.',
    care_instructions: 'Store between 10°C and 25°C away from direct sunlight.',
    repair_instructions: 'Unscrew pump actuator from glass bottle before sorting into separate recycling streams.',
    packaging: [
      { component: 'Frosted Glass Airless Bottle', material_code: 'GL 70 (Clear Glass)', disposal_bin: 'Glass Recycling Bin', triman_rule: 'FR Triman: Flacon Verre' },
      { component: 'Outer Folding Carton', material_code: 'PAP 21 (Paperboard)', disposal_bin: 'Paper Recycling Bin', triman_rule: 'IT CONAI: PAP 21 Carta' }
    ]
  }
};

function apiHeaders(extra = {}) {
  const token = localStorage.getItem('vp_token');
  const headers = { 'Content-Type': 'application/json', ...extra };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return headers;
}

function showToast(msg) {
  const el = document.getElementById('toastBanner');
  el.textContent = msg;
  el.style.display = 'block';
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(() => {
    el.style.display = 'none';
  }, 3400);
}

function openPaywallModal(reasonText) {
  if (reasonText) {
    document.getElementById('paywallReasonText').textContent = reasonText;
  }
  document.getElementById('paywallModal').style.display = 'flex';
}

function esc(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function fetchBootstrap() {
  const res = await fetch('/api/bootstrap', { headers: apiHeaders() });
  const data = await res.json();
  state.user = data.user || {};
  state.settings = data.settings || {};
  state.seo_tools = data.seo_tools || [];
  state.entities = data.entities || [];
  state.products = data.products || [];
  state.webhook_logs = data.webhook_logs || [];
  state.stats = data.stats || {};

  renderTopbarAndSettings();
  renderCatalog();
  populateSkuSelects();
  renderEntitiesView();
  renderPrintSheet();

  if (!state.initialViewApplied) {
    state.initialViewApplied = true;
    const params = new URLSearchParams(window.location.search);
    const requestedView = params.get('view');
    if (requestedView && ['catalog', 'studio', 'labels', 'entities', 'landing'].includes(requestedView)) {
      switchView(requestedView);
    } else if (!state.user.is_authenticated && !params.has('demo')) {
      switchView('landing');
    } else {
      switchView('catalog');
    }
  }
}

function switchView(viewName) {
  state.currentView = viewName;
  document.querySelectorAll('.view-panel').forEach(p => {
    p.classList.toggle('active', p.id === `view-${viewName}`);
  });
  document.querySelectorAll('#mainNavTabs .nav-tab').forEach(b => {
    b.classList.toggle('active', b.dataset.view === viewName);
  });
}

function renderTopbarAndSettings() {
  const isAuthed = Boolean(state.user.is_authenticated);
  const wsName = state.settings.workspace_name || 'Atelier Nordic & Co.';
  const planId = state.settings.plan_id || 'starter';
  const planName = state.settings.plan_tier || 'Starter (€19/mo)';
  const skuLimit = state.settings.sku_limit || 100;
  const totalSkus = state.stats.total_skus || 0;

  document.getElementById('topWorkspaceBadge').textContent = isAuthed ? wsName : 'Interactive Demo';
  const topPlan = document.getElementById('topPlanBadge');
  if (isAuthed) {
    topPlan.textContent = `${planName} • ${totalSkus}/${skuLimit > 9000 ? '∞' : skuLimit} SKUs`;
    topPlan.className = planId === 'free' ? 'badge badge-warning' : 'badge badge-verified';
  } else {
    topPlan.textContent = 'Free 3-SKU Tier Available';
    topPlan.className = 'badge badge-verified';
  }

  document.getElementById('catalogKicker').textContent = isAuthed
    ? `WORKSPACE: ${wsName.toUpperCase()} (${state.user.email || 'merchant'}) • PLAN: ${planName.toUpperCase()}`
    : `INTERACTIVE DEMO WORKSPACE (${wsName.toUpperCase()}) • SIGN UP FREE TO SAVE YOUR OWN SKUS`;

  const isProd = Boolean(state.settings.is_production);
  const authBtn = document.getElementById('btnOpenAuthModal');
  if (authBtn) {
    if (isProd) {
      authBtn.textContent = isAuthed ? `Account (${state.user.email})` : 'Sign In / Sign Up';
    } else if (!isAuthed) {
      authBtn.textContent = 'Sign Up / Demo Switcher';
    }
  }
  ['ownerQuickSwitchBox', 'ownerSimulateWebhookBox', 'ownerDevSettingsFields'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = isProd ? 'none' : '';
  });

  document.getElementById('setWorkspaceName').value = wsName;
  document.getElementById('setPlanTier').value = planId;
  const stripeUrl = state.settings.stripe_checkout_url || 'https://buy.stripe.com/test_veripass_starter';
  const stripeProUrl = state.settings.stripe_pro_url || state.settings.lemonsqueezy_url || stripeUrl;
  document.getElementById('setStripeUrl').value = stripeUrl;
  document.getElementById('setLsUrl').value = stripeProUrl;

  document.querySelectorAll('.stripe-checkout-btn').forEach(btn => { btn.href = stripeUrl; });
  document.querySelectorAll('.stripe-pro-btn, .ls-checkout-btn').forEach(btn => { btn.href = stripeProUrl; });

  const seoListEl = document.getElementById('seoToolsSettingsList');
  if (seoListEl && Array.isArray(state.seo_tools) && state.seo_tools.length > 0) {
    seoListEl.innerHTML = state.seo_tools.map((t, idx) => `
      <a href="/tools/${encodeURIComponent(t.slug)}" target="_blank" style="color:var(--brand-emerald); font-weight:600; text-decoration:none;">
        ${idx + 1}. /tools/${esc(t.slug)} (${esc(t.tab_label)}) ↗
      </a>
    `).join('');
  }

  // Render webhook audit log
  const logBox = document.getElementById('webhookLogsBox');
  if (state.webhook_logs.length === 0) {
    logBox.textContent = isProd
      ? 'No billing events recorded for this account yet.'
      : 'No webhook events recorded yet. Trigger a test payment webhook in the Paywall modal to see live logs.';
  } else {
    logBox.innerHTML = state.webhook_logs.map(w => `
      <div style="padding:0.4rem 0; border-bottom:1px solid var(--border-subtle);">
        <span style="color:var(--brand-emerald); font-weight:600;">✓ [${esc(String(w.provider || 'stripe').toUpperCase())}]</span>
        ${esc(w.event_type)} → <strong>${esc(w.customer_email)}</strong> upgraded to <strong>${esc(String(w.plan_id || '').toUpperCase())}</strong>
        <span style="color:var(--text-muted);">(${esc(String(w.created_at || '').slice(0, 19))})</span>
      </div>
    `).join('');
  }
}

function renderCatalog() {
  const { total_skus = 0, sku_limit = 100, verified_skus = 0, avg_score = 0, total_scans = 0 } = state.stats;
  document.getElementById('kpiTotalSkus').textContent = total_skus;
  document.getElementById('kpiPlanLimitSub').textContent =
    sku_limit <= 3 && total_skus >= sku_limit
      ? `⚠ Free Plan Limit Reached (${total_skus}/${sku_limit} SKUs)`
      : `${state.settings.plan_tier || 'Plan'}: ${total_skus} / ${sku_limit > 9000 ? 'Unlimited' : sku_limit} SKUs`;

  document.getElementById('kpiVerifiedSkus').textContent = `${verified_skus} / ${total_skus}`;
  document.getElementById('kpiAvgScore').textContent = total_skus === 0 ? '—' : `${avg_score}%`;
  document.getElementById('kpiTotalScans').textContent = total_scans.toLocaleString();

  const incompleteCount = total_skus - verified_skus;
  document.getElementById('kpiAttentionSub').textContent =
    total_skus === 0
      ? 'No products yet — create your first passport below'
      : incompleteCount === 0
        ? 'All SKUs 100% checklist complete'
        : `${incompleteCount} SKU${incompleteCount > 1 ? 's' : ''} require attention`;

  const search = (document.getElementById('catalogSearch').value || '').toLowerCase().trim();
  const statusFilter = document.getElementById('catalogFilterStatus').value;

  const tbody = document.getElementById('catalogTableBody');
  if (state.products.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="7" style="padding:2rem 1.5rem; text-align:center;">
          <div style="max-width:560px; margin:0 auto;">
            <div class="facts-kicker" style="color:var(--brand-emerald); font-weight:700; margin-bottom:0.35rem;">GET STARTED • 3 FREE PRODUCT PASSPORTS INCLUDED</div>
            <h3 style="font-family:var(--font-display); font-size:1.25rem; margin:0 0 0.5rem; color:var(--text-primary);">Your catalog is clean and ready</h3>
            <p style="font-size:0.86rem; color:var(--text-secondary); margin:0 0 1.1rem; line-height:1.55;">
              1. Add your real Manufacturer &amp; EU Responsible Person in <strong>Entities &amp; Billing</strong>.<br/>
              2. Create your first Product Passport to generate 5-language pages, QR labels, and copy-paste Etsy/Shopify safety blocks.
            </p>
            <div style="display:flex; justify-content:center; gap:0.65rem; flex-wrap:wrap;">
              <button type="button" class="btn btn-primary" id="btnEmptyCreateFirst">+ Create Your First Product Passport</button>
              <button type="button" class="btn btn-secondary" id="btnEmptyEditEntities">Set Up Manufacturer &amp; EU RP First</button>
            </div>
          </div>
        </td>
      </tr>
    `;
    const btnCreate = document.getElementById('btnEmptyCreateFirst');
    if (btnCreate) btnCreate.addEventListener('click', () => openStudioNew('apparel'));
    const btnEntities = document.getElementById('btnEmptyEditEntities');
    if (btnEntities) btnEntities.addEventListener('click', () => switchView('entities'));
    return;
  }

  const filtered = state.products.filter(p => {
    if (statusFilter === 'verified' && p.compliance_score < 100) return false;
    if (statusFilter === 'incomplete' && p.compliance_score === 100) return false;
    if (!search) return true;
    return (
      p.sku.toLowerCase().includes(search) ||
      p.name.toLowerCase().includes(search) ||
      p.category.toLowerCase().includes(search) ||
      p.brand_name.toLowerCase().includes(search)
    );
  });

  tbody.innerHTML = filtered.map(p => {
    const isReady = p.compliance_score === 100;
    const rpDisplay = p.eu_rp
      ? `<div style="font-weight:600; font-size:0.83rem;">${esc(p.eu_rp.name)}</div><div style="font-size:0.75rem; color:var(--text-secondary);">${esc(p.eu_rp.city)}, ${esc(p.eu_rp.country)}</div>`
      : `<button type="button" class="btn btn-secondary btn-sm quick-assign-rp" data-sku="${esc(p.sku)}" style="color:var(--status-warning-fg); border-color:var(--status-warning-fg);">+ Assign Default EU RP (1-Click)</button>`;

    return `
      <tr>
        <td>
          <div style="font-family:var(--font-mono); font-weight:600; font-size:0.84rem;">${esc(p.sku)}</div>
          <div style="font-family:var(--font-mono); font-size:0.73rem; color:var(--text-muted);">${esc(p.batch_number)}</div>
        </td>
        <td>
          <div style="font-weight:600; color:var(--text-primary);">${esc(p.name)}</div>
          <div style="font-size:0.76rem; color:var(--text-secondary);">${esc(p.brand_name)} • ${esc(p.category)}</div>
        </td>
        <td>
          <span style="font-size:0.83rem;">${esc(p.origin_country)}</span>
        </td>
        <td>${rpDisplay}</td>
        <td>
          <span class="badge ${isReady ? 'badge-verified' : 'badge-warning'}">
            ${isReady ? '✓ 100% Checklist Complete' : `⚠ ${p.compliance_score}% Incomplete`}
          </span>
        </td>
        <td>
          <span style="font-family:var(--font-mono); font-size:0.83rem;">${(p.scan_count || 0).toLocaleString()}</span>
        </td>
        <td style="text-align:right;">
          <div style="display:inline-flex; gap:0.4rem;">
            <button type="button" class="btn btn-secondary btn-sm edit-sku-btn" data-sku="${esc(p.sku)}">Edit Studio</button>
            <button type="button" class="btn btn-secondary btn-sm print-sku-btn" data-sku="${esc(p.sku)}">QR Labels</button>
            <a href="/p/${encodeURIComponent(p.sku)}" target="_blank" rel="noopener noreferrer" class="btn btn-primary btn-sm">Passport ↗</a>
          </div>
        </td>
      </tr>
    `;
  }).join('');

  tbody.querySelectorAll('.edit-sku-btn').forEach(btn => {
    btn.addEventListener('click', () => openStudioForSku(btn.dataset.sku));
  });

  tbody.querySelectorAll('.print-sku-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.getElementById('printSkuSelect').value = btn.dataset.sku;
      renderPrintSheet();
      switchView('labels');
    });
  });

  tbody.querySelectorAll('.quick-assign-rp').forEach(btn => {
    btn.addEventListener('click', async () => {
      const sku = btn.dataset.sku;
      const defaultRp = state.entities.find(e => e.role === 'eu_rp');
      if (!defaultRp) return;
      await fetch(`/api/products/${encodeURIComponent(sku)}`, {
        method: 'PUT',
        headers: apiHeaders(),
        body: JSON.stringify({ eu_rp_id: defaultRp.id })
      });
      showToast(`Assigned ${defaultRp.name} to ${sku} — Score now 100%!`);
      await fetchBootstrap();
    });
  });
}

function populateSkuSelects() {
  const studioSel = document.getElementById('studioSkuSwitcher');
  const printSel = document.getElementById('printSkuSelect');

  const optionsHtml = state.products.map(p =>
    `<option value="${p.sku}">${p.sku} — ${p.name.slice(0, 28)}</option>`
  ).join('');

  studioSel.innerHTML = `<option value="__new__">+ Create New SKU Passport</option>` + optionsHtml;
  printSel.innerHTML = optionsHtml;

  const mfgs = state.entities.filter(e => e.role === 'manufacturer');
  const rps = state.entities.filter(e => e.role === 'eu_rp');

  document.getElementById('fMfgId').innerHTML =
    `<option value="0">— Select Manufacturer Profile —</option>` +
    mfgs.map(m => `<option value="${m.id}">${m.name} (${m.country})</option>`).join('');

  document.getElementById('fEuRpId').innerHTML =
    `<option value="0">— Select EU Responsible Person —</option>` +
    rps.map(r => `<option value="${r.id}">${r.name} (${r.city}, ${r.country})</option>`).join('');
}

function openStudioForSku(sku) {
  const prod = state.products.find(p => p.sku === sku);
  if (!prod) {
    openStudioNew();
    return;
  }
  state.editingSku = prod.sku;
  document.getElementById('studioHeaderTitle').textContent = `Editing ${prod.sku}`;
  document.getElementById('studioSkuSwitcher').value = prod.sku;

  document.getElementById('fSku').value = prod.sku;
  document.getElementById('fGtin').value = prod.gtin || '';
  document.getElementById('fName').value = prod.name;
  document.getElementById('fBrand').value = prod.brand_name;
  document.getElementById('fCategory').value = prod.category;
  document.getElementById('fBatch').value = prod.batch_number;
  document.getElementById('fOrigin').value = prod.origin_country;
  document.getElementById('fFactory').value = prod.factory_location || '';
  document.getElementById('fMfgId').value = String(prod.manufacturer_id || 0);
  document.getElementById('fEuRpId').value = String(prod.eu_rp_id || 0);
  document.getElementById('fSafetyText').value = prod.safety_text || '';
  document.getElementById('fCare').value = prod.care_instructions || '';
  document.getElementById('fRepair').value = prod.repair_instructions || '';

  state.studioMaterials = JSON.parse(JSON.stringify(prod.materials || []));
  state.studioPackaging = JSON.parse(JSON.stringify(prod.packaging || []));

  renderStudioDynamicRows();
  updateStudioLivePreview();
  switchView('studio');
}

function openStudioNew(presetKey = 'apparel') {
  // Check if user is already at their plan SKU limit before creating a new SKU
  if (state.products.length >= (state.settings.sku_limit || 100)) {
    openPaywallModal(
      `Your ${state.settings.plan_tier} plan is capped at ${state.settings.sku_limit} SKUs (${state.products.length}/${state.settings.sku_limit} active). Upgrade to Starter (€19/mo) to create up to 100 Product Passports.`
    );
    return;
  }

  state.editingSku = null;
  const preset = INDUSTRY_PRESETS[presetKey] || INDUSTRY_PRESETS.apparel;
  const nextNum = 600 + state.products.length + 1;
  const newSku = `SKU-EU-${nextNum}`;

  document.getElementById('studioHeaderTitle').textContent = 'Create New Product Passport';
  document.getElementById('studioSkuSwitcher').value = '__new__';

  const defaultMfg = state.entities.find(e => e.role === 'manufacturer');
  const defaultRp = state.entities.find(e => e.role === 'eu_rp');

  document.getElementById('fSku').value = newSku;
  document.getElementById('fGtin').value = `0560019284${nextNum}`;
  document.getElementById('fName').value = preset.name;
  document.getElementById('fBrand').value = state.settings.workspace_name || preset.brand_name;
  document.getElementById('fCategory').value = preset.category;
  document.getElementById('fBatch').value = `BATCH-2026-${nextNum}`;
  document.getElementById('fOrigin').value = preset.origin_country;
  document.getElementById('fFactory').value = preset.factory_location;
  document.getElementById('fMfgId').value = defaultMfg ? String(defaultMfg.id) : '0';
  document.getElementById('fEuRpId').value = defaultRp ? String(defaultRp.id) : '0';
  document.getElementById('fSafetyText').value = preset.safety_text;
  document.getElementById('fCare').value = preset.care_instructions;
  document.getElementById('fRepair').value = preset.repair_instructions;

  state.studioMaterials = JSON.parse(JSON.stringify(preset.materials));
  state.studioPackaging = JSON.parse(JSON.stringify(preset.packaging));

  renderStudioDynamicRows();
  updateStudioLivePreview();
  switchView('studio');
}

function renderStudioDynamicRows() {
  const matWrap = document.getElementById('studioMaterialsRows');
  matWrap.innerHTML = state.studioMaterials.map((m, idx) => `
    <div class="form-grid-3" style="margin-bottom:0.5rem; align-items:center;">
      <input type="text" class="input mat-name" data-idx="${idx}" value="${m.name || ''}" placeholder="Material name (e.g. Merino Wool)" />
      <input type="number" class="input input-mono mat-pct" data-idx="${idx}" value="${m.percentage || 0}" min="1" max="100" placeholder="%" />
      <div style="display:flex; gap:0.35rem;">
        <input type="text" class="input mat-origin" data-idx="${idx}" value="${m.origin_country || ''}" placeholder="Origin (e.g. Italy)" />
        <button type="button" class="btn btn-secondary btn-sm mat-del" data-idx="${idx}">×</button>
      </div>
    </div>
  `).join('');

  matWrap.querySelectorAll('.mat-name').forEach(el => {
    el.addEventListener('input', e => {
      state.studioMaterials[e.target.dataset.idx].name = e.target.value;
      updateStudioLivePreview();
    });
  });
  matWrap.querySelectorAll('.mat-pct').forEach(el => {
    el.addEventListener('input', e => {
      state.studioMaterials[e.target.dataset.idx].percentage = Number(e.target.value) || 0;
      updateStudioLivePreview();
    });
  });
  matWrap.querySelectorAll('.mat-origin').forEach(el => {
    el.addEventListener('input', e => {
      state.studioMaterials[e.target.dataset.idx].origin_country = e.target.value;
      updateStudioLivePreview();
    });
  });
  matWrap.querySelectorAll('.mat-del').forEach(el => {
    el.addEventListener('click', e => {
      state.studioMaterials.splice(Number(e.target.dataset.idx), 1);
      renderStudioDynamicRows();
      updateStudioLivePreview();
    });
  });

  const packWrap = document.getElementById('studioPackagingRows');
  packWrap.innerHTML = state.studioPackaging.map((p, idx) => `
    <div class="form-grid-3" style="margin-bottom:0.5rem; align-items:center;">
      <input type="text" class="input pack-comp" data-idx="${idx}" value="${p.component || ''}" placeholder="Component (e.g. Unit Box)" />
      <input type="text" class="input input-mono pack-code" data-idx="${idx}" value="${p.material_code || ''}" placeholder="Code (PAP 21)" />
      <div style="display:flex; gap:0.35rem;">
        <input type="text" class="input pack-bin" data-idx="${idx}" value="${p.disposal_bin || ''}" placeholder="Bin (Paper Bin)" />
        <button type="button" class="btn btn-secondary btn-sm pack-del" data-idx="${idx}">×</button>
      </div>
    </div>
  `).join('');

  packWrap.querySelectorAll('.pack-comp').forEach(el => {
    el.addEventListener('input', e => {
      state.studioPackaging[e.target.dataset.idx].component = e.target.value;
      updateStudioLivePreview();
    });
  });
  packWrap.querySelectorAll('.pack-code').forEach(el => {
    el.addEventListener('input', e => {
      state.studioPackaging[e.target.dataset.idx].material_code = e.target.value;
      updateStudioLivePreview();
    });
  });
  packWrap.querySelectorAll('.pack-bin').forEach(el => {
    el.addEventListener('input', e => {
      state.studioPackaging[e.target.dataset.idx].disposal_bin = e.target.value;
      updateStudioLivePreview();
    });
  });
  packWrap.querySelectorAll('.pack-del').forEach(el => {
    el.addEventListener('click', e => {
      state.studioPackaging.splice(Number(e.target.dataset.idx), 1);
      renderStudioDynamicRows();
      updateStudioLivePreview();
    });
  });
}

function collectStudioDraft() {
  const sku = (document.getElementById('fSku').value || '').trim().toUpperCase();
  const gtin = (document.getElementById('fGtin').value || '').trim();
  const name = (document.getElementById('fName').value || '').trim();
  const brand_name = (document.getElementById('fBrand').value || '').trim();
  const category = document.getElementById('fCategory').value;
  const batch_number = (document.getElementById('fBatch').value || '').trim();
  const origin_country = (document.getElementById('fOrigin').value || '').trim();
  const factory_location = (document.getElementById('fFactory').value || '').trim();
  const manufacturer_id = Number(document.getElementById('fMfgId').value) || 0;
  const eu_rp_id = Number(document.getElementById('fEuRpId').value) || 0;
  const safety_text = document.getElementById('fSafetyText').value || '';
  const care_instructions = document.getElementById('fCare').value || '';
  const repair_instructions = document.getElementById('fRepair').value || '';

  const mfg = state.entities.find(e => e.id === manufacturer_id) || null;
  const rp = state.entities.find(e => e.id === eu_rp_id) || null;

  return {
    sku,
    gtin,
    name,
    brand_name,
    category,
    batch_number,
    origin_country,
    factory_location,
    manufacturer_id,
    eu_rp_id,
    manufacturer: mfg,
    eu_rp: rp,
    materials: state.studioMaterials,
    packaging: state.studioPackaging,
    safety_text,
    care_instructions,
    repair_instructions
  };
}

function updateStudioLivePreview() {
  const d = collectStudioDraft();
  const totalMatPct = d.materials.reduce((s, m) => s + (Number(m.percentage) || 0), 0);

  const checks = [
    { label: 'SKU, Model & Batch Traceability (Art. 9)', passed: Boolean(d.sku && d.name && d.batch_number), pts: 15 },
    { label: 'Manufacturer Postal & Electronic Contact (Art. 19a)', passed: Boolean(d.manufacturer), pts: 20 },
    { label: 'EU Responsible Person in Union (Art. 16)', passed: Boolean(d.eu_rp), pts: 20 },
    { label: `ESPR Material Composition (${totalMatPct}% declared)`, passed: d.materials.length > 0 && totalMatPct >= 95 && totalMatPct <= 100, pts: 15 },
    { label: 'Mandatory Safety Warnings in Official Language (Art. 19d)', passed: d.safety_text.trim().length >= 10, pts: 15 },
    { label: 'Packaging Sorting Codes (FR Triman / IT CONAI)', passed: d.packaging.length > 0 && d.packaging.every(p => p.material_code && p.disposal_bin), pts: 10 },
    { label: 'Care & Circularity Longevity Instructions', passed: d.care_instructions.trim().length >= 8, pts: 5 }
  ];

  const score = checks.reduce((s, c) => s + (c.passed ? c.pts : 0), 0);
  const scoreBadge = document.getElementById('studioScoreBadge');
  const scoreBar = document.getElementById('studioScoreBar');

  scoreBar.style.width = `${score}%`;
  if (score === 100) {
    scoreBadge.className = 'badge badge-verified';
    scoreBadge.textContent = '✓ 100% EU Verified';
    scoreBar.style.background = 'var(--brand-emerald)';
  } else {
    scoreBadge.className = 'badge badge-warning';
    scoreBadge.textContent = `⚠ ${score}% Readiness`;
    scoreBar.style.background = 'var(--status-warning-fg)';
  }

  document.getElementById('studioCheckList').innerHTML = checks.map(c => `
    <li class="check-item">
      <span style="color:${c.passed ? 'var(--text-primary)' : 'var(--status-warning-fg)'}; font-weight:${c.passed ? '500' : '600'};">
        ${c.passed ? '✓' : '⚠'} ${c.label}
      </span>
      <span style="font-family:var(--font-mono); font-size:0.75rem; color:var(--text-muted);">+${c.pts}%</span>
    </li>
  `).join('');

  document.getElementById('prevKicker').textContent = `${d.brand_name || 'BRAND'} • ${d.category.toUpperCase()}`;
  document.getElementById('prevTitle').textContent = d.name || 'Untitled Product';
  document.getElementById('prevMeta').textContent = `SKU: ${d.sku || '—'} • BATCH: ${d.batch_number || '—'}`;
  document.getElementById('prevOrigin').textContent = `${d.origin_country || '—'} (${d.factory_location || 'Verified Facility'})`;
  document.getElementById('prevMat').textContent = d.materials.map(m => `${m.percentage}% ${m.name}`).join(', ') || 'None declared';
  document.getElementById('prevMfg').textContent = d.manufacturer ? `${d.manufacturer.name} (${d.manufacturer.city})` : '⚠ Unassigned';
  document.getElementById('prevRp').textContent = d.eu_rp ? `${d.eu_rp.name} (${d.eu_rp.city}, ${d.eu_rp.country})` : '⚠ Missing EU RP';
  document.getElementById('prevSafety').textContent = d.safety_text || 'No safety warning entered.';

  const packCodes = d.packaging.map(p => p.material_code).join(' • ') || 'PAP 21';
  document.getElementById('prevPackCode').textContent = `${packCodes} • FR Triman`;

  const existingProd = state.products.find(p => p.sku === d.sku) || state.products[0];
  const qrSvg = existingProd ? existingProd.qr_svg : '';
  document.getElementById('prevMiniQr').innerHTML = qrSvg;
  document.getElementById('prevLabelQr').innerHTML = qrSvg;

  document.getElementById('lblPreviewName').textContent = `${d.name} (${d.sku})`;
  document.getElementById('lblPreviewBatch').textContent = `Batch: ${d.batch_number} • Origin: ${d.origin_country}`;
  document.getElementById('lblPreviewRp').textContent = d.eu_rp
    ? `EU RP: ${d.eu_rp.name}, ${d.eu_rp.street}, ${d.eu_rp.postal_code} ${d.eu_rp.city} (${d.eu_rp.email})`
    : 'EU RP: Pending Assignment';
  document.getElementById('lblPreviewPackBadge').textContent = (d.packaging[0] && d.packaging[0].material_code) || 'PAP 21';
  document.getElementById('btnDownloadSvgQr').href = `/api/qr/${encodeURIComponent(d.sku || 'SKU-MW-204')}.svg`;
  document.getElementById('btnOpenPublicPassport').href = `/p/${encodeURIComponent(d.sku || 'SKU-MW-204')}`;

  const publicUrl = `${window.location.origin}/p/${encodeURIComponent(d.sku || 'SKU-MW-204')}`;
  const mfgLine = d.manufacturer
    ? `${d.manufacturer.name}, ${d.manufacturer.street}, ${d.manufacturer.postal_code} ${d.manufacturer.city}, ${d.manufacturer.country} (${d.manufacturer.email})`
    : 'Unassigned';
  const rpLine = d.eu_rp
    ? `${d.eu_rp.name}, ${d.eu_rp.street}, ${d.eu_rp.postal_code} ${d.eu_rp.city}, ${d.eu_rp.country} (${d.eu_rp.email})`
    : 'Unassigned';

  document.getElementById('etsySnippetBox').textContent =
`EU GPSR Compliance Disclosure (Regulation (EU) 2023/988 Article 19):
• Product & Batch: ${d.name} (${d.sku} / ${d.batch_number})
• Country of Origin: ${d.origin_country}
• Manufacturer: ${mfgLine}
• EU Responsible Person: ${rpLine}
• Material Composition: ${d.materials.map(m => `${m.percentage}% ${m.name}`).join(', ')}
• Safety & Warnings: ${d.safety_text}
• Full Multilingual Digital Product Passport: ${publicUrl}`;

  document.getElementById('shopifyHtmlBox').textContent =
`<!-- VeriPass EU GPSR & Digital Product Passport Accordion -->
<details class="veripass-eu-box" style="border:1px solid #e2dfd7;border-radius:8px;padding:12px;margin:14px 0;font-size:14px;">
  <summary style="font-weight:600;cursor:pointer;">✓ EU Product Safety & Digital Product Passport (GPSR Art. 19)</summary>
  <div style="margin-top:10px;line-height:1.5;">
    <p><strong>Manufacturer:</strong> ${mfgLine}</p>
    <p><strong>EU Responsible Person:</strong> ${rpLine}</p>
    <p><strong>Materials & Origin:</strong> ${d.materials.map(m => `${m.percentage}% ${m.name}`).join(', ')} (Made in ${d.origin_country})</p>
    <p><strong>Safety Information:</strong> ${d.safety_text}</p>
    <p><a href="${publicUrl}" target="_blank" rel="noopener">View Official Multilingual Digital Product Passport (${d.sku}) →</a></p>
  </div>
</details>`;
}

async function saveStudioPassport() {
  const draft = collectStudioDraft();
  if (!draft.sku || !draft.name) {
    showToast('Please enter both a SKU code and Product Name.');
    return;
  }

  const isExisting = state.products.some(p => p.sku === state.editingSku);
  const url = isExisting ? `/api/products/${encodeURIComponent(state.editingSku)}` : '/api/products';
  const method = isExisting ? 'PUT' : 'POST';

  const res = await fetch(url, {
    method,
    headers: apiHeaders(),
    body: JSON.stringify(draft)
  });

  if (res.status === 402) {
    const err = await res.json();
    openPaywallModal(err.error);
    return;
  }

  if (!res.ok) {
    const err = await res.json();
    showToast(err.error || 'Error saving passport');
    return;
  }

  const saved = await res.json();
  state.editingSku = saved.sku;
  showToast(`Saved & Published ${saved.sku} (${saved.compliance_score}% EU Readiness)`);
  await fetchBootstrap();
  openStudioForSku(saved.sku);
}

function renderPrintSheet() {
  const sku = document.getElementById('printSkuSelect').value || (state.products[0] && state.products[0].sku);
  const count = Number(document.getElementById('printCountSelect').value) || 9;
  const prod = state.products.find(p => p.sku === sku) || state.products[0];
  if (!prod) return;

  const packCode = (prod.packaging && prod.packaging[0] && prod.packaging[0].material_code)
    ? prod.packaging[0].material_code.split(' ')[0] + ' ' + (prod.packaging[0].material_code.split(' ')[1] || '')
    : 'PAP 21';

  const rpShort = prod.eu_rp
    ? `EU RP: ${prod.eu_rp.name}, ${prod.eu_rp.postal_code} ${prod.eu_rp.city}`
    : 'EU RP: Assign in VeriPass Studio';

  const cells = [];
  for (let i = 0; i < count; i++) {
    cells.push(`
      <div class="sticker-cell">
        <div class="sticker-qr">${prod.qr_svg}</div>
        <div style="min-width:0; flex:1;">
          <div style="font-family:var(--font-mono); font-size:0.68rem; font-weight:700; letter-spacing:0.02em;">EU PRODUCT PASSPORT</div>
          <div style="font-weight:700; font-size:0.78rem; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${prod.name}</div>
          <div style="font-family:var(--font-mono); font-size:0.68rem; color:var(--text-secondary);">SKU: ${prod.sku} • ${prod.batch_number}</div>
          <div style="font-size:0.66rem; color:var(--text-secondary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${rpShort}</div>
          <div style="margin-top:0.25rem; display:flex; gap:0.25rem; font-family:var(--font-mono); font-size:0.62rem;">
            <span style="border:1px solid #000; padding:0 0.25rem;">GPSR</span>
            <span style="border:1px solid #000; padding:0 0.25rem;">TRIMAN</span>
            <span style="border:1px solid #000; padding:0 0.25rem;">${packCode}</span>
            <span style="border:1px solid #000; padding:0 0.25rem;">MADE IN ${prod.origin_country.toUpperCase()}</span>
          </div>
        </div>
      </div>
    `);
  }
  document.getElementById('stickerSheetGrid').innerHTML = cells.join('');
}

function renderEntitiesView() {
  const wrap = document.getElementById('entitiesListContainer');
  wrap.innerHTML = state.entities.map(e => `
    <div style="padding:0.85rem; border:1px solid var(--border-subtle); border-radius:var(--radius-sm); background:var(--bg-page); display:flex; justify-content:space-between; align-items:center; gap:0.75rem;">
      <div>
        <div style="display:flex; align-items:center; gap:0.45rem;">
          <span class="badge ${e.role === 'eu_rp' ? 'badge-verified' : 'badge-neutral'}">
            ${e.role === 'eu_rp' ? 'EU Responsible Person (Art. 16)' : 'Manufacturer (Art. 19a)'}
          </span>
          <strong style="font-size:0.9rem;">${e.name}</strong>
        </div>
        <div style="font-size:0.8rem; color:var(--text-secondary); margin-top:0.2rem;">
          ${e.street}, ${e.postal_code} ${e.city}, ${e.country} • <span style="font-family:var(--font-mono);">${e.email}</span>
        </div>
      </div>
    </div>
  `).join('');
}

async function quickSwitchAccount(email) {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: apiHeaders(),
    body: JSON.stringify({ quick_switch_email: email })
  });
  const data = await res.json();
  if (data.token) {
    localStorage.setItem('vp_token', data.token);
    document.getElementById('authModal').style.display = 'none';
    showToast(`Switched to ${data.user.workspace_name} (${data.user.plan_id.toUpperCase()} tier)`);
    await fetchBootstrap();
    switchView('catalog');
  }
}

document.addEventListener('DOMContentLoaded', () => {
  fetchBootstrap();

  // Check if redirected from SEO Free Tool with ?signup=1
  if (window.location.search.includes('signup=1')) {
    document.getElementById('authModal').style.display = 'flex';
  }

  // Auth & Tier Switcher Modal
  document.getElementById('btnOpenAuthModal').addEventListener('click', () => {
    document.getElementById('authModal').style.display = 'flex';
  });
  document.getElementById('btnCloseAuthModal').addEventListener('click', () => {
    document.getElementById('authModal').style.display = 'none';
  });
  document.getElementById('btnClosePaywallModal').addEventListener('click', () => {
    document.getElementById('paywallModal').style.display = 'none';
  });

  document.getElementById('btnSwitchFreeUser').addEventListener('click', () => {
    quickSwitchAccount('free@indiemaker.shop');
  });
  document.getElementById('btnSwitchPaidUser').addEventListener('click', () => {
    quickSwitchAccount('demo@ateliernordic.eu');
  });

  document.getElementById('tabAuthSignup').addEventListener('click', () => {
    state.authMode = 'signup';
    document.getElementById('tabAuthSignup').classList.add('active');
    document.getElementById('tabAuthLogin').classList.remove('active');
    document.getElementById('fieldWrapWorkspace').style.display = 'block';
    document.getElementById('btnSubmitAuth').textContent = 'Create Free Account (3 SKUs Included) →';
  });
  document.getElementById('tabAuthLogin').addEventListener('click', () => {
    state.authMode = 'login';
    document.getElementById('tabAuthLogin').classList.add('active');
    document.getElementById('tabAuthSignup').classList.remove('active');
    document.getElementById('fieldWrapWorkspace').style.display = 'none';
    document.getElementById('btnSubmitAuth').textContent = 'Sign In to Workspace →';
  });

  document.getElementById('btnSubmitAuth').addEventListener('click', async () => {
    const email = document.getElementById('authEmail').value.trim();
    const password = document.getElementById('authPassword').value;
    const workspace_name = document.getElementById('authWorkspace').value.trim();
    const endpoint = state.authMode === 'signup' ? '/api/auth/register' : '/api/auth/login';

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: apiHeaders(),
      body: JSON.stringify({ email, password, workspace_name })
    });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || 'Authentication failed');
      return;
    }
    localStorage.setItem('vp_token', data.token);
    document.getElementById('authModal').style.display = 'none';
    showToast(`Welcome, ${data.user.workspace_name}!`);
    await fetchBootstrap();
    switchView('catalog');
  });

  // Simulate Stripe / Lemon Squeezy Webhook Upgrade
  document.getElementById('btnSimulateWebhook').addEventListener('click', async () => {
    const res = await fetch('/api/webhooks/payment', {
      method: 'POST',
      headers: apiHeaders(),
      body: JSON.stringify({
        simulated: true,
        provider: 'stripe',
        type: 'checkout.session.completed',
        customer_email: state.user.email,
        plan_id: 'starter'
      })
    });
    const data = await res.json();
    document.getElementById('paywallModal').style.display = 'none';
    showToast(`⚡ Webhook Processed! ${data.upgraded_user.email} unlocked 100 SKUs (Starter Plan).`);
    await fetchBootstrap();
  });

  // Main Navigation
  document.querySelectorAll('#mainNavTabs .nav-tab').forEach(btn => {
    btn.addEventListener('click', () => {
      if (btn.dataset.view === 'studio' && !state.editingSku && state.products.length > 0) {
        openStudioForSku(state.products[0].sku);
      } else {
        switchView(btn.dataset.view);
      }
    });
  });

  document.getElementById('brandHomeBtn').addEventListener('click', () => {
    switchView(state.user.is_authenticated ? 'catalog' : 'landing');
  });
  document.getElementById('btnBackToCatalog').addEventListener('click', () => switchView('catalog'));

  // New Passport Buttons
  document.getElementById('btnNewPassport').addEventListener('click', () => openStudioNew('apparel'));
  document.getElementById('btnCreateFromTable').addEventListener('click', () => openStudioNew('apparel'));
  document.getElementById('heroStartBtn').addEventListener('click', () => {
    document.getElementById('authModal').style.display = 'flex';
  });
  const heroDemoBtn = document.getElementById('heroDemoBtn');
  if (heroDemoBtn) {
    heroDemoBtn.addEventListener('click', () => {
      switchView('catalog');
      showToast('Exploring the interactive Demo Studio — create a free account anytime to save your own SKUs.');
    });
  }

  // Catalog Search & Filter
  document.getElementById('catalogSearch').addEventListener('input', renderCatalog);
  document.getElementById('catalogFilterStatus').addEventListener('change', renderCatalog);

  // CSV Bulk Import & Export
  document.getElementById('btnQuickCsv').addEventListener('click', () => {
    if (!state.user.allow_csv_bulk) {
      openPaywallModal('Bulk Shopify & Etsy CSV Import is a Starter (€19/mo) & Growth Pro (€49/mo) feature. Upgrade your plan to unlock bulk CSV importing.');
      return;
    }
    switchView('catalog');
    document.getElementById('csvImportCard').style.display = 'block';
  });
  document.getElementById('btnCloseCsv').addEventListener('click', () => {
    document.getElementById('csvImportCard').style.display = 'none';
  });
  document.getElementById('btnRunCsvImport').addEventListener('click', async () => {
    const raw = document.getElementById('csvInputArea').value || '';
    const lines = raw.split('\n').map(l => l.trim()).filter(Boolean);
    const items = lines.map(line => {
      const parts = line.split(',').map(s => s.trim());
      return {
        sku: parts[0],
        name: parts[1],
        category: parts[2] || 'Apparel & Textiles',
        origin_country: parts[3] || 'Portugal',
        primary_material: parts[4] || '100% Certified Natural Material',
        batch_number: parts[5] || 'BATCH-2026-CSV'
      };
    });
    const res = await fetch('/api/bulk-import', {
      method: 'POST',
      headers: apiHeaders(),
      body: JSON.stringify({ items })
    });
    if (res.status === 402) {
      const err = await res.json();
      openPaywallModal(err.error);
      return;
    }
    const data = await res.json();
    document.getElementById('csvImportCard').style.display = 'none';
    showToast(`Imported ${data.imported} SKUs with 100% EU GPSR templates!`);
    await fetchBootstrap();
  });

  document.getElementById('btnExportCatalogCsv').addEventListener('click', () => {
    const headers = ['SKU', 'GTIN', 'Name', 'Brand', 'Category', 'Batch', 'Origin', 'Compliance_Score', 'Passport_URL'];
    const rows = state.products.map(p => [
      p.sku, p.gtin, `"${p.name.replace(/"/g, '""')}"`, `"${p.brand_name}"`, `"${p.category}"`,
      p.batch_number, p.origin_country, p.compliance_score, p.passport_url
    ].join(','));
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'VeriPass-EU-Catalog-Audit.csv';
    a.click();
  });

  // Studio Switcher & Presets
  document.getElementById('studioSkuSwitcher').addEventListener('change', e => {
    if (e.target.value === '__new__') {
      openStudioNew('apparel');
    } else {
      openStudioForSku(e.target.value);
    }
  });

  document.querySelectorAll('.preset-btn').forEach(btn => {
    btn.addEventListener('click', () => openStudioNew(btn.dataset.preset));
  });

  ['fSku', 'fGtin', 'fName', 'fBrand', 'fCategory', 'fBatch', 'fOrigin', 'fFactory', 'fMfgId', 'fEuRpId', 'fSafetyText', 'fCare', 'fRepair'].forEach(id => {
    const el = document.getElementById(id);
    el.addEventListener('input', updateStudioLivePreview);
    el.addEventListener('change', updateStudioLivePreview);
  });

  document.getElementById('btnAddMaterialRow').addEventListener('click', () => {
    state.studioMaterials.push({ name: 'Recycled Fiber / Component', percentage: 10, origin_country: 'EU' });
    renderStudioDynamicRows();
    updateStudioLivePreview();
  });

  document.getElementById('btnAddPackagingRow').addEventListener('click', () => {
    state.studioPackaging.push({ component: 'Protective Insert', material_code: 'PAP 22', disposal_bin: 'Paper Bin', triman_rule: 'FR Triman: Bac Papier' });
    renderStudioDynamicRows();
    updateStudioLivePreview();
  });

  document.getElementById('btnSavePassport').addEventListener('click', saveStudioPassport);

  document.querySelectorAll('#studioOutputTabs .nav-tab').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.out;
      ['mobile', 'qrlabel', 'snippet'].forEach(k => {
        document.getElementById(`out-${k}`).style.display = k === target ? 'block' : 'none';
      });
      document.querySelectorAll('#studioOutputTabs .nav-tab').forEach(b => b.classList.toggle('active', b === btn));
    });
  });

  document.getElementById('btnJumpPrintSheet').addEventListener('click', () => {
    const sku = document.getElementById('fSku').value;
    if (sku) document.getElementById('printSkuSelect').value = sku;
    renderPrintSheet();
    switchView('labels');
  });

  document.getElementById('linkJumpEntities').addEventListener('click', e => {
    e.preventDefault();
    switchView('entities');
  });

  document.getElementById('btnCopyEtsyText').addEventListener('click', () => {
    navigator.clipboard?.writeText(document.getElementById('etsySnippetBox').textContent);
    showToast('Copied EU GPSR Article 19 disclosure block for Etsy/Shopify!');
  });

  document.getElementById('btnCopyShopifyHtml').addEventListener('click', () => {
    navigator.clipboard?.writeText(document.getElementById('shopifyHtmlBox').textContent);
    showToast('Copied Shopify HTML Product Passport Accordion snippet!');
  });

  document.getElementById('printSkuSelect').addEventListener('change', renderPrintSheet);
  document.getElementById('printCountSelect').addEventListener('change', renderPrintSheet);

  document.getElementById('btnAddEntity').addEventListener('click', async () => {
    const role = document.getElementById('entRole').value;
    const name = document.getElementById('entName').value.trim();
    const street = document.getElementById('entStreet').value.trim();
    const cityRaw = document.getElementById('entCity').value.trim();
    const country = document.getElementById('entCountry').value.trim();
    const email = document.getElementById('entEmail').value.trim();

    if (!name || !street || !email) {
      showToast('Please fill in Legal Name, Street, and Email.');
      return;
    }

    const parts = cityRaw.split(' ');
    const postal_code = parts[0] || '10115';
    const city = parts.slice(1).join(' ') || cityRaw;

    await fetch('/api/entities', {
      method: 'POST',
      headers: apiHeaders(),
      body: JSON.stringify({ role, name, street, postal_code, city, country, email })
    });

    document.getElementById('entName').value = '';
    document.getElementById('entStreet').value = '';
    document.getElementById('entCity').value = '';
    document.getElementById('entEmail').value = '';
    showToast(`Saved reusable ${role === 'eu_rp' ? 'EU Responsible Person' : 'Manufacturer'} profile!`);
    await fetchBootstrap();
  });

  document.getElementById('btnSaveSettings').addEventListener('click', async () => {
    const workspace_name = document.getElementById('setWorkspaceName').value.trim();
    const payload = state.settings.is_production
      ? { workspace_name }
      : {
        workspace_name,
        plan_id: document.getElementById('setPlanTier').value,
        stripe_checkout_url: document.getElementById('setStripeUrl').value.trim(),
        lemonsqueezy_url: document.getElementById('setLsUrl').value.trim()
      };
    const res = await fetch('/api/settings', {
      method: 'PUT',
      headers: apiHeaders(),
      body: JSON.stringify(payload)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      showToast(data.error || 'Could not save settings.');
      return;
    }
    showToast(state.settings.is_production ? 'Workspace name saved!' : 'Updated Workspace, Plan Tier & Payment Links!');
    await fetchBootstrap();
  });

  const skuSlider = document.getElementById('calcSkuSlider');
  if (skuSlider) {
    skuSlider.addEventListener('input', e => {
      const skus = Number(e.target.value);
      document.getElementById('calcSkuReadout').textContent = `${skus} SKUs`;
      document.getElementById('calcManualHours').textContent = `${(skus * 0.5).toFixed(1)} hrs`;
      document.getElementById('calcConsultantCost').textContent = `€${(1500 + skus * 45).toLocaleString()} / yr`;
      const planText = skus <= 3 ? '€0 / mo (Free Tier)' : skus <= 100 ? '€19 / mo (€228/yr)' : '€49 / mo (€588/yr)';
      document.getElementById('calcVeripassCost').textContent = planText;
    });
  }

  document.querySelectorAll('[data-select-plan]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.getElementById('authModal').style.display = 'flex';
    });
  });
});
