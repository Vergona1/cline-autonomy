import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, loadConfig, writeJson, readJson } from '../src/common.mjs';
import { git } from '../src/git.mjs';
import { createJob, queueControl, Supervisor } from '../src/supervisor.mjs';
import { controlView } from '../src/control-view.mjs';
import { activityEvent } from '../src/telemetry.mjs';

function fixture(request = 'Build both features.') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'autonomy-chat-'));
  const workspace = path.join(root, 'repo'); fs.mkdirSync(workspace);
  git(workspace, ['init']); fs.writeFileSync(path.join(workspace, 'README.md'), 'Chat fixture');
  git(workspace, ['add', '-A']); git(workspace, ['-c', 'user.name=Test', '-c', 'user.email=test@localhost', 'commit', '-m', 'initial']);
  const settings = path.join(root, 'settings');
  writeJson(path.join(settings, 'providers.json'), { lastUsedProvider: 'openrouter', providers: { openrouter: { settings: { model: 'test', apiKey: 'test-placeholder' } } } });
  const configFile = path.join(root, 'config.json');
  writeJson(configFile, { stateDirectory: path.join(root, 'state'), connection: { settingsDirectory: settings }, limits: { maxParallel: 2, maxTaskAttempts: 1, maxRuntimeMinutes: 2, agentTimeoutSeconds: 10 }, window: { enabled: false }, agentExecutable: { command: process.execPath, args: [path.join(ROOT, 'test', 'fake-agent.mjs')] } });
  const config = loadConfig(configFile);
  const manifest = { requirements: [{ id: 'R1', description: 'First feature' }, { id: 'R2', description: 'Second feature' }], tasks: ['T1', 'T2'].map((id, i) => ({ id, title: `Worker ${i + 1}`, instructions: 'Implement feature', requirementIds: [`R${i + 1}`], dependsOn: [], checks: [] })), checks: [{ id: 'final', command: 'node -e "process.exit(0)"', cwd: '.' }] };
  const job = createJob(config, { workspace, request, manifest });
  return { config, job, root, workspace, dispose() { fs.rmSync(root, { recursive: true, force: true }); } };
}

test('received messages have stable IDs, persist in chat, and are interpreted into task-specific instructions', async () => {
  const f = fixture();
  try {
    const sent = queueControl(f.config, f.job.id, 'message', 'Keep the first feature subtle.');
    assert.equal(typeof sent.messageId, 'string');
    const supervisor = new Supervisor(f.config, f.job.id); supervisor.poll();
    assert.equal(supervisor.state.messages[0].status, 'received');
    await supervisor.converse();
    assert.equal(supervisor.state.messages[0].status, 'queued');
    assert.match(supervisor.guidance('T1'), /Use gentle motion/);
    assert.doesNotMatch(supervisor.guidance('T2'), /Use gentle motion/);
    assert.ok(supervisor.state.chat.some(m => m.role === 'supervisor' && /gentle/i.test(m.text)));
    assert.equal(supervisor.state.runs[0].role, 'supervisor');
    assert.equal(supervisor.state.reportedCostUsd, 0.01);
    assert.equal(git(f.workspace, ['status', '--porcelain']).stdout, '');
    const reloaded = new Supervisor(f.config, f.job.id);
    assert.match(reloaded.guidance('T1'), /Use gentle motion/);
    assert.ok(controlView(reloaded.state, []).chat.some(m => m.role === 'user'));
  } finally { f.dispose(); }
});

test('clarifying questions stay visible, accept answers, and route answers back to their worker', async () => {
  const f = fixture();
  try {
    queueControl(f.config, f.job.id, 'message', 'FAKE_CHAT_QUESTION');
    const supervisor = new Supervisor(f.config, f.job.id); supervisor.poll(); await supervisor.converse();
    assert.equal(supervisor.state.question.text, 'Which color should I use?');
    assert.deepEqual(supervisor.state.question.choices, ['Cyan', 'Violet']);
    queueControl(f.config, f.job.id, 'message', 'Cyan', { questionId: supervisor.state.question.id });
    const resumed = new Supervisor(f.config, f.job.id); resumed.poll(); await resumed.converse();
    assert.equal(resumed.state.question, null);
    assert.match(resumed.guidance('T1'), /Use cyan/);
    assert.ok(resumed.state.chat.some(m => m.kind === 'question'));
  } finally { f.dispose(); }
});

test('invalid conversation routing is rejected without dropping the user message or inventing delivery', async () => {
  const f = fixture();
  try {
    queueControl(f.config, f.job.id, 'message', 'FAKE_CHAT_INVALID');
    const supervisor = new Supervisor(f.config, f.job.id); supervisor.poll(); await supervisor.converse();
    assert.equal(supervisor.state.messages[0].status, 'failed');
    assert.equal(supervisor.state.directives?.length || 0, 0);
    assert.ok(supervisor.state.chat.some(m => m.kind === 'error'));
  } finally { f.dispose(); }
});

test('pause and redirect preserves the message before interrupting active work', () => {
  const f = fixture();
  try {
    const file = path.join(f.config.stateDirectory, 'jobs', f.job.id, 'state.json');
    const state = readJson(file); state.status = 'running'; state.process.supervisorPid = process.pid; writeJson(file, state);
    const sent = queueControl(f.config, f.job.id, 'message', 'Change the color.', { pauseFirst: true });
    const supervisor = new Supervisor(f.config, f.job.id); supervisor.poll();
    assert.equal(supervisor.state.status, 'paused');
    assert.equal(supervisor.abort.signal.aborted, true);
    assert.equal(supervisor.state.messages[0].id, sent.messageId);
    assert.equal(supervisor.state.messages[0].status, 'received');
  } finally { f.dispose(); }
});

test('native activity becomes short human language with API-call numbers, without exposing reasoning or tool arguments', () => {
  assert.equal(activityEvent({ type: 'agent_event', event: { type: 'iteration_start', iteration: 7 } }).call, 7);
  assert.match(activityEvent({ type: 'agent_event', event: { type: 'content_start', contentType: 'tool', toolName: 'read_files', input: { apiKey: 'PRIVATE' } } }).action, /Reading/);
  assert.equal(activityEvent({ type: 'agent_event', event: { type: 'content_start', contentType: 'reasoning', reasoning: 'PRIVATE' } }), null);
});

test('public chat and questions are redacted and do not expose prompts or private routing state', () => {
  const job = { id: 'test', workspace: 'C:\\repo', status: 'paused', phase: 'planning', tasks: [], runs: [], errors: [], process: {}, limits: {}, chat: [{ id: 'm', role: 'user', text: 'apiKey=PRIVATE', at: 'now' }], question: { id: 'q', text: 'password=PRIVATE', choices: ['Yes'], taskId: null }, directives: [{ instruction: 'PRIVATE' }] };
  const view = controlView(job, []);
  assert.equal(view.chat.length, 1);
  assert.equal(view.question.id, 'q');
  assert.doesNotMatch(JSON.stringify(view), /PRIVATE/);
  assert.equal(view.directives, undefined);
});

test('public updates are captured even when an agent finishes between polls and worker questions pause the job', async () => {
  const f = fixture();
  try {
    const supervisor = new Supervisor(f.config, f.job.id);
    await assert.rejects(supervisor.agent('T1-turn-1', f.workspace, 'FAKE_PUBLIC_QUESTION'), /cancelled|paused|limit/i);
    assert.equal(supervisor.state.question.text, 'Should I keep the existing behavior?');
    assert.equal(supervisor.state.status, 'paused');
    assert.equal(supervisor.state.runs[0].summary, 'Checking the first feature');
  } finally { f.dispose(); }
});

test('a failed message can be explicitly rephrased and resolved before final acceptance', async () => {
  const f = fixture();
  try {
    const first = queueControl(f.config, f.job.id, 'message', 'FAKE_CHAT_INVALID');
    const supervisor = new Supervisor(f.config, f.job.id); supervisor.poll(); await supervisor.converse();
    queueControl(f.config, f.job.id, 'message', 'Keep it subtle.', { retryMessageId: first.messageId });
    supervisor.poll(); await supervisor.converse();
    assert.equal(supervisor.state.messages[0].status, 'superseded');
    assert.equal(supervisor.state.messages[1].status, 'queued');
    assert.throws(() => queueControl(f.config, f.job.id, 'message', 'Retry', { retryMessageId: 'missing' }), /failed message/);
  } finally { f.dispose(); }
});

test('supervisor integration receives targeted adjustments for already completed workers and records delivery', async () => {
  const f = fixture();
  try {
    queueControl(f.config, f.job.id, 'message', 'Keep it subtle.');
    const supervisor = new Supervisor(f.config, f.job.id); supervisor.poll(); await supervisor.converse();
    supervisor.state.tasks[0].status = 'completed'; supervisor.markDelivery(null);
    assert.equal(supervisor.state.messages[0].status, 'delivered');
    assert.ok(supervisor.state.directives[0].deliveredTo.includes('supervisor'));
  } finally { f.dispose(); }
});

test('final acceptance cannot ignore a redirect received while the last worker was finishing', async () => {
  const f = fixture();
  try {
    const supervisor = new Supervisor(f.config, f.job.id);
    const { addWorktree } = await import('../src/git.mjs');
    addWorktree(f.workspace, supervisor.state.integrationDirectory, supervisor.state.integrationBranch, supervisor.state.baseCommit);
    for (const t of supervisor.state.tasks) { t.status = 'completed'; t.evidence = t.requirementIds.map(id => ({ id, satisfied: true, evidence: 'Verified' })); }
    queueControl(f.config, f.job.id, 'message', 'Keep it subtle.'); supervisor.poll(); await supervisor.converse();
    supervisor.state.acceptedFollowupCount = 1; supervisor.acceptanceMessageCount = 1;
    await supervisor.finalize();
    assert.equal(supervisor.state.status, 'completed');
    assert.ok(supervisor.state.runs.some(r => r.label.startsWith('integration-fix-')), 'Queued directives need an implementation turn, not only a review');
    assert.equal(supervisor.state.messages[0].status, 'delivered');
  } finally { f.dispose(); }
});

test('queued answers carry their question context across restarts and questions from the same task refresh', async () => {
  const f = fixture();
  try {
    const supervisor = new Supervisor(f.config, f.job.id);
    supervisor.ask({ text: 'Which color?', choices: ['Cyan'], taskId: 'T1' });
    const oldId = supervisor.state.question.id;
    supervisor.ask({ text: 'Which size?', choices: ['Small'], taskId: 'T1' });
    assert.notEqual(supervisor.state.question.id, oldId);
    assert.equal(supervisor.state.question.text, 'Which size?');
    const sent = queueControl(f.config, f.job.id, 'message', 'Small', { questionId: supervisor.state.question.id });
    const resumed = new Supervisor(f.config, f.job.id); resumed.poll();
    const message = resumed.state.messages.find(m => m.id === sent.messageId);
    assert.equal(message.question.text, 'Which size?');
  } finally { f.dispose(); }
});

test('questions from concurrent workers are queued instead of losing the second request', async () => {
  const f = fixture();
  try {
    const supervisor = new Supervisor(f.config, f.job.id);
    supervisor.ask({ text: 'Which color?', choices: ['Cyan'], taskId: 'T1' });
    supervisor.ask({ text: 'Which size?', choices: ['Small'], taskId: 'T2' });
    assert.equal(supervisor.state.pendingQuestions.length, 1);
    queueControl(f.config, f.job.id, 'message', 'Cyan');
    const resumed = new Supervisor(f.config, f.job.id); resumed.poll(); await resumed.converse();
    assert.equal(resumed.state.question.text, 'Which size?');
    assert.equal(resumed.state.question.taskId, 'T2');
    assert.equal(resumed.state.status, 'paused');
    assert.equal(resumed.state.pendingQuestions.length, 0);
  } finally { f.dispose(); }
});

test('live view shows the active review even after a chat session ends and never labels an old summary as the current call', () => {
  const job = { id: 'test', workspace: 'C:\\repo', status: 'running', phase: 'verification', process: { supervisorPid: process.pid, childPids: {} }, tasks: [{ id: 'T1', title: 'Worker', status: 'running', dependsOn: [] }], errors: [], limits: {}, runs: [
    { id: 'review', label: 'reviewer-1', role: 'supervisor', status: 'running', activity: {} },
    { id: 'chat', label: 'conversation-1', role: 'supervisor', status: 'finished', activity: {} },
    { id: 'worker', label: 'T1-turn-1', taskId: 'T1', role: 'worker', status: 'running', summary: 'Old summary', summaryCall: 3, activity: { call: 4, action: 'Reading the relevant files' } },
  ] };
  const view = controlView(job, []);
  assert.equal(view.supervisor.state, 'Reviewing');
  assert.equal(view.workers[0].summary, 'Reading the relevant files');
});