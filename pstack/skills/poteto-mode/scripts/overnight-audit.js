// pi-subagents workflow body. The host supplies args, runs, and mission state.
if (typeof state === 'undefined') throw new Error('The overnight audit requires a mission.');
const { repository, prs, expiresAt } = args;
if (typeof repository !== 'string' || !/^[a-z\d-]+\/[a-z\d_.-]+$/i.test(repository) ||
    !Array.isArray(prs) || prs.length < 1 || prs.length > 10 ||
    !prs.every(pr => Number.isSafeInteger(pr) && pr > 0) || new Set(prs).size !== prs.length ||
    !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) {
  throw new Error('Invalid or expired overnight audit grant.');
}
const ci = { type: 'string', enum: ['success', 'failure', 'pending', 'none', 'unknown'] };
const properties = {
  headSha: { anyOf: [{ type: 'string', pattern: '^[0-9a-f]{40}$' }, { type: 'null' }] },
  prState: { type: 'string', enum: ['open', 'closed', 'merged', 'unknown'] },
  reviews: { anyOf: [{ type: 'string', minLength: 1 }, { type: 'null' }] },
  checkRuns: ci, commitStatus: ci, summary: { type: 'string', minLength: 1 },
};
const row = { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
const keys = prs.map(String);
const result = await runs.run('audit', {
  agent: 'pstack-pr-auditor',
  task: `Read ${repository} PR numbers ${prs.join(', ')} only. Return one structured snapshot per PR number. Do not change any PR.`,
  outputSchema: { type: 'object', properties: Object.fromEntries(keys.map(k => [k, row])), required: keys, additionalProperties: false },
});
const results = result.structuredOutput;
if (!result.ok || !results || Object.keys(results).length !== prs.length || !prs.every(pr => results[pr])) {
  throw new Error('The overnight PR audit did not return the requested snapshots.');
}
const blocked = prs.filter(pr => {
  const r = results[pr];
  return !r.headSha || r.prState === 'unknown' || !r.reviews || r.checkRuns === 'unknown' || r.commitStatus === 'unknown';
});
const status = !blocked.length ? 'complete' : blocked.length === prs.length ? 'blocked' : 'partial';
const receipt = { repository, prs, runId: result.runId, status, blocked, results };
await state.set('overnightAudit', receipt);
if (blocked.length) throw new Error(`Overnight audit blocked on PRs ${blocked.join(', ')}; see the mission receipt.`);
return receipt;
