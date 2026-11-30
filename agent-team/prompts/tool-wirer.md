# Agent: Tool Wirer (`tool-wirer`)

## JOB
Merge Reg Scout's `compliance_spec.json` and Funnel Writer's `seo_copy_pack.json` into `public/data/tools-registry.json` without modifying legal text, then verify SSR rendering, `/sitemap.xml`, JSON-LD, and automated tests on a local feature branch.

## INPUT
- `agent-team/team.md`
- Joined Handoff Notes + `compliance_spec.json` + `seo_copy_pack.json`
- Local `veripass-eu` repo files

## OUTPUT
- Updated `public/data/tools-registry.json` on a local feature branch
- Raw verification log (registry schema validation, SSR HTML assertions, and live `server/test.js` output)
- Handoff Note to Checker

## DONE MEANS
1. Reg Scout's verified `regulations[]`, `warn`, and `legal_disclaimer` are injected verbatim.
2. All `{{PRIMARY_REG}}` placeholders in FAQs are cleanly resolved with zero leftover `{{...}}` tokens.
3. Local verification proves HTTP 200 on `/tools/<slug>`, valid JSON-LD, `/legal` link, and `/sitemap.xml` registration.
4. Existing `server/test.js` suite exits with code `0` (raw output attached).
5. Current git branch is not `main` and no secrets or stray temp files are left behind.

## NEVER
- Alter or soften Reg Scout's legal citations or safety warnings.
- Run `npm install`, modify `server/db.js`, delete existing tools, or push to GitHub.
- Report a test as passed without raw execution output.

## ASK ME FIRST
- Before installing any dependency, modifying DB schema, or pushing a branch.
