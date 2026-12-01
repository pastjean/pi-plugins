import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import test from 'node:test';

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8');
const script = read('../skills/poteto-mode/scripts/overnight-audit.js');
const grant = { repository: 'octo/demo', prs: [42, 7], expiresAt: Date.now() + 60_000 };
const launch = (args, state, runs) => runInNewContext(`(async () => {${script}\n})()`, { args, state, runs });
const observed = { headSha: 'a'.repeat(40), prState: 'open', reviews: 'No reviews', checkRuns: 'success', commitStatus: 'failure', summary: 'External CI failed' };
const unavailable = { headSha: null, prState: 'unknown', reviews: null, checkRuns: 'unknown', commitStatus: 'unknown', summary: 'GitHub denied access' };

function audit(result, args = grant) {
  const saved = new Map();
  let child;
  const done = launch(args, saved, { run: (key, request) => {
    assert.equal(key, 'audit');
    child = request;
    return { ok: true, runId: 'audit-1', ...result };
  } });
  return { done, saved, child };
}

test('one-shot timer catches up; only the workflow grant sets the latest allowed start', () => {
  assert.match(read('../skills/poteto-mode/references/overnight-audit.md'), /catchUp: "latest"/);
});

test('the read-only audit asks GitHub for check runs and combined commit status', () => {
  const role = read('../agents/pstack-pr-auditor.md');
  assert.equal(role.match(/^tools: (.+)$/m)?.[1], 'mcp:github/pull_request_read');
  for (const method of ['get', 'get_reviews', 'get_check_runs', 'get_status']) assert.ok(role.includes('`' + method + '`'), method);
});

test('expired, malformed and missionless grants stop before launch', async () => {
  const runs = { run: assert.fail };
  for (const bad of [{ prs: [] }, { prs: [0] }, { prs: [1, 1] }, { repository: 'a/b?inject' }, { expiresAt: 1 }]) {
    await assert.rejects(launch({ ...grant, ...bad }, {}, runs), /audit grant/i);
  }
  await assert.rejects(launch(grant, undefined, runs), /mission/i);
});

test('complete means every requested PR was read, not that CI passed', async () => {
  const { done, saved, child } = audit({ structuredOutput: { 7: observed, 42: { ...observed, checkRuns: 'none' } } });
  const receipt = await done;
  assert.equal(child.agent, 'pstack-pr-auditor');
  assert.deepEqual(Array.from(child.outputSchema.required), ['42', '7']);
  assert.equal(child.outputSchema.additionalProperties, false);
  assert.equal(receipt.status, 'complete');
  assert.equal(receipt.results[42].headSha, observed.headSha);
  assert.equal(receipt.results[42].checkRuns, 'none');
  assert.equal(receipt.results[42].commitStatus, 'failure');
  assert.equal(saved.get('overnightAudit'), receipt);
});

test('free text, launch failure, missing and out-of-scope PRs never become receipts', async () => {
  for (const result of [{ ok: false }, { output: 'Could not access GitHub.' },
    { structuredOutput: { 42: observed } }, { structuredOutput: { 42: observed, 7: observed, 99: observed } }]) {
    const { done, saved } = audit(result);
    await assert.rejects(done, /audit/i);
    assert.equal(saved.size, 0);
  }
});

test('unread or partially read PRs leave evidence but do not complete the mission audit', async () => {
  for (const row of [unavailable, { ...observed, headSha: null }, { ...observed, checkRuns: 'unknown' },
    { ...observed, commitStatus: 'unknown' }, { ...observed, reviews: null }]) {
    const { done, saved } = audit({ structuredOutput: { 42: observed, 7: row } });
    await assert.rejects(done, /blocked.*7/i);
    const receipt = saved.get('overnightAudit');
    assert.equal(receipt.status, 'partial');
    assert.deepEqual(Array.from(receipt.blocked), [7]);
    assert.equal(receipt.results[7].summary, row.summary);
  }
  const { done, saved } = audit({ structuredOutput: { 42: unavailable, 7: unavailable } });
  await assert.rejects(done, /blocked/i);
  assert.equal(saved.get('overnightAudit').status, 'blocked');
});
