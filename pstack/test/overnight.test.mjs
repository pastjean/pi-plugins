import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { snapshot } from '../skills/poteto-mode/scripts/overnight-audit.mjs';

const entry = fileURLToPath(
  new URL('../skills/poteto-mode/scripts/overnight-audit.mjs', import.meta.url),
);
const sha = 'a'.repeat(40);
const page = (nodes, cursor = null) => ({
  nodes,
  pageInfo: { hasNextPage: cursor !== null, endCursor: cursor },
});
function response(pr, checks, reviews, head = sha) {
  return {
    data: {
      repository: {
        nameWithOwner: 'Octo/Demo',
        pullRequest: {
          number: pr,
          headRefOid: head,
          state: 'OPEN',
          reviewDecision: null,
          latestReviews: reviews,
          commits: { nodes: [{ commit: { oid: head, statusCheckRollup: { contexts: checks } } }] },
        },
      },
    },
  };
}
const check = { __typename: 'CheckRun', name: 'build', status: 'COMPLETED', conclusion: 'SUCCESS' };
const external = { __typename: 'StatusContext', context: 'external', state: 'FAILURE' };
const review = { author: { login: 'alice' }, state: 'APPROVED' };

test('one receipt reads only granted PRs and follows checks and reviews independently', async () => {
  const calls = [];
  const result = await snapshot('octo/demo', [42, 7], async (variables) => {
    const { owner, repo, pr, after, reviewAfter } = variables;
    calls.push([owner, repo, pr, after, reviewAfter]);
    if (pr === 7) throw Error('GitHub HTTP 403');
    return after
      ? response(pr, page([external]), page([review]))
      : response(pr, page([check], 'c1'), page([], 'r1'));
  });
  assert.deepEqual(calls, [
    ['octo', 'demo', 42, null, null],
    ['octo', 'demo', 42, 'c1', 'r1'],
    ['octo', 'demo', 7, null, null],
  ]);
  assert.equal(result.status, 'partial');
  assert.deepEqual(
    result.results[42].checks.map((c) => c.state),
    ['SUCCESS', 'FAILURE'],
  );
  assert.deepEqual(result.results[42].reviews, [{ reviewer: 'alice', state: 'APPROVED' }]);
  assert.equal(result.results[42].headSha, sha);
  assert.match(result.results[7].error, /403/);
});

test('a reviews-only second page does not reinterpret omitted check data', async () => {
  const r = await snapshot('octo/demo', [42], async ({ checks, reviews, reviewAfter }) => {
    assert.equal(reviews, true);
    const data = response(42, page([]), reviewAfter ? page([review]) : page([], 'r'));
    if (reviewAfter) {
      assert.equal(checks, false);
      delete data.data.repository.pullRequest.commits.nodes[0].commit.statusCheckRollup;
    } else data.data.repository.pullRequest.commits.nodes[0].commit.statusCheckRollup = null;
    return data;
  });
  assert.equal(r.status, 'complete');
  assert.deepEqual(r.results[42].checks, []);
  assert.equal(r.results[42].reviews.length, 1);
});

test('does not certify a mismatched head, identity, partial API response or broken pagination', async () => {
  for (const change of [
    (r) => {
      r.data.repository.nameWithOwner = 'other/demo';
    },
    (r) => {
      r.data.repository.pullRequest.number++;
    },
    (r) => {
      r.data.repository.pullRequest.commits.nodes[0].commit.oid = 'b'.repeat(40);
    },
    (r) => {
      r.errors = [{ message: 'not permitted' }];
    },
    (r) => {
      delete r.data.repository.pullRequest.latestReviews.nodes;
    },
    (r) => {
      r.data.repository.pullRequest.latestReviews.pageInfo = { hasNextPage: true, endCursor: null };
    },
  ]) {
    const r = response(42, page([]), page([]));
    change(r);
    assert.equal((await snapshot('octo/demo', [42], async () => r)).status, 'blocked');
  }
  for (const changedHead of [false, true]) {
    let calls = 0;
    const r = await snapshot('octo/demo', [42], async () =>
      response(42, page([], 'c1'), page([]), ++calls > 1 && changedHead ? 'b'.repeat(40) : sha),
    );
    assert.equal(calls, 2);
    assert.equal(r.status, 'blocked');
  }
});

test('fixed HTTPS reader, exclusive receipt, expiry and invalid grants through the CLI', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pstack-audit-'));
  try {
    const out = join(dir, 'receipt.json'),
      marker = join(dir, 'requested');
    const payload = response(42, page([]), page([]));
    const preload = `import assert from 'node:assert/strict'; import fs from 'node:fs'; globalThis.fetch = async (url, opts) => { assert.equal(url, 'https://api.github.com/graphql'); const body=JSON.parse(opts.body); assert.match(body.query, /^\\s*query /); assert.doesNotMatch(body.query, /mutation/); assert.equal(body.variables.pr,42); assert.equal(opts.redirect,'error'); fs.writeFileSync(${JSON.stringify(marker)}, String(Date.now())); return Response.json(${JSON.stringify(payload)}); };`;
    const now = Date.now(),
      iso = (n) => new Date(n).toISOString();
    const run = (prs, at, expires, hook = preload) =>
      spawnSync(
        process.execPath,
        [
          '--import',
          `data:text/javascript,${encodeURIComponent(hook)}`,
          entry,
          '--repo',
          'octo/demo',
          '--at',
          iso(at),
          '--expires',
          iso(expires),
          '--out',
          out,
          ...prs,
        ],
        { encoding: 'utf8', env: { ...process.env, GH_TOKEN: 'fixture' } },
      );
    for (const [prs, at, expires] of [
      [['42'], now - 2000, now - 1],
      [['42', '42'], now, now + 30000],
      [['0'], now, now + 30000],
    ]) {
      assert.notEqual(run(prs, at, expires).status, 0);
      assert.throws(() => readFileSync(marker), { code: 'ENOENT' });
    }
    if (process.getuid) {
      chmodSync(dir, 0o755);
      assert.match(run(['42'], now, now + 30000).stderr, /0700/);
      chmodSync(dir, 0o700);
      symlinkSync(join(dir, 'absent'), out);
      assert.notEqual(run(['42'], now, now + 30000).status, 0);
      assert.throws(() => readFileSync(join(dir, 'absent')), { code: 'ENOENT' });
      assert.throws(() => readFileSync(marker), { code: 'ENOENT' });
      rmSync(out);
    }
    const at = Date.now() + 500;
    const r = run(['42'], at, at + 30000);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(Number(readFileSync(marker, 'utf8')) >= at);
    assert.equal(JSON.parse(readFileSync(out, 'utf8')).status, 'complete');
    if (process.getuid) assert.equal(statSync(out).mode & 0o777, 0o600);
    writeFileSync(marker, 'untouched');
    assert.notEqual(run(['42'], now, at + 30000).status, 0);
    assert.equal(readFileSync(marker, 'utf8'), 'untouched');
    rmSync(out);
    const denied = run(
      ['42'],
      now,
      at + 30000,
      `globalThis.fetch = async () => new Response(null, { status: 403 });`,
    );
    assert.equal(denied.status, 1, denied.stderr);
    assert.match(JSON.parse(readFileSync(out, 'utf8')).results[42].error, /403/);
    rmSync(out);
    const jump = `const clock=Date.now; const log=console.error; console.error=msg=>{log(msg); if(msg.startsWith('Armed')) Date.now=()=>clock()+60000;}; globalThis.fetch=()=>{throw Error('unexpected request')};`;
    const expired = run(['42'], now, at + 30000, jump);
    assert.equal(expired.status, 1, expired.stderr);
    assert.match(JSON.parse(readFileSync(out, 'utf8')).results[42].error, /expired/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
