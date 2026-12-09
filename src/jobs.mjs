import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT, alive, assert, jobDir, readJob, readJson, writeJson, acquireLock, uid } from './common.mjs';
import { openJobWindow } from './window.mjs';
import { inspectRepository } from './git.mjs';

export function startSupervisor(config, id, { retryFailed = false, reverify = false, showWindow = config.window?.enabled !== false, windowRequired = showWindow, conversationOnly = false } = {}) {
  if (showWindow) openJobWindow(config, id);
  const directory = jobDir(config, id);
  if (windowRequired) {
    let attached = false;
    for (let attempt = 0; attempt < 300; attempt++) {
      try { attached = readJson(path.join(directory, 'window-lease.json')).expiresAt > Date.now(); } catch {}
      if (attached) break;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
    assert(attached, 'The job window has not connected. Execution was not launched. Reopen the window and resume there.');
  }
  const releaseControl=acquireLock(path.join(directory,'control.lock'));
  let release;
  try {
  release=acquireLock(path.join(directory, 'launch.lock'));
  const state = readJob(config, id);
  assert(!alive(state.process.supervisorPid), 'Job supervisor is already running.');
  if(!conversationOnly && state.originalBranch===undefined) {
    const original=inspectRepository(state.workspace);assert(original.baseCommit===state.baseCommit,'Original branch changed since launch; manually reconcile and reverify.');state.originalBranch=original.originalBranch;
  }
  if(state.status==='completed' && !state.acceptance && !conversationOnly) {
    assert(reverify, 'Legacy candidate needs explicit reverify before commit-bound verification/application.');
    const original=inspectRepository(state.workspace);assert(original.baseCommit===state.baseCommit,'Original branch changed since launch; manually reconcile and reverify.');
    if(state.originalBranch===undefined)state.originalBranch=original.originalBranch;
  }
  assert(state.status !== 'applied' && (state.status !== 'completed' || conversationOnly || reverify && !state.acceptance), 'Candidate is ready for review. Chat before applying, or request revisions.');
  for (const pid of Object.values(state.process.childPids || {})) assert(!alive(pid), `Previous worker PID ${pid} is still alive. Cancel/stop it before resuming.`);
  if (retryFailed) for (const task of state.tasks) if (['failed', 'interrupted'].includes(task.status)) { task.attempts = 0; task.status = 'pending'; }
  if (!conversationOnly) state.status = 'queued';
  state.conversationOnly = conversationOnly;
  state.windowRequired = windowRequired;
  const launchToken = uid();
  writeJson(path.join(jobDir(config, id), 'state.json'), state);
  const output = fs.openSync(path.join(jobDir(config, id), 'supervisor.log'), 'a', 0o600);
  const child = spawn(process.execPath, [path.join(ROOT, 'src', 'cli.mjs'), 'worker', '--job', id, '--config', config.configFile, '--launch-token', launchToken], {
    cwd: ROOT, detached: true, windowsHide: true, stdio: ['ignore', output, output],
    env: { ...process.env, CLINE_AUTONOMY_CONFIG: config.configFile, CLINE_AUTONOMY_WORKER: '1' },
  });
  fs.closeSync(output);
  assert(child.pid, 'Supervisor spawn failed; execution was not started.');
  // The child waits for launch.ready: this is the only safe parent state write after spawn.
  state.process.supervisorPid = child.pid;
  writeJson(path.join(directory, 'state.json'), state);
  writeJson(path.join(directory, 'launch.ready.json'), { pid: child.pid, token: launchToken });
  child.once('error', error => {
    try { const failed = readJob(config, id); failed.status = 'failed'; failed.errors.push(`Supervisor spawn failed: ${error.message}`); writeJson(path.join(jobDir(config, id), 'state.json'), failed); } catch {}
  });
  child.unref();
  for (let attempt = 0; attempt < 100; attempt++) {
    const current = readJob(config, id);
    if (conversationOnly || current.status !== 'queued') return { id, supervisorPid: child.pid, status: current.status, window: showWindow, note: 'Supervisor is independent of this chat. The visible window controls execution; closing it pauses by default. Do not edit the target repository concurrently.' };
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  }
  throw new Error('Supervisor startup is pending. Inspect status before retrying; do not start a duplicate job.');
  } finally { release?.(); releaseControl(); }
}