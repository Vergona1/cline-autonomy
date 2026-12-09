import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as common from '../src/common.mjs';

test('atomic JSON replacement retries transient Windows locks and never deletes the last good file', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'autonomy-atomic-'));
  const file = path.join(root, 'state.json');
  try {
    common.writeJson(file, { old: true });
    let attempts = 0;
    common.writeJson(file, { new: true }, { rename(from, to) {
      if (++attempts < 3) throw Object.assign(new Error('locked'), { code: 'EPERM' });
      fs.renameSync(from, to);
    }, wait() {} });
    assert.equal(attempts, 3);
    assert.deepEqual(common.readJson(file), { new: true });
    assert.throws(() => common.writeJson(file, { lost: true }, { rename() { throw Object.assign(new Error('locked'), { code: 'EBUSY' }); }, wait() {} }), /locked/);
    assert.deepEqual(common.readJson(file), { new: true });
    assert.deepEqual(fs.readdirSync(root), ['state.json']);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('native cumulative telemetry is deduplicated and legacy final totals are not added twice', async () => {
  const { createUsageTracker } = await import('../src/telemetry.mjs');
  const t = createUsageTracker();
  const first = { ts: 'a', type: 'agent_event', event: { type: 'usage', cost: 0.02, totalCost: 0.02, inputTokens: 10, totalInputTokens: 10 } };
  t.accept(first); t.accept(first);
  t.accept({ ts: 'b', type: 'agent_event', event: { type: 'usage', cost: 0.03, totalCost: 0.05, totalInputTokens: 30 } });
  t.accept({ type: 'run_result', usage: { totalCost: 0.05, inputTokens: 30 } });
  assert.equal(t.usage.reportedCostUsd, 0.05); assert.equal(t.usage.inputTokens, 30);
  assert.equal(t.usage.costObserved, true);
  const unknown = createUsageTracker(); unknown.accept({ type: 'run_result', usage: { inputTokens: 20 } });
  assert.equal(unknown.usage.costObserved, false);
});
test('partial native streams recover their cumulative totals', async () => {
  const { createUsageTracker } = await import('../src/telemetry.mjs');
  const tracker = createUsageTracker();
  tracker.accept({ ts: 'late', type: 'agent_event', event: { type: 'usage', cost: 0.03, totalCost: 0.15, inputTokens: 3, totalInputTokens: 150 } });
  assert.equal(tracker.usage.reportedCostUsd, 0.15); assert.equal(tracker.usage.inputTokens, 150);
});

test('public control view distinguishes task completion from acceptance and redacts secrets', async () => {
  const { controlView, redact } = await import('../src/control-view.mjs');
  const job = { id: 'test', workspace: 'C:\\repo', status: 'blocked', phase: 'verification', connection: { provider: 'cline', model: 'test', settingsDirectory: 'SECRET_PATH' }, limits: {}, runtimeMs: 1, tasks: [{ id: 'T1', title: 'Geometry', status: 'completed', dependsOn: [], evidence: [] }], runs: [], errors: ['apiKey=abc123'], process: { childPids: {} }, config: { secret: 'never' } };
  const view = controlView(job, []);
  assert.equal(view.progress.verified, 1); assert.equal(view.progress.accepted, false);
  assert.equal(view.cost.total, null);
  assert.ok(!JSON.stringify(view).includes('SECRET_PATH')); assert.ok(!JSON.stringify(view).includes('abc123'));
  assert.equal(redact('Authorization: Bearer abc.def\npassword="xyz"').includes('xyz'), false);
  assert.equal(redact('{"apiKey":"abc123","accessToken": "sensitive"}').includes('sensitive'), false);
});
test('retry classification distinguishes transient transport failures from credentials, spending limits and task blockers', async () => {
  const { isTransient } = await import('../src/telemetry.mjs');
  assert.equal(isTransient('ECONNRESET socket hang up'), true);
  assert.equal(isTransient('HTTP 503 service unavailable'), true);
  assert.equal(isTransient('HTTP 401 invalid API key'), false);
  assert.equal(isTransient('Reported-cost limit reached.'), false);
  assert.equal(isTransient('Worker blocked: missing actual measurements'), false);
});

test('local control service requires capability, rejects cross-origin controls, bounds bodies and serves no job files', async () => {
  const { createControlServer } = await import('../src/control-server.mjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'autonomy-http-'));
  const config = { stateDirectory: root, configFile: path.join(root, 'config.json') };
  common.writeJson(path.join(root, 'jobs', 'job', 'state.json'), { id: 'job', workspace: 'C:\\repo', status: 'paused', phase: 'planning', connection: { provider: 'cline', model: 'test' }, tasks: [], runs: [], errors: [], limits: {}, process: { supervisorPid: null, childPids: {} } });
  const host = await createControlServer(config, 'job', { leaseMs: 10000 });
  try {
    assert.equal((await fetch(host.url + '/api/status')).status, 401);
    assert.equal((await fetch(host.url + '/api/status', { headers: { 'x-autonomy-token': 'é'.repeat(64) } })).status, 401);
    const headers = { 'x-autonomy-token': host.token, 'content-type': 'application/json' };
    assert.equal((await fetch(host.url + '/api/status', { headers })).status, 200);
    assert.equal((await fetch(host.url + '/api/control', { method: 'POST', headers: { ...headers, origin: 'https://attacker.invalid' }, body: '{"action":"pause"}' })).status, 403);
    assert.equal((await fetch(host.url + '/api/control', { method: 'POST', headers, body: '{"action":"apply"}' })).status, 400);
    assert.equal((await fetch(host.url + '/state.json', { headers })).status, 404);
    assert.equal((await fetch(host.url + '/api/control', { method: 'POST', headers, body: 'x'.repeat(24000) })).status, 413);
    assert.equal((await fetch(host.url + '/api/control', { method: 'POST', headers, body: 'null' })).status, 400);
    assert.equal((await fetch(host.url + '/', { headers })).headers.get('content-security-policy').includes("default-src 'self'"), true);
  } finally { await host.close(); fs.rmSync(root, { recursive: true, force: true }); }
});
test('billing reconciliation remains idempotent across logs, result files and session messages', async () => {
  const { reconcileRuns } = await import('../src/telemetry.mjs');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'autonomy-billing-'));
  const run = path.join(root, 'runs', 'planner-1-abc-0123456789'); fs.mkdirSync(run, { recursive: true });
  try {
    fs.writeFileSync(path.join(run, 'agent.log'), JSON.stringify({ type: 'agent_event', ts: 'one', event: { type: 'usage', cost: 0.12, totalCost: 0.12 } }) + '\n');
    common.writeJson(path.join(run, 'result.json'), { code: 0, usage: { reportedCostUsd: 0.12, costObserved: true } });
    common.writeJson(path.join(run, 'sessions', 'root.messages.json'), { messages: [{ id: 'one', metrics: { cost: 0.12 } }, { id: 'two', metrics: { cost: 0.05 } }] });
    common.writeJson(path.join(run, 'sessions', 'duplicate.messages.json'), { messages: [{ id: 'one', metrics: { cost: 0.12 } }] });
    const job = { tasks: [], runs: [], reportedCostUsd: 0, costObserved: false };
    await reconcileRuns(job, root); await reconcileRuns(job, root);
    assert.equal(job.runs.length, 1); assert.equal(job.runs[0].label, 'planner-1'); assert.equal(job.runs[0].role, 'supervisor');
    assert.ok(Math.abs(job.reportedCostUsd - 0.17) < 1e-9); assert.equal(job.costObserved, true);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});