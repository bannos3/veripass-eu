#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  runLeadBrief,
  runRegScout,
  runFunnelWriter,
  runLeadJoin,
  runToolWirer,
  runChecker,
  runLeadFinalize,
  runWeeklyReview
} = require('./lib/agents');

const REGISTRY_PATH = path.resolve(__dirname, '..', 'public', 'data', 'tools-registry.json');
const MAX_ROUNDS = 2;

function parseArgs(argv) {
  const args = { niche: '', dryRun: false, weeklyReview: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--niche' && argv[i + 1]) {
      args.niche = argv[++i];
    } else if (a === '--dry-run') {
      args.dryRun = true;
    } else if (a === '--weekly-review') {
      args.weeklyReview = true;
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  if (args.weeklyReview) {
    const review = runWeeklyReview();
    console.log('=== LEAD WEEKLY IMPROVEMENT REVIEW ===');
    console.log(`Runs analyzed: ${review.runs_analyzed}`);
    console.log(`Weakest agent: ${review.weakest_agent || 'N/A'}`);
    console.log(`Proposed single change: ${review.proposal}`);
    return;
  }

  if (!args.niche) {
    console.error('Usage: node agent-team/run.js --niche "handmade wooden toys" [--dry-run]');
    console.error('   or: node agent-team/run.js --weekly-review');
    process.exit(1);
  }

  const preRunRegistrySnapshot = fs.readFileSync(REGISTRY_PATH, 'utf-8');
  const runId = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const runRecord = {
    run_id: runId,
    niche: args.niche,
    dry_run: args.dryRun,
    started_at: new Date().toISOString(),
    rounds_used: 0,
    handoffs: [],
    bounces: [],
    checker: null,
    slug: null,
    branch: null,
    total_tools_count: null,
    rolled_back: false,
    block_reason: null
  };

  console.log(`[Lead] Starting run ${runId} for niche "${args.niche}"${args.dryRun ? ' (DRY-RUN)' : ''}...`);
  const leadBrief = runLeadBrief({ niche: args.niche, runId, round: 1 });
  if (!leadBrief.ok) {
    runRecord.block_reason = leadBrief.error;
    const { fiveLineReport } = runLeadFinalize({ runRecord, dryRun: args.dryRun });
    console.log('\n--- LEAD 5-LINE REPORT ---');
    console.log(fiveLineReport.join('\n'));
    process.exit(1);
  }

  runRecord.handoffs.push(leadBrief.handoffToRegScout, leadBrief.handoffToFunnelWriter);

  // Parallel specialist execution
  console.log('[Lead] Dispatching [Reg Scout] and [Funnel Writer] in parallel...');
  let [regResult, writerResult] = await Promise.all([
    runRegScout({ brief: leadBrief.brief, handoff: leadBrief.handoffToRegScout }),
    runFunnelWriter({ brief: leadBrief.brief, handoff: leadBrief.handoffToFunnelWriter })
  ]);

  if (!regResult.ok) {
    runRecord.block_reason = regResult.error;
    const { fiveLineReport } = runLeadFinalize({ runRecord, dryRun: args.dryRun });
    console.log('\n--- LEAD 5-LINE REPORT ---');
    console.log(fiveLineReport.join('\n'));
    process.exit(1);
  }

  runRecord.handoffs.push(regResult.handoff, writerResult.handoff);
  runRecord.slug = writerResult.seoCopyPack.slug;

  let checkerReport = null;
  let wirerResult = null;

  for (let round = 1; round <= MAX_ROUNDS; round++) {
    runRecord.rounds_used = round;
    console.log(`[Lead] Round ${round}/${MAX_ROUNDS}: Joining specialists -> [Tool Wirer]...`);
    const joinHandoff = runLeadJoin({ brief: leadBrief.brief, regResult, writerResult, round });
    runRecord.handoffs.push(joinHandoff);

    wirerResult = await runToolWirer({
      brief: leadBrief.brief,
      handoff: joinHandoff,
      complianceSpec: regResult.complianceSpec,
      seoCopyPack: writerResult.seoCopyPack,
      dryRun: args.dryRun
    });

    if (!wirerResult.ok) {
      runRecord.block_reason = wirerResult.error;
      break;
    }

    runRecord.branch = wirerResult.branch;
    runRecord.total_tools_count = wirerResult.total_tools_count;
    runRecord.handoffs.push(wirerResult.handoff);

    console.log(`[Tool Wirer] -> [Checker] Auditing all DONE MEANS checks...`);
    checkerReport = runChecker({
      brief: leadBrief.brief,
      handoff: wirerResult.handoff,
      complianceSpec: regResult.complianceSpec,
      seoCopyPack: writerResult.seoCopyPack,
      wirerResult,
      round,
      dryRun: args.dryRun
    });
    runRecord.handoffs.push(checkerReport.handoff);
    runRecord.checker = checkerReport;

    console.log(`[Checker] Round ${round} Score: ${checkerReport.score}/5 (${checkerReport.passed ? 'PASS' : 'FAIL'})`);

    if (checkerReport.passed || round >= MAX_ROUNDS) {
      break;
    }

    // Route back ONLY to the single failing agent with exact fix instructions
    const targetAgent = checkerReport.route_back_to;
    const fixStrings = checkerReport.exact_fixes.filter(f => f.agent === targetAgent).map(f => f.fix);
    runRecord.bounces.push({ round, agent: targetAgent, reason: fixStrings.join('; ') });
    console.log(`[Checker] Routing exact fix back to [${targetAgent}]: ${fixStrings.join('; ')}`);

    if (targetAgent === 'reg-scout') {
      regResult = await runRegScout({ brief: leadBrief.brief, handoff: checkerReport.handoff, fixNotes: fixStrings });
      if (!regResult.ok) {
        runRecord.block_reason = regResult.error;
        break;
      }
      runRecord.handoffs.push(regResult.handoff);
    } else if (targetAgent === 'funnel-writer') {
      writerResult = await runFunnelWriter({ brief: leadBrief.brief, handoff: checkerReport.handoff, fixNotes: fixStrings });
      runRecord.handoffs.push(writerResult.handoff);
    } else if (targetAgent === 'tool-wirer') {
      // If blocked by missing node_modules/qrcode, no point retrying without user permission to install
      if (wirerResult.testRun?.blocker === 'MISSING_NODE_MODULES_QRCODE') {
        runRecord.block_reason = wirerResult.testRun.stderr;
        break;
      }
    }
  }

  // Atomic rollback guard: never leave an unverified (< 4/5) tool in tools-registry.json
  if (!args.dryRun && !checkerReport?.passed) {
    fs.writeFileSync(REGISTRY_PATH, preRunRegistrySnapshot, 'utf-8');
    runRecord.rolled_back = true;
    console.log('[Lead] Rolled back public/data/tools-registry.json (Checker score < 4/5).');
  }

  runRecord.finished_at = new Date().toISOString();
  runRecord.raw_test_run = wirerResult?.testRun || null;
  const { logPath, fiveLineReport } = runLeadFinalize({ runRecord, dryRun: args.dryRun });

  console.log(`\n[Lead] Run log saved: ${logPath}`);
  console.log('\n--- LEAD 5-LINE REPORT ---');
  console.log(fiveLineReport.join('\n'));

  if (!checkerReport?.passed) {
    process.exit(1);
  }
}

main().catch(err => {
  console.error('[Lead] Fatal error:', err.message);
  process.exit(1);
});
