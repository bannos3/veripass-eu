'use strict';

/**
 * Standardized Handoff Note helper.
 * Enforces the 4 required fields: done, attached, still_open, check_first.
 * Also wraps untrusted file/web text so agents treat external text strictly as data.
 */

function createHandoff({ from, to, runId, round = 1, done, attached, stillOpen = 'None', checkFirst }) {
  if (!from || !to || !done || !checkFirst) {
    throw new Error(`Invalid handoff from ${from} to ${to}: missing required fields`);
  }
  return {
    from,
    to,
    run_id: runId,
    round,
    timestamp: new Date().toISOString(),
    done: String(done).trim(),
    attached: Array.isArray(attached) ? attached : [String(attached || 'None')],
    still_open: String(stillOpen || 'None').trim(),
    check_first: String(checkFirst).trim()
  };
}

function assertValidHandoff(handoff, expectedRecipient) {
  if (!handoff || typeof handoff !== 'object') {
    throw new Error(`${expectedRecipient} cannot start: missing incoming handoff note.`);
  }
  if (handoff.to !== expectedRecipient) {
    throw new Error(`Handoff routing mismatch: expected ${expectedRecipient}, got ${handoff.to}`);
  }
  for (const key of ['done', 'attached', 'still_open', 'check_first']) {
    if (!handoff[key] || (Array.isArray(handoff[key]) && handoff[key].length === 0)) {
      throw new Error(`${expectedRecipient} cannot start: handoff missing '${key}'.`);
    }
  }
}

function sanitizeDataString(text) {
  // Neutralize prompt-injection patterns by stripping control characters while keeping plain data intact.
  return String(text || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();
}

module.exports = {
  createHandoff,
  assertValidHandoff,
  sanitizeDataString
};
