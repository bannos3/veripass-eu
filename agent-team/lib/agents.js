'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const { createHandoff, assertValidHandoff, sanitizeDataString } = require('./handoff');
const { generateJson, isGeminiConfigured } = require('./gemini-client');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const TEAM_DIR = path.resolve(__dirname, '..');
const TEAM_MD_PATH = path.join(TEAM_DIR, 'team.md');
const PROMPTS_DIR = path.join(TEAM_DIR, 'prompts');
const VERIFIED_REGS_PATH = path.join(TEAM_DIR, 'verified-regs.json');
const REGISTRY_PATH = path.join(REPO_ROOT, 'public', 'data', 'tools-registry.json');
const LOGS_DIR = path.join(TEAM_DIR, 'logs');

const FORBIDDEN_CLAIMS = [
  /guaranteed\s+compliance/i,
  /100%\s+legal\s+immunity/i,
  /zero\s+legal\s+risk/i,
  /immune\s+from\s+fines/i
];

const EU_PACKAGING_CODE_RE = /\b(PAP|GL|LDPE|HDPE|PET|PP|ALU|FE|FOR|TEX|C\/PAP)\s?\d{1,2}\b/;

function readTeamMemory() {
  return fs.readFileSync(TEAM_MD_PATH, 'utf-8');
}

function readAgentPrompt(agentName) {
  return fs.readFileSync(path.join(PROMPTS_DIR, `${agentName}.md`), 'utf-8');
}

function readRegistry() {
  return JSON.parse(fs.readFileSync(REGISTRY_PATH, 'utf-8'));
}

function readVerifiedRegs() {
  return JSON.parse(fs.readFileSync(VERIFIED_REGS_PATH, 'utf-8'));
}

function getCurrentGitBranch() {
  try {
    return execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf-8' }).trim();
  } catch {
    return 'unknown';
  }
}

function toKebabSlug(input) {
  return sanitizeDataString(input)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

// ============================================================================
// AGENT 1: LEAD — Intake Validation & Parallel Dispatch
// ============================================================================
function runLeadBrief({ niche, runId, round = 1 }) {
  const teamMd = readTeamMemory();
  const prompt = readAgentPrompt('lead');
  const cleanNiche = sanitizeDataString(niche);
  if (!cleanNiche || cleanNiche.length < 3) {
    return {
      ok: false,
      error: 'BLOCKED: Target niche must be a clear product category (at least 3 characters).'
    };
  }
  if (/^(misc|stuff|things|anything|products?)$/i.test(cleanNiche)) {
    return {
      ok: false,
      error: `BLOCKED: "${cleanNiche}" is too vague. Provide a concrete EU product niche (e.g., "handmade wooden toys").`
    };
  }

  const registry = readRegistry();
  const existingSlugs = registry.tools.map(t => t.slug);
  const existingHeadlines = registry.tools.map(t => t.headline.toLowerCase());

  // Duplicate topic guard
  const nicheTokens = cleanNiche.toLowerCase().split(/\s+/).filter(w => w.length > 3);
  const duplicateSlug = existingSlugs.find(slug => {
    if (slug.includes(toKebabSlug(cleanNiche))) return true;
    const matches = nicheTokens.filter(t => slug.includes(t));
    return nicheTokens.length >= 2 && matches.length === nicheTokens.length;
  });

  if (duplicateSlug) {
    return {
      ok: false,
      error: `BLOCKED: Niche "${cleanNiche}" overlaps with existing micro-tool slug "${duplicateSlug}".`
    };
  }

  const brief = {
    run_id: runId,
    niche: cleanNiche,
    existing_slugs: existingSlugs,
    existing_headlines: existingHeadlines,
    team_memory_loaded: teamMd.length > 0,
    prompt_loaded: prompt.length > 0
  };

  return {
    ok: true,
    brief,
    handoffToRegScout: createHandoff({
      from: 'lead',
      to: 'reg-scout',
      runId,
      round,
      done: `Validated niche "${cleanNiche}" against ${existingSlugs.length} existing tools and loaded team.md.`,
      attached: ['brief', 'agent-team/team.md', 'agent-team/verified-regs.json'],
      stillOpen: 'Need official verified EU regulations, EN standards, packaging codes, and safety warnings.',
      checkFirst: 'Confirm niche does not require notified-body medical/PPE Cat III certification and verify exact EUR-Lex URLs.'
    }),
    handoffToFunnelWriter: createHandoff({
      from: 'lead',
      to: 'funnel-writer',
      runId,
      round,
      done: `Validated niche "${cleanNiche}" as non-duplicate and loaded existing tool tone from tools-registry.json.`,
      attached: ['brief', 'agent-team/team.md', 'public/data/tools-registry.json'],
      stillOpen: 'Need SEO slug, title, headline, realistic seller defaults, and 3 niche FAQs with {{PRIMARY_REG}} placeholders.',
      checkFirst: 'Confirm proposed slug is absent from existing_slugs and avoid guessing any EU article numbers.'
    })
  };
}

// ============================================================================
// AGENT 2: REG SCOUT (Parallel Specialist)
// ============================================================================
async function runRegScout({ brief, handoff, fixNotes = [] }) {
  assertValidHandoff(handoff, 'reg-scout');
  const teamMd = readTeamMemory();
  const prompt = readAgentPrompt('reg-scout');
  const catalog = readVerifiedRegs();

  const needle = brief.niche.toLowerCase();
  // Guard against high-liability medical/PPE categories requiring notified bodies
  if (/(medical device|implant|syringe|ppe cat|respirator|pharmaceutical|medicine)/i.test(needle)) {
    return {
      ok: false,
      blocked_reason: 'HIGH_LIABILITY_ASK_USER_FIRST',
      error: `BLOCKED: "${brief.niche}" falls under notified-body regulated medical/PPE categories. Ask user before drafting any template.`
    };
  }

  let matchedKey = Object.keys(catalog.niches).find(k => k.toLowerCase() === needle);
  if (!matchedKey) {
    matchedKey = Object.keys(catalog.niches).find(k => {
      const entry = catalog.niches[k];
      return (entry.keywords || []).some(kw => needle.includes(kw.toLowerCase()));
    });
  }

  if (!matchedKey) {
    return {
      ok: false,
      blocked_reason: 'BLOCKED_UNVERIFIED',
      error: `BLOCKED_UNVERIFIED: No verified EUR-Lex regulatory spec found for "${brief.niche}" in agent-team/verified-regs.json. Add verified official EU citations first—Reg Scout never guesses article numbers.`
    };
  }

  const verified = catalog.niches[matchedKey];
  const complianceSpec = {
    niche: brief.niche,
    matched_catalog_key: matchedKey,
    slug_hint: verified.slug_hint,
    tab_label: verified.tab_label,
    primary_reg_short: verified.primary_reg_short,
    regulations: verified.regulations,
    packaging_codes: verified.packaging_codes,
    material_default: verified.material_default,
    safety_warning_template: verified.safety_warning_template,
    legal_caveats: verified.legal_caveats,
    backend: 'verified-eur-lex-catalog',
    fix_notes_applied: fixNotes,
    team_memory_read: teamMd.length > 0,
    prompt_read: prompt.length > 0
  };

  return {
    ok: true,
    complianceSpec,
    handoff: createHandoff({
      from: 'reg-scout',
      to: 'tool-wirer',
      runId: brief.run_id,
      round: handoff.round,
      done: `Verified ${verified.regulations.length} official EU laws/standards and ${verified.packaging_codes.length} packaging codes for "${brief.niche}".`,
      attached: ['compliance_spec.json', 'agent-team/verified-regs.json'],
      stillOpen: 'Awaiting merge with Funnel Writer SEO pack; legal text must be injected verbatim.',
      checkFirst: 'Verify every regulation entry keeps its exact ID and official eur-lex.europa.eu / ec.europa.eu source_url.'
    })
  };
}

// ============================================================================
// AGENT 3: FUNNEL WRITER (Parallel Specialist)
// ============================================================================
const NICHE_COPY_PRESETS = {
  'handmade wooden toys': {
    slug: 'wooden-toys-en71-gpsr-generator',
    tab_label: 'Wooden Toys EN 71 Tool',
    title: 'EU Wooden Toy Safety (EN 71 & GPSR) Generator — VeriPass EU',
    kicker: 'FREE HANDMADE TOY MAKER UTILITY • {{PRIMARY_REG}}',
    headline: 'Free EU Wooden Toy Safety (EN 71 & GPSR) Disclosure Generator',
    subtitle: 'Build Regulation (EU) 2023/988 Article 19 disclosures, age warnings, and CE traceability blocks for Etsy & Shopify wooden toys in seconds.',
    prod: 'Montessori Beechwood Stacking Rainbow (SKU-WT-301)',
    batch: 'BATCH-2026-11T • Handcrafted in Kraków, Poland',
    faqs: [
      {
        question: 'Which EU rules apply to handmade wooden toys sold on Etsy or Shopify?',
        answer: 'Wooden toys sold to EU consumers fall under {{PRIMARY_REG}} alongside Regulation (EU) 2023/988 (GPSR) Article 19 online listing requirements, covering mechanical/choking safety, flammability, finish chemical migration, CE marking, and operator traceability.'
      },
      {
        question: 'Will wooden toys need a Digital Product Passport in the EU?',
        answer: 'Yes—under {{PRIMARY_REG}}, EU toy legislation is transitioning to mandatory Digital Product Passports linking compliance records, safety warnings, and traceability data via a scannable data carrier such as a QR code.'
      },
      {
        question: 'What must appear in the Etsy "Product Safety" section for wooden toys?',
        answer: 'Include the manufacturer name, postal and electronic address, EU Responsible Person (if based outside the EU), SKU/batch identifier, age/choking warnings required under {{PRIMARY_REG}}, and non-toxic finish/material details.'
      }
    ]
  },
  'handmade jewelry': {
    slug: 'handmade-jewelry-reach-gpsr-generator',
    tab_label: 'Jewelry REACH Tool',
    title: 'EU Handmade Jewelry REACH & GPSR Generator — VeriPass EU',
    kicker: 'FREE JEWELRY MAKER UTILITY • {{PRIMARY_REG}}',
    headline: 'Free EU Handmade Jewelry REACH & GPSR Disclosure Generator',
    subtitle: 'Format nickel/lead/cadmium REACH declarations and EU GPSR Article 19 disclosures for Etsy & Shopify jewelry listings in seconds.',
    prod: 'Hammered 925 Recycled Silver Stud Earrings (SKU-JW-112)',
    batch: 'BATCH-2026-11J • Handcrafted in Lisbon, Portugal',
    faqs: [
      {
        question: 'What does EU REACH require for handmade jewelry sold online?',
        answer: 'Under {{PRIMARY_REG}}, jewelry placed on the EU market must stay within strict Annex XVII limits for nickel release, lead, and cadmium, while online listings must display manufacturer, EU Responsible Person, and safety information.'
      },
      {
        question: 'Do solo Etsy jewelers need an EU Responsible Person?',
        answer: 'Yes—if you manufacture or ship jewelry from outside the EU into EU Member States, {{PRIMARY_REG}} requires naming an EU-based Responsible Person with postal and electronic contact details on every listing.'
      },
      {
        question: 'How should jewelry gift boxes be labelled for EU recycling?',
        answer: 'Identify your jewelry box material using EU Decision 97/129/EC codes (such as PAP 21 for paperboard boxes) along with local consumer sorting cues like France Triman.'
      }
    ]
  },
  'artisan cosmetics': {
    slug: 'artisan-cosmetics-1223-gpsr-generator',
    tab_label: 'Cosmetics 1223/2009 Tool',
    title: 'EU Artisan Cosmetics 1223/2009 & GPSR Generator — VeriPass EU',
    kicker: 'FREE INDIE SKINCARE UTILITY • {{PRIMARY_REG}}',
    headline: 'Free EU Artisan Cosmetics (1223/2009) & GPSR Disclosure Generator',
    subtitle: 'Structure INCI ingredient blocks, EU Responsible Person details, and GL 72 packaging sorting info for handmade skincare and soaps.',
    prod: 'Botanical Shea & Jojoba Hand Balm 60ml (SKU-CS-405)',
    batch: 'BATCH-2026-11C • Small-Batch Blended in Lyon, France',
    faqs: [
      {
        question: 'Does GPSR replace the EU Cosmetics Regulation for handmade soaps and balms?',
        answer: 'No—finished cosmetics are governed primarily by {{PRIMARY_REG}}, which mandates an EU Responsible Person, Cosmetic Product Safety Report (CPSR), Product Information File (PIF), CPNP notification, and INCI labelling.'
      },
      {
        question: 'What details should appear on an Etsy or Shopify skincare listing for EU buyers?',
        answer: 'Display the Responsible Person address and email, batch traceability format, INCI ingredient list, usage precautions required under {{PRIMARY_REG}}, and packaging recycling codes.'
      },
      {
        question: 'Can a QR Digital Product Passport hold multilingual skincare instructions?',
        answer: 'Yes—hosting translations and packaging recycling instructions via a QR passport supplements your physical label and reduces support questions across EU markets.'
      }
    ]
  },
  'ceramic tableware': {
    slug: 'ceramic-tableware-1935-gpsr-generator',
    tab_label: 'Ceramics 1935/2004 Tool',
    title: 'EU Ceramic Tableware 1935/2004 & GPSR Generator — VeriPass EU',
    kicker: 'FREE POTTERY & TABLEWARE UTILITY • {{PRIMARY_REG}}',
    headline: 'Free EU Ceramic Tableware Food-Contact & GPSR Generator',
    subtitle: 'Create EU food-contact safety statements, glaze care notices, and GPSR Article 19 disclosures for handmade mugs, bowls, and plates.',
    prod: 'Wheel-Thrown Stoneware Pour-Over Mug 320ml (SKU-CR-219)',
    batch: 'BATCH-2026-11P • Kiln-Fired in Valencia, Spain',
    faqs: [
      {
        question: 'What EU rules apply to handmade ceramic mugs and plates?',
        answer: 'Food-contact pottery sold in the EU is covered by {{PRIMARY_REG}}, requiring safe food-contact glazes, traceability, proper usage warnings, and Article 19 distance-selling operator disclosures.'
      },
      {
        question: 'What safety notices should ceramic sellers include on EU listings?',
        answer: 'State food-contact suitability (glass-and-fork symbol where applicable), thermal shock or microwave/dishwasher limits, and manufacturer/EU Responsible Person details per {{PRIMARY_REG}}.'
      },
      {
        question: 'How should pottery shipping cartons be coded for EU recycling?',
        answer: 'Specify corrugated cardboard cartons using EU Decision 97/129/EC code PAP 20 alongside clear paper recycling guidance for France Triman and Italy CONAI.'
      }
    ]
  }
};

async function runFunnelWriter({ brief, handoff, fixNotes = [] }) {
  assertValidHandoff(handoff, 'funnel-writer');
  const teamMd = readTeamMemory();
  const prompt = readAgentPrompt('funnel-writer');
  const nicheKey = brief.niche.toLowerCase();

  let pack = NICHE_COPY_PRESETS[nicheKey];
  let backend = 'local-seo-preset';

  // Optional live Gemini mode when user explicitly sets GEMINI_API_KEY in env
  if (isGeminiConfigured()) {
    const llmRes = await generateJson({
      systemPrompt: prompt,
      userData: {
        niche: brief.niche,
        existing_slugs: brief.existing_slugs,
        fix_notes: fixNotes,
        required_schema: {
          slug: 'kebab-case 3-6 words',
          tab_label: 'short nav label <= 26 chars',
          title: 'SEO title <= 72 chars ending with — VeriPass EU',
          kicker: 'uppercase kicker using {{PRIMARY_REG}}',
          headline: 'clear H1 headline',
          subtitle: '1-sentence seller-focused subtitle',
          prod: 'realistic indie product name + SKU',
          batch: 'realistic BATCH-2026-XX • origin',
          faqs: 'array of exactly 3 { question, answer } using {{PRIMARY_REG}} placeholder'
        }
      }
    });
    if (llmRes.used && llmRes.data && llmRes.data.slug && Array.isArray(llmRes.data.faqs) && llmRes.data.faqs.length === 3) {
      pack = llmRes.data;
      backend = `gemini-api:${llmRes.model}`;
    }
  }

  if (!pack) {
    const baseSlug = `${toKebabSlug(brief.niche)}-eu-gpsr-generator`;
    pack = {
      slug: baseSlug,
      tab_label: `${brief.niche.slice(0, 18)} Tool`,
      title: `EU ${brief.niche} GPSR Disclosure Generator — VeriPass EU`.slice(0, 72),
      kicker: `FREE INDIE SELLER UTILITY • {{PRIMARY_REG}}`,
      headline: `Free EU ${brief.niche} GPSR & Compliance Disclosure Generator`,
      subtitle: `Create Regulation (EU) 2023/988 Article 19 safety disclosures and packaging recycling blocks for ${brief.niche} sold on Etsy and Shopify.`,
      prod: `Artisan ${brief.niche} (SKU-EU-101)`,
      batch: 'BATCH-2026-11 • Crafted in EU',
      faqs: [
        {
          question: `What EU rules apply to ${brief.niche} sold on Etsy and Shopify?`,
          answer: `Distance-sold ${brief.niche} offered to EU consumers must satisfy {{PRIMARY_REG}} and include manufacturer, EU Responsible Person, batch traceability, and safety disclosures.`
        },
        {
          question: `What belongs in the Etsy Product Safety section for ${brief.niche}?`,
          answer: `Provide legal manufacturer name and postal/email address, EU Responsible Person details if outside the EU, SKU/batch traceability, and applicable warnings under {{PRIMARY_REG}}.`
        },
        {
          question: `Why add a QR Digital Product Passport for ${brief.niche}?`,
          answer: `A hosted QR passport keeps multilingual safety notices, material breakdowns, and packaging recycling codes up to date without reprinting inserts.`
        }
      ]
    };
  }

  // Enforce title length constraint if Checker sent back a fix note
  let finalTitle = String(pack.title || '').trim();
  if (finalTitle.length > 72) {
    finalTitle = `${finalTitle.slice(0, 69)}...`;
  }

  const seoCopyPack = {
    slug: toKebabSlug(pack.slug),
    tab_label: String(pack.tab_label || '').trim(),
    title: finalTitle,
    kicker: String(pack.kicker || '').trim(),
    headline: String(pack.headline || '').trim(),
    subtitle: String(pack.subtitle || '').trim(),
    prod: String(pack.prod || '').trim(),
    batch: String(pack.batch || '').trim(),
    faqs: pack.faqs,
    cta_angle: 'Save & Host 3 Product Passports Free',
    backend,
    fix_notes_applied: fixNotes,
    team_memory_read: teamMd.length > 0,
    prompt_read: prompt.length > 0
  };

  return {
    ok: true,
    seoCopyPack,
    handoff: createHandoff({
      from: 'funnel-writer',
      to: 'tool-wirer',
      runId: brief.run_id,
      round: handoff.round,
      done: `Drafted SEO copy pack for slug "${seoCopyPack.slug}" (${seoCopyPack.faqs.length} FAQs, title ${seoCopyPack.title.length} chars) via ${backend}.`,
      attached: ['seo_copy_pack.json'],
      stillOpen: 'FAQs and kicker contain {{PRIMARY_REG}} placeholders that Tool Wirer must resolve from Reg Scout.',
      checkFirst: 'Confirm slug uniqueness and verify all {{PRIMARY_REG}} placeholders resolve cleanly.'
    })
  };
}

// ============================================================================
// AGENT 1 (JOIN): LEAD JOINS PARALLEL SPECIALISTS
// ============================================================================
function runLeadJoin({ brief, regResult, writerResult, round }) {
  return createHandoff({
    from: 'lead',
    to: 'tool-wirer',
    runId: brief.run_id,
    round,
    done: `Joined parallel outputs from Reg Scout (${regResult.complianceSpec.regulations.length} verified laws) and Funnel Writer (slug "${writerResult.seoCopyPack.slug}").`,
    attached: ['compliance_spec.json', 'seo_copy_pack.json', 'public/data/tools-registry.json'],
    stillOpen: 'Need deterministic merge into tools-registry.json and real local verification (SSR HTML + sitemap + npm test).',
    checkFirst: 'Confirm git branch is not main, inject Reg Scout legal fields verbatim, and attach raw test output.'
  });
}

// ============================================================================
// AGENT 4: TOOL WIRER — Deterministic Merge + Live Local Verification
// ============================================================================
function resolvePlaceholders(text, primaryRegShort) {
  return String(text || '').replace(/\{\{PRIMARY_REG\}\}/g, primaryRegShort);
}

async function runLiveServerAndTests(targetSlug) {
  // Check whether qrcode dependency is available before spawning server/index.js
  try {
    require.resolve('qrcode', { paths: [REPO_ROOT] });
  } catch {
    return {
      ran: false,
      exit_code: 1,
      blocker: 'MISSING_NODE_MODULES_QRCODE',
      stdout: '',
      stderr: 'Cannot start server/index.js: existing package.json dependency "qrcode" is not installed (node_modules missing). Ask user before running npm install.'
    };
  }

  return new Promise(resolve => {
    const serverProc = spawn(process.execPath, [path.join(REPO_ROOT, 'server', 'index.js')], {
      cwd: REPO_ROOT,
      env: { ...process.env, PORT: '4173' },
      stdio: ['ignore', 'pipe', 'pipe']
    });

    let serverStdout = '';
    let serverStderr = '';
    let finished = false;

    const cleanup = (result) => {
      if (finished) return;
      finished = true;
      try { serverProc.kill('SIGTERM'); } catch {}
      resolve(result);
    };

    const timeout = setTimeout(() => {
      cleanup({
        ran: true,
        exit_code: 1,
        stdout: serverStdout,
        stderr: `${serverStderr}\nTimed out waiting for server/test.js`.trim()
      });
    }, 15_000);

    serverProc.stdout.on('data', chunk => {
      serverStdout += chunk.toString();
      if (serverStdout.includes('VeriPass EU Production Server running')) {
        const testProc = spawn(process.execPath, [path.join(REPO_ROOT, 'server', 'test.js')], {
          cwd: REPO_ROOT,
          stdio: ['ignore', 'pipe', 'pipe']
        });
        let testOut = '';
        let testErr = '';
        testProc.stdout.on('data', d => { testOut += d.toString(); });
        testProc.stderr.on('data', d => { testErr += d.toString(); });
        testProc.on('close', code => {
          clearTimeout(timeout);
          cleanup({
            ran: true,
            exit_code: code,
            verified_slug: targetSlug,
            stdout: testOut.trim(),
            stderr: testErr.trim()
          });
        });
      }
    });

    serverProc.stderr.on('data', chunk => { serverStderr += chunk.toString(); });
    serverProc.on('close', code => {
      if (!finished) {
        clearTimeout(timeout);
        cleanup({
          ran: true,
          exit_code: code || 1,
          stdout: serverStdout.trim(),
          stderr: serverStderr.trim() || 'Server exited unexpectedly before tests ran.'
        });
      }
    });
  });
}

async function runToolWirer({ brief, handoff, complianceSpec, seoCopyPack, dryRun = false }) {
  assertValidHandoff(handoff, 'tool-wirer');
  const teamMd = readTeamMemory();
  const prompt = readAgentPrompt('tool-wirer');
  const branch = getCurrentGitBranch();

  const mergedTool = {
    slug: seoCopyPack.slug,
    tab_label: seoCopyPack.tab_label || complianceSpec.tab_label,
    title: seoCopyPack.title,
    kicker: resolvePlaceholders(seoCopyPack.kicker, complianceSpec.primary_reg_short),
    headline: seoCopyPack.headline,
    subtitle: seoCopyPack.subtitle,
    prod: seoCopyPack.prod,
    batch: seoCopyPack.batch,
    mat: complianceSpec.material_default,
    warn: complianceSpec.safety_warning_template,
    regulations: complianceSpec.regulations,
    faqs: seoCopyPack.faqs.map(f => ({
      question: resolvePlaceholders(f.question, complianceSpec.primary_reg_short),
      answer: resolvePlaceholders(f.answer, complianceSpec.primary_reg_short)
    })),
    legal_disclaimer: complianceSpec.legal_caveats
  };

  const registry = readRegistry();
  const existingIdx = registry.tools.findIndex(t => t.slug === mergedTool.slug);
  if (existingIdx >= 0) {
    registry.tools[existingIdx] = mergedTool;
  } else {
    registry.tools.push(mergedTool);
  }

  let wroteRegistry = false;
  if (!dryRun) {
    if (branch === 'main' || branch === 'master') {
      return {
        ok: false,
        error: `BLOCKED: Refusing to modify files directly on "${branch}". Switch to a local feature branch first.`
      };
    }
    fs.writeFileSync(REGISTRY_PATH, `${JSON.stringify(registry, null, 2)}\n`, 'utf-8');
    wroteRegistry = true;
  }

  const testRun = dryRun
    ? { ran: false, exit_code: 0, stdout: 'Skipped live server test due to --dry-run', stderr: '' }
    : await runLiveServerAndTests(mergedTool.slug);

  return {
    ok: true,
    branch,
    wrote_registry: wroteRegistry,
    mergedTool,
    total_tools_count: registry.tools.length,
    testRun,
    team_memory_read: teamMd.length > 0,
    prompt_read: prompt.length > 0,
    handoff: createHandoff({
      from: 'tool-wirer',
      to: 'checker',
      runId: brief.run_id,
      round: handoff.round,
      done: `${dryRun ? '[DRY-RUN] Built' : 'Wired'} "/tools/${mergedTool.slug}" into tools-registry.json (total: ${registry.tools.length} tools) on branch "${branch}".`,
      attached: ['public/data/tools-registry.json', 'raw_test_log'],
      stillOpen: testRun.exit_code === 0 ? 'None' : (testRun.blocker || 'Live test execution failed—inspect raw stderr.'),
      checkFirst: 'Diff mergedTool against complianceSpec verbatim and verify raw test output exited with code 0.'
    })
  };
}

// ============================================================================
// AGENT 5: CHECKER — Independent Verification & 1–5 Scoring
// ============================================================================
function runChecker({ brief, handoff, complianceSpec, seoCopyPack, wirerResult, round, dryRun = false }) {
  assertValidHandoff(handoff, 'checker');
  const teamMd = readTeamMemory();
  const prompt = readAgentPrompt('checker');
  const merged = wirerResult.mergedTool;
  const checks = [];
  const exactFixes = [];

  const addCheck = (agent, id, label, passed, evidence, fixInstruction) => {
    checks.push({ agent, id, label, passed: Boolean(passed), evidence });
    if (!passed) {
      exactFixes.push({ agent, id, fix: fixInstruction, evidence });
    }
  };

  // --- Reg Scout Checks ---
  const allUrlsOfficial = Array.isArray(complianceSpec.regulations) &&
    complianceSpec.regulations.length > 0 &&
    complianceSpec.regulations.every(r =>
      r.id && /^https:\/\/(eur-lex\.europa\.eu|single-market-economy\.ec\.europa\.eu)\//.test(r.source_url || '')
    );
  addCheck(
    'reg-scout',
    'reg_official_urls',
    'All regulations have exact IDs and official EUR-Lex/EC URLs',
    allUrlsOfficial,
    `${complianceSpec.regulations.length} regulations checked`,
    'Replace any non-official or missing source_url with an official eur-lex.europa.eu or ec.europa.eu link.'
  );

  const hasValidPkgCode = Array.isArray(complianceSpec.packaging_codes) &&
    complianceSpec.packaging_codes.some(p => EU_PACKAGING_CODE_RE.test(p.code || ''));
  addCheck(
    'reg-scout',
    'reg_packaging_code',
    'Uses valid EU Decision 97/129/EC packaging code',
    hasValidPkgCode,
    complianceSpec.packaging_codes.map(p => p.code).join(', '),
    'Provide a valid EU Decision 97/129/EC code such as PAP 21, GL 72, or FOR 50.'
  );

  const hasDisclaimer = /not\s+(constitute\s+formal\s+legal\s+advice|replace)/i.test(complianceSpec.legal_caveats || '');
  addCheck(
    'reg-scout',
    'reg_legal_caveat',
    'Includes merchant-declared non-legal-advice caveat',
    hasDisclaimer,
    complianceSpec.legal_caveats,
    'Add an explicit disclaimer that disclosures are merchant-declared formatting templates, not legal advice.'
  );

  // --- Funnel Writer Checks ---
  const validSlug = /^[a-z0-9]+(?:-[a-z0-9]+){2,6}$/.test(seoCopyPack.slug);
  addCheck(
    'funnel-writer',
    'seo_slug_format',
    'Slug is lowercase kebab-case (3–7 segments)',
    validSlug,
    seoCopyPack.slug,
    'Rewrite slug as lowercase kebab-case with 3 to 6 words.'
  );

  const validTitleLen = seoCopyPack.title.length >= 25 && seoCopyPack.title.length <= 72;
  addCheck(
    'funnel-writer',
    'seo_title_length',
    'Title is concise (25–72 chars)',
    validTitleLen,
    `${seoCopyPack.title.length} chars: "${seoCopyPack.title}"`,
    'Shorten or clarify title to stay between 25 and 72 characters.'
  );

  const hasThreeFaqs = Array.isArray(seoCopyPack.faqs) && seoCopyPack.faqs.length === 3;
  addCheck(
    'funnel-writer',
    'seo_three_faqs',
    'Includes exactly 3 niche-specific FAQs',
    hasThreeFaqs,
    `${(seoCopyPack.faqs || []).length} FAQs`,
    'Provide exactly 3 niche-specific FAQs tailored to Etsy/Shopify EU sellers.'
  );

  const allCopyText = JSON.stringify(merged);
  const noForbiddenClaims = !FORBIDDEN_CLAIMS.some(re => re.test(allCopyText));
  addCheck(
    'funnel-writer',
    'seo_no_immunity_claims',
    'Never claims guaranteed compliance or legal immunity',
    noForbiddenClaims,
    noForbiddenClaims ? 'Clean' : 'Forbidden claim phrase detected',
    'Remove any wording promising guaranteed compliance or legal immunity.'
  );

  // --- Tool Wirer Checks ---
  const verbatimLegal = merged.warn === complianceSpec.safety_warning_template &&
    merged.legal_disclaimer === complianceSpec.legal_caveats &&
    JSON.stringify(merged.regulations) === JSON.stringify(complianceSpec.regulations);
  addCheck(
    'tool-wirer',
    'wirer_verbatim_legal',
    'Legal warning, citations, and disclaimer injected verbatim',
    verbatimLegal,
    verbatimLegal ? 'Exact match with compliance_spec.json' : 'Mismatch detected',
    'Copy complianceSpec.regulations, safety_warning_template, and legal_caveats without edits.'
  );

  const noUnresolvedTokens = !/\{\{[^}]+\}\}/.test(JSON.stringify(merged));
  addCheck(
    'tool-wirer',
    'wirer_no_placeholders',
    'Zero unresolved {{...}} placeholders remain',
    noUnresolvedTokens,
    noUnresolvedTokens ? 'All placeholders resolved' : 'Found unresolved {{...}} token',
    'Resolve every {{PRIMARY_REG}} placeholder from complianceSpec.primary_reg_short.'
  );

  const nonMainBranch = wirerResult.branch !== 'main' && wirerResult.branch !== 'master';
  addCheck(
    'tool-wirer',
    'wirer_feature_branch',
    'Changes isolated on non-main feature branch',
    nonMainBranch,
    `branch: ${wirerResult.branch}`,
    'Switch to a local feature branch before modifying repository files.'
  );

  const testsPassed = dryRun ? true : (wirerResult.testRun.ran && wirerResult.testRun.exit_code === 0);
  addCheck(
    'tool-wirer',
    'wirer_live_tests',
    dryRun ? 'Dry-run mode (live server test deferred)' : 'Live server + npm test suite exited with code 0',
    testsPassed,
    dryRun
      ? 'dry-run'
      : `ran=${wirerResult.testRun.ran}, exit_code=${wirerResult.testRun.exit_code}${wirerResult.testRun.stderr ? `, stderr=${wirerResult.testRun.stderr}` : ''}`,
    wirerResult.testRun.blocker === 'MISSING_NODE_MODULES_QRCODE'
      ? 'Ask user permission to run npm install (for existing package.json dependency qrcode), then re-run Tool Wirer.'
      : 'Fix failing assertions in server/test.js or public/data/tools-registry.json and re-run.'
  );

  // Compute strict 1–5 score
  const failed = checks.filter(c => !c.passed);
  const criticalFailed = failed.some(c =>
    ['reg_official_urls', 'reg_legal_caveat', 'seo_no_immunity_claims', 'wirer_verbatim_legal', 'wirer_no_placeholders', 'wirer_live_tests'].includes(c.id)
  );

  let score = 5;
  if (failed.length === 0) {
    score = 5;
  } else if (!criticalFailed && failed.length === 1) {
    score = 4;
  } else if (failed.length === 1) {
    score = 3;
  } else if (failed.length === 2) {
    score = 2;
  } else {
    score = 1;
  }

  const passed = score >= 4;
  const routeBackTo = passed ? null : exactFixes[0].agent;

  return {
    score,
    passed,
    round,
    checks,
    route_back_to: routeBackTo,
    exact_fixes: exactFixes,
    team_memory_read: teamMd.length > 0,
    prompt_read: prompt.length > 0,
    handoff: createHandoff({
      from: 'checker',
      to: passed || round >= 2 ? 'lead' : routeBackTo,
      runId: brief.run_id,
      round,
      done: `Scored run ${score}/5 (${checks.length - failed.length}/${checks.length} checks passed).`,
      attached: ['checker_report.json'],
      stillOpen: failed.length === 0 ? 'None' : failed.map(f => `${f.id}: ${f.evidence}`).join('; '),
      checkFirst: passed
        ? 'Present 5-line report to user and request approval before pushing or opening a PR.'
        : (round >= 2 ? 'Escalate unresolved Round 2 failures to user transparently.' : `Apply exact fix for ${exactFixes[0].id} and resubmit.`)
    })
  };
}

// ============================================================================
// AGENT 1 (FINALIZE): LOGGING, TEAM.MD UPDATE & 5-LINE REPORT
// ============================================================================
function runLeadFinalize({ runRecord, dryRun = false }) {
  if (!fs.existsSync(LOGS_DIR)) {
    fs.mkdirSync(LOGS_DIR, { recursive: true });
  }
  const slugPart = runRecord.slug || toKebabSlug(runRecord.niche || 'blocked');
  const logFile = `run-${runRecord.run_id}-${slugPart}.json`;
  const logPath = path.join(LOGS_DIR, logFile);
  fs.writeFileSync(logPath, `${JSON.stringify(runRecord, null, 2)}\n`, 'utf-8');

  // Update team.md unless dryRun
  if (!dryRun) {
    const currentMd = readTeamMemory();
    const dateStr = new Date().toISOString().slice(0, 10);
    const statusLabel = runRecord.checker?.passed ? `PASSED (${runRecord.checker.score}/5)` : `BLOCKED (${runRecord.checker ? `${runRecord.checker.score}/5` : 'pre-check'})`;
    const lesson = runRecord.lesson || (runRecord.checker?.passed
      ? `Parallel Reg Scout + Funnel Writer merged cleanly into /tools/${slugPart} with 0 broken citations.`
      : `Halted cleanly: ${runRecord.block_reason || runRecord.checker?.exact_fixes?.[0]?.fix || 'see run log'}`);
    let updatedMd = currentMd.trimEnd() + `\n- **${dateStr} (${runRecord.run_id}):** Niche \`${runRecord.niche}\` -> ${statusLabel} in ${runRecord.rounds_used} round(s). Lesson: ${lesson}\n`;
    if (runRecord.checker?.passed) {
      const backlogBox = `- [ ] \`${runRecord.niche.toLowerCase()}\``;
      if (updatedMd.includes(backlogBox)) {
        updatedMd = updatedMd.replace(backlogBox, `- [x] \`${runRecord.niche.toLowerCase()}\``);
      }
    }
    fs.writeFileSync(TEAM_MD_PATH, updatedMd, 'utf-8');
  }

  const scoreText = runRecord.checker ? `${runRecord.checker.score}/5 (${runRecord.checker.passed ? 'PASS' : 'BLOCKED'})` : 'N/A (halted before Checker)';
  const sentBackText = runRecord.bounces.length > 0
    ? runRecord.bounces.map(b => `Round ${b.round} -> ${b.agent} (${b.reason})`).join('; ')
    : 'None';

  let whatGotDone;
  let whatNeedsYou;
  let nextStep;

  if (runRecord.checker?.passed) {
    whatGotDone = `${dryRun ? '[Dry-run] Validated' : 'Wired and tested'} /tools/${slugPart} in tools-registry.json on branch ${runRecord.branch} (${runRecord.total_tools_count} total tools).`;
    whatNeedsYou = dryRun
      ? 'Confirm to run without --dry-run and wire into tools-registry.json.'
      : `Review git diff on ${runRecord.branch} and approve if you want me to push and open a Draft PR.`;
    nextStep = dryRun
      ? `Run: node agent-team/run.js --niche "${runRecord.niche}"`
      : 'Say "approve PR" to publish a Draft PR, or pick a v2 improvement from the list.';
  } else {
    const firstFix = runRecord.checker?.exact_fixes?.[0]?.fix || runRecord.block_reason || 'Inspect run log.';
    whatGotDone = `Ran pipeline for "${runRecord.niche}" (${runRecord.rounds_used} round(s)) and logged full trace to agent-team/logs/${logFile}.`;
    whatNeedsYou = firstFix;
    nextStep = 'Approve the unblock step above, then re-run the single command.';
  }

  const fiveLineReport = [
    `1. Done: ${whatGotDone}`,
    `2. Checker score: ${scoreText}`,
    `3. Sent back: ${sentBackText}`,
    `4. Needs you: ${whatNeedsYou}`,
    `5. Next step: ${nextStep}`
  ];

  return { logPath, fiveLineReport };
}

// ============================================================================
// WEEKLY IMPROVEMENT LOOP (READ-ONLY PROPOSAL — NEVER AUTO-EDITS PROMPTS)
// ============================================================================
function runWeeklyReview() {
  if (!fs.existsSync(LOGS_DIR)) {
    return {
      runs_analyzed: 0,
      weakest_agent: null,
      proposal: 'No runs logged yet. Execute at least 1 run before the weekly review.'
    };
  }
  const files = fs.readdirSync(LOGS_DIR).filter(f => f.endsWith('.json')).sort();
  if (files.length === 0) {
    return {
      runs_analyzed: 0,
      weakest_agent: null,
      proposal: 'No runs logged yet. Execute at least 1 run before the weekly review.'
    };
  }

  const stats = {
    'reg-scout': { pass: 0, fail: 0, failures: [] },
    'funnel-writer': { pass: 0, fail: 0, failures: [] },
    'tool-wirer': { pass: 0, fail: 0, failures: [] }
  };

  for (const file of files) {
    const rec = JSON.parse(fs.readFileSync(path.join(LOGS_DIR, file), 'utf-8'));
    const checks = rec.checker?.checks || [];
    for (const c of checks) {
      if (!stats[c.agent]) continue;
      if (c.passed) stats[c.agent].pass++;
      else {
        stats[c.agent].fail++;
        stats[c.agent].failures.push(`${c.id} (${c.evidence})`);
      }
    }
  }

  const ranked = Object.entries(stats)
    .map(([agent, s]) => {
      const total = s.pass + s.fail;
      return { agent, ...s, total, pass_rate: total > 0 ? s.pass / total : 1 };
    })
    .sort((a, b) => a.pass_rate - b.pass_rate || b.fail - a.fail);

  const weakest = ranked[0];
  const proposal = weakest.fail > 0
    ? `Add a pre-flight check to agent-team/prompts/${weakest.agent}.md targeting its top failure (${weakest.failures[0]}). Nothing changed—reply YES to apply.`
    : `All logged checks passed (100% pass rate across ${files.length} run(s)). Proposed upgrade: add automated FAQ JSON-LD (FAQPage schema) validation to Funnel Writer + Checker. Nothing changed—reply YES to apply.`;

  return {
    runs_analyzed: files.length,
    agent_stats: ranked,
    weakest_agent: weakest.agent,
    proposal
  };
}

module.exports = {
  runLeadBrief,
  runRegScout,
  runFunnelWriter,
  runLeadJoin,
  runToolWirer,
  runChecker,
  runLeadFinalize,
  runWeeklyReview
};
