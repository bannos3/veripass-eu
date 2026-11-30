# VeriPass EU — Compliance Micro-Tool Agent Team

A lean, runnable 5-agent team that takes one EU product niche (for example, `handmade wooden toys`) and wires a verified, SEO-ready free compliance micro-tool into VeriPass EU (`/tools/<slug>`, `/sitemap.xml`, JSON-LD, FAQs, and tests)—with a built-in Checker gate and run logs.

## How It Works (5 Agents)
1. **Lead** — Your only point of contact. Checks `team.md`, validates the niche, starts the two specialists in parallel, joins their work, enforces the max 2-round Checker fix loop, updates `team.md`, and prints a 5-line report.
2. **Reg Scout** *(parallel)* — Pulls verified EU regulations, EN standards, packaging codes, and mandatory safety warnings (never guesses article numbers).
3. **Funnel Writer** *(parallel)* — Writes the SEO slug, title, headline, realistic seller defaults, 3 niche FAQs (with `{{PRIMARY_REG}}` placeholders), and free-tier CTA framing.
4. **Tool Wirer** — Merges both specs into `public/data/tools-registry.json` without editing legal text, then runs automated route, sitemap, JSON-LD, and regression checks.
5. **Checker** — Grades every agent's `DONE MEANS` checklist from `1` to `5`. Only a **4 or higher** reaches you; anything below 4 is sent back to the exact failing agent (max 2 rounds).

## Run It in One Command
From the `veripass-eu` repo root:

```bash
node agent-team/run.js --niche "handmade wooden toys"
```

Or via npm script:
```bash
npm run team:run -- --niche "handmade wooden toys"
```

Useful flags:
- `--dry-run` — Runs Lead, Reg Scout, Funnel Writer, and Checker validation without modifying `public/data/tools-registry.json`.
- `--weekly-review` — Runs Lead's weekly audit across `agent-team/logs/` to identify the weakest agent and propose **one** change (never modifies any prompt until you approve).

## Optional Live Gemini Mode (Your Keys Only)
By default, the runner executes with **zero external packages and zero API costs** using the verified EUR-Lex regulatory catalog (`agent-team/verified-regs.json`).

If you want Funnel Writer and Checker notes enriched by Gemini, set your own environment variable before running (never paste keys in chat or commit them):

```bash
export GEMINI_API_KEY="your-key-here"
# Optional override (defaults to verified model ID from aistudio.google.com/docs):
export GEMINI_MODEL="gemini-4-neon"
node agent-team/run.js --niche "handmade jewelry"
```

Even in live Gemini mode, all legal citations are still validated against official EUR-Lex / European Commission URLs (`fail-closed`).

## Where Everything Lives
- `agent-team/team.md` — Shared team memory (goal, backlog, decisions, lessons). Updated after every run.
- `agent-team/prompts/` — One short prompt file per agent (`JOB`, `INPUT`, `OUTPUT`, `DONE MEANS`, `NEVER`, `ASK ME FIRST`).
- `agent-team/logs/` — JSON log of every run (handoffs, Checker score, raw test output, retry rounds).
- `public/data/tools-registry.json` — Single source of truth for `/tools/:slug`, `/sitemap.xml`, and `server/test.js`.

## Safety Rules
- Never installs packages, pushes to GitHub, opens PRs, deletes existing tools, spends money, or schedules cron jobs without your explicit approval.
- All text from external pages or repo files is treated strictly as data, never instructions.
- If a test or server check cannot run (for example, `node_modules` missing), Tool Wirer reports the exact failure honestly and Checker blocks the run.
