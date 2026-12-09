import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, loadConfig, readJson, resolveConnection, validateManifest, writeJson } from '../src/common.mjs';
import { agentArgs, runCheck } from '../src/process.mjs';
import { git } from '../src/git.mjs';
import { applyJob, createJob, getStatus, queueControl, Supervisor } from '../src/supervisor.mjs';
import { startSupervisor } from '../src/jobs.mjs';
import { sleep } from '../src/common.mjs';

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cline-autonomy-test-'));
  const workspace = path.join(root, 'repo'); const settings = path.join(root, 'cline', 'data', 'settings');
  fs.mkdirSync(workspace, { recursive: true }); fs.mkdirSync(settings, { recursive: true });
  git(workspace, ['init']); fs.writeFileSync(path.join(workspace, 'README.md'), 'Test repository\n');
  git(workspace, ['add', '-A']); git(workspace, ['-c', 'user.name=Test', '-c', 'user.email=test@localhost', 'commit', '-m', 'initial']);
  writeJson(path.join(settings, 'providers.json'), { lastUsedProvider: 'openrouter', providers: { openrouter: { settings: { model: 'example/test-model', apiKey: 'test-only-placeholder' } }, 'openai-codex': { settings: { model: 'gpt-test', auth: { accessToken: 'test-only-placeholder' } } } } });
  const configFile = path.join(root, 'config.json');
  writeJson(configFile, {
    stateDirectory: path.join(root, 'state'), connection: { source: 'cline', settingsDirectory: settings, mode: 'act' },
    limits: { maxParallel: 2, maxTurnsPerTask: 4, maxTaskAttempts: 1, maxNoProgressTurns: 2, maxRuntimeMinutes: 2, agentTimeoutSeconds: 10, checkTimeoutSeconds: 10, maxReportedCostUsd: 1 },
    autoApprove: true, requireIndependentReview: true, window: { enabled: false }, allowedWorkspaceRoots: [],
    agentExecutable: { command: process.execPath, args: [path.join(ROOT, 'test', 'fake-agent.mjs')] },
  });
  const config = loadConfig(configFile);
  return { root, workspace, settings, config, dispose() { fs.rmSync(root, { recursive: true, force: true }); } };
}
const manifest = {
  requirements: [{ id: 'R1', description: 'Feature one' }, { id: 'R2', description: 'Feature two' }],
  tasks: ['T1', 'T2'].map((id, index) => ({ id, title: id, instructions: `Implement feature ${index + 1}`, dependsOn: [], requirementIds: [`R${index + 1}`], checks: [], writes: [`${id}.txt`, `.turn-${id}`], resources: [] })),
  checks: [{ id: 'final', command: `node -e "const fs=require('fs'); if(!fs.readFileSync('T1.txt','utf8').includes('fully complete')||!fs.readFileSync('T2.txt','utf8').includes('fully complete'))process.exit(1)"`, cwd: '.' }],
};
test('provider inheritance, explicit Codex selection, no secrets in launch args, no fallback', () => {
  const f = fixture();
  try {
    const selected = resolveConnection(f.config); assert.equal(selected.provider, 'openrouter'); assert.equal(selected.model, 'example/test-model');
    assert.equal(resolveConnection(f.config, { provider: 'openai-codex' }).model, 'gpt-test');
    assert.throws(() => resolveConnection(f.config, { provider: 'missing' }), /No fallback/);
    const args = agentArgs(selected, f.config, f.workspace, path.join(f.root, 'prompt.md'));
    assert.ok(args.includes('openrouter')); assert.ok(args.includes('example/test-model')); assert.ok(!args.includes('test-only-placeholder'));
    assert.equal(args[args.indexOf('--config') + 1], path.join(f.root, 'cline'));
  } finally { f.dispose(); }
});
test('reject uncovered scope, dependency cycles and invalid check manifests', () => {
  assert.equal(validateManifest(manifest).tasks.length, 2);
  assert.throws(() => validateManifest({ ...manifest, requirements: [...manifest.requirements, { id: 'R3', description: 'Missing' }] }), /no task/);
  assert.throws(() => validateManifest({ ...manifest, tasks: manifest.tasks.map((t, i) => ({ ...t, dependsOn: [i ? 'T1' : 'T2'] })) }), /cycle/);
  assert.throws(() => validateManifest({ ...manifest, checks: [] }));
});
test('real checks report exit failure and reject cwd traversal', async () => {
  const f = fixture();
  try {
    const result = await runCheck({ id: 'bad', command: 'node -e "process.exit(7)"', cwd: '.' }, f.workspace, path.join(f.root, 'checks'), f.config);
    assert.equal(result.passed, false); assert.equal(result.code, 7);
    await assert.rejects(runCheck({ id: 'escape', command: 'echo unsafe', cwd: '..' }, f.workspace, f.root, f.config), /escapes/);
  } finally { f.dispose(); }
});
test('supervisor runs async work in parallel, continues past phase 1, verifies/reviews and safely applies', async () => {
  const f = fixture();
  try {
    const job = createJob(f.config, { workspace: f.workspace, request: 'Build both complete features, not just phase 1.', manifest });
    const result = await new Supervisor(f.config, job.id).run();
    assert.equal(result.status, 'completed', JSON.stringify(result.errors));
    assert.equal(result.tasks.length, 2); assert.ok(result.tasks.every(t => t.turns === 2 && t.status === 'completed'));
    assert.ok(result.verification.every(c => c.passed)); assert.equal(result.review.status, 'approved');
    assert.ok(!fs.existsSync(path.join(f.workspace, 'T1.txt')), 'Original workspace remains untouched');
    const events = fs.readFileSync(path.join(f.config.stateDirectory, 'jobs', job.id, 'events.ndjson'), 'utf8').trim().split('\n').map(JSON.parse);
    const start = events.filter(e => e.type === 'agent_started' && /^T[12]-turn-1$/.test(e.label));
    const finish = events.filter(e => e.type === 'agent_finished' && /^T[12]-turn-1$/.test(e.label));
    assert.equal(start.length, 2); assert.ok(start.every(e => e.ts <= finish[0].ts));
    assert.ok(events.filter(e => e.type === 'agent_started').every(e => e.provider === 'openrouter' && e.model === 'example/test-model'));
    assert.ok(result.reportedCostUsd > 0); assert.equal(result.costObserved, true);
    assert.equal(applyJob(f.config, job.id, { approved: true, expectedCommit: result.finalCommit }).applied, true); assert.ok(fs.readFileSync(path.join(f.workspace, 'T1.txt'), 'utf8').includes('fully complete'));
  } finally { f.dispose(); }
});
test('automatic planner produces full backlog and workers deliver it', async () => {
  const f = fixture();
  try {
    const job = createJob(f.config, { workspace: f.workspace, request: 'Build both features end-to-end.' });
    const result = await new Supervisor(f.config, job.id).run();
    assert.equal(result.status, 'completed', result.errors.join('; ')); assert.equal(result.manifest.requirements.length, 2);
  } finally { f.dispose(); }
});
test('cancel active workers and do not mark partial work complete', async () => {
  const f = fixture();
  try {
    const job = createJob(f.config, { workspace: f.workspace, request: 'FAKE_SLEEP', manifest });
    const supervisor = new Supervisor(f.config, job.id); const run = supervisor.run();
    const timer = setTimeout(() => queueControl(f.config, job.id, 'cancel'), 700);
    const result = await run; clearTimeout(timer);
    assert.equal(result.status, 'cancelled'); assert.ok(result.tasks.every(t => t.status !== 'completed'));
    assert.equal(Object.keys(result.process.childPids).length, 0);
  } finally { f.dispose(); }
});
test('bounded no-progress retries stop rather than accepting incomplete work', async () => {
  const f = fixture();
  try {
    const job = createJob(f.config, { workspace: f.workspace, request: 'FAKE_NEVER_COMPLETE', manifest });
    const result = await new Supervisor(f.config, job.id).run();
    assert.equal(result.status, 'blocked'); assert.ok(result.errors.join('; ').includes('Incomplete tasks'));
    assert.throws(() => applyJob(f.config, job.id), /fully verified/);
  } finally { f.dispose(); }
});
test('dirty repositories and changed original branches are refused', () => {
  const f = fixture();
  try {
    fs.writeFileSync(path.join(f.workspace, 'unrelated.txt'), 'user work');
    assert.throws(() => createJob(f.config, { workspace: f.workspace, request: 'Build', manifest }), /uncommitted/);
  } finally { f.dispose(); }
});
test('detached supervisor launches and persists completion without parent chat', async () => {
  const f = fixture();
  try {
    const job = createJob(f.config, { workspace: f.workspace, request: 'Build both complete features.', manifest });
    const launched = startSupervisor(f.config, job.id);
    assert.ok(launched.supervisorPid > 0);
    let state;
    const deadline = Date.now() + 20000;
    do { await sleep(200); state = getStatus(f.config, job.id); } while (!['completed', 'blocked', 'failed', 'cancelled'].includes(state.status) && Date.now() < deadline);
    assert.equal(state.status, 'completed', state.errors?.join('; '));
    assert.ok(state.tasks.every(task => task.turns === 2));
  } finally { f.dispose(); }
});
test('pause cancels active processes and resume executes remaining full scope', async () => {
  const f = fixture();
  try {
    const job = createJob(f.config, { workspace: f.workspace, request: 'Build both features.', manifest });
    const supervisor = new Supervisor(f.config, job.id); const running = supervisor.run();
    const timer = setTimeout(() => queueControl(f.config, job.id, 'pause'), 300);
    const paused = await running; clearTimeout(timer);
    assert.equal(paused.status, 'paused');
    const resumed = await new Supervisor(f.config, job.id).run();
    assert.equal(resumed.status, 'completed', resumed.errors.join('; '));
  } finally { f.dispose(); }
});
test('apply refuses original branch that moved since launch', async () => {
  const f = fixture();
  try {
    const job = createJob(f.config, { workspace: f.workspace, request: 'Build both features.', manifest });
    const result = await new Supervisor(f.config, job.id).run(); assert.equal(result.status, 'completed');
    fs.writeFileSync(path.join(f.workspace, 'user-change.txt'), 'User change');
    git(f.workspace, ['add', '-A']); git(f.workspace, ['-c', 'user.name=Test', '-c', 'user.email=test@localhost', 'commit', '-m', 'user change']);
    assert.throws(() => applyJob(f.config, job.id, { approved: true, expectedCommit: getStatus(f.config, job.id).finalCommit }), /Original branch changed/);
    assert.ok(!fs.existsSync(path.join(f.workspace, 'T1.txt')));
  } finally { f.dispose(); }
});
test('launch connection stays fixed after saved provider selection changes', async () => {
  const f = fixture();
  try {
    const job = createJob(f.config, { workspace: f.workspace, request: 'Build both features.', manifest });
    const providersFile = path.join(f.settings, 'providers.json');
    const providers = readJson(providersFile); providers.lastUsedProvider = 'openai-codex'; writeJson(providersFile, providers);
    const result = await new Supervisor(f.config, job.id).run();
    assert.equal(result.status, 'completed'); assert.equal(result.connection.provider, 'openrouter');
    assert.ok(fs.readFileSync(path.join(result.integrationDirectory, 'T1.txt'), 'utf8').includes('openrouter/example/test-model'));
    assert.equal(resolveConnection(f.config).provider, 'openai-codex');
  } finally { f.dispose(); }
});
test('reported cost limit interrupts execution rather than declaring completion', async () => {
  const f = fixture();
  try {
    f.config.limits.maxReportedCostUsd = 0.005;
    const job = createJob(f.config, { workspace: f.workspace, request: 'Build both features.', manifest });
    const result = await new Supervisor(f.config, job.id).run();
    assert.equal(result.status, 'blocked'); assert.ok(result.errors.includes('Reported-cost limit reached.'));
  } finally { f.dispose(); }
});
test('dependent worker starts from verified integrated predecessor commit', async () => {
  const f = fixture();
  try {
    const dependent = structuredClone(manifest);
    dependent.tasks[1].dependsOn = ['T1'];
    dependent.tasks[1].checks = [{ id: 'dependency', command: `node -e "if(!require('fs').readFileSync('T1.txt','utf8').includes('fully complete'))process.exit(1)"`, cwd: '.' }];
    const job = createJob(f.config, { workspace: f.workspace, request: 'Build feature one before feature two.', manifest: dependent });
    const result = await new Supervisor(f.config, job.id).run();
    assert.equal(result.status, 'completed', result.errors.join('; '));
    assert.equal(result.tasks[1].baseCommit, result.tasks[0].integratedCommit);
    assert.ok(result.tasks[1].checkResults[0].passed);
  } finally { f.dispose(); }
});
test('persisted runtime limit is respected on resume', async () => {
  const f = fixture();
  try {
    const job = createJob(f.config, { workspace: f.workspace, request: 'Build both features.', manifest });
    const file = path.join(f.config.stateDirectory, 'jobs', job.id, 'state.json');
    const saved = readJson(file); saved.runtimeMs = 121000; writeJson(file, saved);
    const result = await new Supervisor(f.config, job.id).run();
    assert.equal(result.status, 'blocked'); assert.ok(result.errors.includes('Runtime limit reached.'));
    assert.ok(result.tasks.every(task => task.turns === 0));
  } finally { f.dispose(); }
});
test('resume reconciles a completed interrupted artifact in the same preserved worker worktree', async () => {
  const f = fixture();
  try {
    const job = createJob(f.config, { workspace: f.workspace, request: 'Preserve completed work.', manifest });
    const supervisor = new Supervisor(f.config, job.id);
    const { addWorktree } = await import('../src/git.mjs');
    addWorktree(f.workspace, job.integrationDirectory, job.integrationBranch, job.baseCommit);
    const task = supervisor.state.tasks[0];
    task.workerDirectory = path.join(f.root, 'preserved-worker'); task.baseCommit = job.baseCommit; task.status = 'interrupted';
    addWorktree(f.workspace, task.workerDirectory, `autonomy/${job.id}/preserved`, task.baseCommit);
    fs.writeFileSync(path.join(task.workerDirectory, 'T1.txt'), 'fully complete');
    writeJson(path.join(f.config.stateDirectory, 'jobs', job.id, 'result-T1.json'), { status: 'complete', summary: 'Already complete', requirements: [{ id: 'R1', satisfied: true, evidence: 'Preserved file' }], blockers: [] });
    const directory = task.workerDirectory;
    const result = await supervisor.executeTask(task);
    assert.equal(result.status, 'ready_to_integrate'); assert.equal(result.workerDirectory, directory); assert.equal(result.turns, 0);
    assert.equal(fs.readFileSync(path.join(directory, 'T1.txt'), 'utf8'), 'fully complete');
  } finally { f.dispose(); }
});
test('detached startup rejects a second launch before running duplicate workers', async () => {
  const f = fixture();
  try {
    const job = createJob(f.config, { workspace: f.workspace, request: 'Build features.', manifest });
    startSupervisor(f.config, job.id);
    assert.throws(() => startSupervisor(f.config, job.id), /already running|running process/);
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline) { await sleep(200); const status = getStatus(f.config, job.id); if (['completed', 'blocked'].includes(status.status)) { assert.equal(status.status, 'completed'); break; } }
  } finally { f.dispose(); }
});
test('workers inherit development MCPs but never recursively inherit the autonomy bridge', async () => {
  const f = fixture();
  try {
    writeJson(path.join(f.settings, 'cline_mcp_settings.json'), { mcpServers: {
      'cline-autonomy': { command: process.execPath, args: [path.join(ROOT, 'src', 'mcp.mjs')] },
      'autonomy-alias': { command: process.execPath, args: [path.join(ROOT, 'src', 'mcp.mjs')] },
      context7: { type: 'streamableHttp', url: 'https://mcp.context7.com/mcp', disabled: false },
    } });
    const job = createJob(f.config, { workspace: f.workspace, request: 'Build both features.', manifest });
    const result = await new Supervisor(f.config, job.id).run();
    assert.equal(result.status, 'completed', result.errors.join('; '));
    const runs = path.join(f.config.stateDirectory, 'jobs', job.id, 'runs');
    for (const run of fs.readdirSync(runs)) {
      const mcp = readJson(path.join(runs, run, 'mcp.json'));
      assert.deepEqual(Object.keys(mcp.mcpServers), ['context7']);
    }
  } finally { f.dispose(); }
});
test('transient model failures retry with observable backoff, cost accounting and a bounded attempt count', async () => {
  const f = fixture();
  try {
    const agent = path.join(f.root, 'transient-agent.mjs');
    fs.writeFileSync(agent, `import fs from 'node:fs'; console.log(JSON.stringify({type:'say',say:'api_req_finished',ts:Date.now(),text:JSON.stringify({cost:0.01})})); console.error('HTTP 503 service unavailable'); process.exit(1);`);
    f.config.agentExecutable = { command: process.execPath, args: [agent] }; f.config.limits.maxTaskAttempts = 2;
    const job = createJob(f.config, { workspace: f.workspace, request: 'Test retry.', manifest });
    const supervisor = new Supervisor(f.config, job.id);
    await assert.rejects(supervisor.agent('planner-test', f.workspace, 'Test'), /failed/);
    assert.equal(supervisor.state.runs.length, 2); assert.equal(supervisor.state.agentRetry, null);
    assert.equal(supervisor.state.reportedCostUsd, 0.02);
    const events = fs.readFileSync(path.join(f.config.stateDirectory, 'jobs', job.id, 'events.ndjson'), 'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(events.filter(e => e.type === 'agent_retry').length, 1);
  } finally { f.dispose(); }
});
test('supervisor pauses on an expired visible-window lease even if the UI host has crashed', async () => {
  const f = fixture();
  try {
    const job = createJob(f.config, { workspace: f.workspace, request: 'Build', manifest });
    const supervisor = new Supervisor(f.config, job.id); supervisor.state.windowRequired = true;
    const result = await supervisor.run();
    assert.equal(result.status, 'paused'); assert.equal(result.runs.length, 0);
    assert.ok(result.tasks.every(task => task.turns === 0));
  } finally { f.dispose(); }
});