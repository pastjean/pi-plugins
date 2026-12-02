import { open, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { mapRollupNode, ROLLUP_CONTEXTS } from './watch-pr/github.ts';

const query = `query Audit($owner: String!, $repo: String!, $pr: Int!, $after: String, $reviewAfter: String, $checks: Boolean!, $reviews: Boolean!) {
  repository(owner: $owner, name: $repo) { nameWithOwner pullRequest(number: $pr) {
    number headRefOid state reviewDecision
    latestReviews(first: 100, after: $reviewAfter) @include(if: $reviews) {
      pageInfo { hasNextPage endCursor } nodes { author { login } state }
    }
    commits(last: 1) { nodes { commit { oid statusCheckRollup @include(if: $checks) { ${ROLLUP_CONTEXTS} } } } }
  } }
}`;

function nextPage(connection, seen) {
  const info = connection?.pageInfo;
  if (!Array.isArray(connection?.nodes) || typeof info?.hasNextPage !== 'boolean')
    throw Error('Missing GitHub page');
  if (!info.hasNextPage) return null;
  if (typeof info.endCursor !== 'string' || !info.endCursor || seen.has(info.endCursor))
    throw Error('Invalid GitHub cursor');
  seen.add(info.endCursor);
  return info.endCursor;
}

async function readPr(repository, number, read) {
  const [owner, repo] = repository.split('/');
  const checks = [],
    reviews = [],
    checkPages = new Set(),
    reviewPages = new Set();
  let after = null,
    reviewAfter = null,
    first = true,
    headSha,
    state,
    decision;
  do {
    const wantChecks = first || after !== null,
      wantReviews = first || reviewAfter !== null;
    const raw = await read({
      owner,
      repo,
      pr: number,
      after,
      reviewAfter,
      checks: wantChecks,
      reviews: wantReviews,
    });
    const project = raw?.data?.repository,
      pr = project?.pullRequest,
      commit = pr?.commits?.nodes?.[0]?.commit;
    if (
      raw?.errors?.length ||
      project?.nameWithOwner?.toLowerCase() !== repository.toLowerCase() ||
      pr?.number !== number ||
      typeof pr.headRefOid !== 'string' ||
      !/^[a-f0-9]{40}$/.test(pr.headRefOid) ||
      commit?.oid !== pr.headRefOid ||
      (headSha && headSha !== pr.headRefOid)
    )
      throw Error('Missing GitHub evidence or changed PR head');
    headSha = pr.headRefOid;
    state = pr.state;
    decision = pr.reviewDecision;
    if (
      !['OPEN', 'MERGED', 'CLOSED'].includes(state) ||
      ![null, 'APPROVED', 'CHANGES_REQUESTED', 'REVIEW_REQUIRED'].includes(decision)
    )
      throw Error('Missing PR state or review decision');
    if (wantChecks && commit.statusCheckRollup !== null) {
      const page = commit.statusCheckRollup?.contexts;
      after = nextPage(page, checkPages);
      for (const node of page.nodes) {
        if (
          !(node?.__typename === 'CheckRun'
            ? node.status && (node.status !== 'COMPLETED' || node.conclusion)
            : node?.__typename === 'StatusContext' && node.state)
        )
          throw Error('Missing check or status');
        const check = mapRollupNode(node);
        checks.push({ source: node.__typename, name: check.name, state: check.reportedState });
      }
    } else if (wantChecks && !first) throw Error('Check rollup disappeared during pagination');
    if (wantReviews) {
      reviewAfter = nextPage(pr.latestReviews, reviewPages);
      for (const review of pr.latestReviews.nodes) {
        if (
          typeof review?.state !== 'string' ||
          (review.author !== null && typeof review.author?.login !== 'string')
        )
          throw Error('Missing review evidence');
        reviews.push({ reviewer: review.author?.login ?? null, state: review.state });
      }
    }
    first = false;
  } while (after !== null || reviewAfter !== null);
  return { headSha, state, decision, reviews, checks };
}

export async function snapshot(repository, prs, read) {
  const results = {};
  let blocked = 0;
  for (const pr of prs) {
    try {
      results[pr] = await readPr(repository, pr, read);
    } catch (error) {
      results[pr] = { error: error.message };
      blocked++;
    }
  }
  return {
    repository,
    observedAt: new Date().toISOString(),
    status: blocked === 0 ? 'complete' : blocked === prs.length ? 'blocked' : 'partial',
    results,
  };
}

const usage =
  'Usage: node overnight-audit.mjs --repo OWNER/REPO --at ISO_TIME --expires ISO_TIME --out NEW_FILE PR [PR ...]';
async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      repo: { type: 'string' },
      at: { type: 'string' },
      expires: { type: 'string' },
      out: { type: 'string' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) {
    console.log(usage);
    return 0;
  }
  const time = (s) => (/(?:Z|[+-]\d\d:\d\d)$/.test(s ?? '') ? Date.parse(s) : NaN);
  const at = time(values.at),
    expires = time(values.expires),
    prs = positionals.map(Number);
  if (
    !/^[a-z\d-]+\/[a-z\d_.-]+$/i.test(values.repo ?? '') ||
    !values.out ||
    !(at < expires && expires > Date.now()) ||
    !prs.length ||
    prs.length > 10 ||
    !positionals.every((s, i) => /^[1-9]\d*$/.test(s) && Number.isSafeInteger(prs[i])) ||
    new Set(prs).size !== prs.length
  )
    throw Error(`Invalid or expired audit grant. ${usage}`);
  const token = process.env.GH_TOKEN;
  if (!token) throw Error('Configure a read-only GitHub token in GH_TOKEN before arming.');
  if (!path.isAbsolute(values.out)) throw Error('--out must be an absolute path in a private directory.');
  const dir = await realpath(path.dirname(values.out));
  const parent = await stat(dir);
  if (process.getuid && (parent.uid !== process.getuid() || (parent.mode & 0o077) !== 0))
    throw Error('Use an operator-owned receipt directory with mode 0700.');
  const out = await open(path.join(dir, path.basename(values.out)), 'wx', 0o600);
  try {
    console.error(`Armed one audit for ${values.repo} at ${values.at}; PID ${process.pid}.`);
    while (Date.now() < at) await sleep(Math.min(60000, at - Date.now()));
    const receipt = await snapshot(values.repo, prs, async (variables) => {
      const remaining = expires - Date.now();
      if (remaining <= 0) throw Error('Audit grant expired');
      const response = await fetch('https://api.github.com/graphql', {
        method: 'POST',
        redirect: 'error',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(Math.min(30000, remaining)),
      });
      if (!response.ok) throw Error(`GitHub HTTP ${response.status}`);
      return response.json();
    });
    await out.writeFile(JSON.stringify(receipt) + '\n');
    console.log(receipt.status);
    return receipt.status === 'complete' ? 0 : 1;
  } finally {
    await out.close();
  }
}
if (import.meta.main) {
  try {
    process.exitCode = await main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
