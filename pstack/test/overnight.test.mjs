import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import test from 'node:test';

const script = readFileSync(new URL('../skills/poteto-mode/scripts/overnight-audit.js', import.meta.url), 'utf8');
const args = { repository: 'octo/demo', prs: [42], expiresAt: Date.now() + 60_000 };
const launch = (args, state, runs) => runInNewContext(`(async () => {${script}\n})()`, { args, state, runs });

test('the audit role exposes only the GitHub PR reader', () => {
  const role = readFileSync(new URL('../agents/pstack-pr-auditor.md', import.meta.url), 'utf8');
  assert.equal(role.match(/^tools: (.+)$/m)?.[1], 'mcp:github/pull_request_read');
});

test('one-shot audit rejects expired, malformed and missionless grants before launch', async () => {
  const runs = { run: assert.fail };
  for (const bad of [{ prs: [] }, { prs: [0] }, { prs: [1, 1] }, { repository: 'a/b?inject' }, { expiresAt: 1 }]) {
    await assert.rejects(launch({ ...args, ...bad }, {}, runs), /audit grant/i);
  }
  await assert.rejects(launch(args, undefined, runs), /mission/i);
});

test('audit sends only the named PRs to a read-only role and saves its receipt', async () => {
  const saved = [];
  const state = { set: (...entry) => saved.push(entry) };
  const report = await launch(args, state, { run: (key, child) => {
    assert.equal(key, 'audit');
    assert.equal(child.agent, 'pstack-pr-auditor');
    assert.match(child.task, /octo\/demo/);
    assert.match(child.task, /42/);
    return { ok: true, runId: 'audit-1', output: 'PR 42: checks pending.' };
  } });
  assert.equal(report.runId, 'audit-1');
  assert.equal(saved[0][1].output, 'PR 42: checks pending.');
  await assert.rejects(launch(args, state, { run: () => ({ ok: false }) }), /did not complete/);
});
