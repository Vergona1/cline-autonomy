import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { ROOT, assert, now } from './common.mjs';
import { inside } from './common.mjs';
import { createUsageTracker, activityEvent } from './telemetry.mjs';

export function killTree(pid) {
  if (!pid) return;
  if (process.platform === 'win32') spawnSync('taskkill.exe', ['/pid', String(pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' });
  else {
    try { process.kill(-pid, 'SIGTERM'); } catch { try { process.kill(pid, 'SIGTERM'); } catch {} }
    const timer = setTimeout(() => { try { process.kill(-pid, 'SIGKILL'); } catch {} }, 2000); timer.unref();
  }
}
export async function runProcess(command, args, { cwd, input, env = {}, timeoutMs = 300000, signal, logFile, onEvent, onPid } = {}) {
  assert(!signal?.aborted, 'Cancelled.');
  fs.mkdirSync(path.dirname(logFile || path.join(ROOT, '.autonomy', 'unused')), { recursive: true });
  const log = logFile ? fs.createWriteStream(logFile, { flags: 'a', mode: 0o600 }) : null;
  const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, windowsHide: true, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'], shell: false });
  onPid?.(child.pid);
  let stdout = ''; let stderr = ''; let lineBuffer = ''; let timedOut = false; let callbackError;
  const maxCapture = 2 * 1024 * 1024;
  const capture = (previous, text) => (previous + text).slice(-maxCapture);
  child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
  child.stdout.on('data', text => {
    stdout = capture(stdout, text); log?.write(text);
    lineBuffer += text;
    while (lineBuffer.includes('\n')) {
      const end = lineBuffer.indexOf('\n'); const line = lineBuffer.slice(0, end).trim(); lineBuffer = lineBuffer.slice(end + 1);
      let event; try { event = JSON.parse(line); } catch {}
      if (event && typeof event === 'object') {
        try { onEvent?.(event); } catch (error) { callbackError = error; killTree(child.pid); }
      }
    }
    if (lineBuffer.length > maxCapture) lineBuffer = lineBuffer.slice(-maxCapture);
  });
  child.stderr.on('data', text => { stderr = capture(stderr, text); log?.write(`[stderr] ${text}`); });
  child.stdin.on('error', () => {});
  child.stdin.end(input || '');
  const cancel = () => killTree(child.pid);
  signal?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(() => { timedOut = true; cancel(); }, timeoutMs);
  const result = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, exitSignal) => resolve({ code, exitSignal, stdout, stderr, timedOut, cancelled: Boolean(signal?.aborted), pid: child.pid }));
  }).finally(() => { clearTimeout(timer); signal?.removeEventListener('abort', cancel); log?.end(); onPid?.(null); });
  if (callbackError) throw callbackError;
  return result;
}
export function resolveAgentExecutable(config) {
  if (config.agentExecutable) return config.agentExecutable;
  const platform = `${process.platform}-${process.arch}`;
  const packages = { 'win32-x64': 'windows-x64', 'win32-arm64': 'windows-arm64', 'linux-x64': 'linux-x64', 'linux-arm64': 'linux-arm64', 'darwin-x64': 'darwin-x64', 'darwin-arm64': 'darwin-arm64' };
  const suffix = packages[platform];
  const local = suffix && path.join(ROOT, 'node_modules', '@cline', `cli-${suffix}`, 'bin', process.platform === 'win32' ? 'cline.exe' : 'cline');
  if (local && fs.existsSync(local)) return { command: local, args: [] };
  throw new Error('Pinned Cline CLI executable is missing. Run npm run install:cline in the tooling folder.');
}
export function agentArgs(connection, config, cwd, promptFile) {
  const clineRoot = path.resolve(connection.settingsDirectory, '..', '..');
  return ['--json', '--auto-approve', String(config.autoApprove), '--provider', connection.provider, '--model', connection.model,
    '--config', clineRoot, '--cwd', cwd, '--timeout', String(config.limits.agentTimeoutSeconds),
    `Read the full task instructions at ${promptFile}. Execute them in the current workspace. Do not stop after an intermediate phase.`];
}
export async function runAgent({ config, connection, cwd, prompt, directory, signal, onPid, onUsage, onActivity }) {
  fs.mkdirSync(directory, { recursive: true });
  const promptFile = path.join(directory, 'instructions.md');
  fs.writeFileSync(promptFile, prompt, { mode: 0o600 });
  const executable = resolveAgentExecutable(config);
  const events = [];
  const tracker = createUsageTracker(); const usage = tracker.usage;
  let finishReason; let actualConnection; let connectionMismatch; let agentPid;
  const result = await runProcess(executable.command, [...executable.args, ...agentArgs(connection, config, cwd, promptFile)], {
    cwd, signal, timeoutMs: config.limits.agentTimeoutSeconds * 1000, logFile: path.join(directory, 'agent.log'), onPid: pid => { agentPid = pid; onPid?.(pid); },
    env: {
      CLINE_SESSION_DATA_DIR: path.join(directory, 'sessions'),
      CLINE_MCP_SETTINGS_PATH: path.join(directory, 'mcp.json'),
      CLINE_AUTONOMY_WORKER: '1', CLINE_AUTONOMY_PROMPT_FILE: promptFile,
      CLINE_AUTONOMY_WORKSPACE: cwd,
      CLINE_AUTONOMY_CONNECTION: JSON.stringify({ provider: connection.provider, model: connection.model }),
      CLINE_TELEMETRY_DISABLED: '1', NO_COLOR: '1',
    },
    onEvent: event => {
      const activity = activityEvent(event); if (activity) onActivity?.(activity);
      if (events.length < 500) events.push(event);
      if (event.type === 'run_start') {
        actualConnection = { provider: event.providerId, model: event.modelId };
        if (actualConnection.provider !== connection.provider || actualConnection.model !== connection.model) {
          connectionMismatch = `Cline launched ${actualConnection.provider}/${actualConnection.model}, not the requested ${connection.provider}/${connection.model}.`;
          killTree(agentPid);
        }
      }
      if (event.type === 'run_result') finishReason = event.finishReason;
      if (tracker.accept(event)) onUsage?.({ ...usage });
    },
  });
  fs.writeFileSync(path.join(directory, 'result.json'), JSON.stringify({ code: result.code, timedOut: result.timedOut, cancelled: result.cancelled, usage, finishReason, actualConnection, connectionMismatch, endedAt: now() }, null, 2));
  return { ...result, usage, events, finishReason, actualConnection, connectionMismatch };
}
export async function runCheck(check, cwd, directory, config, signal, onPid) {
  const actualCwd = path.resolve(cwd, check.cwd);
  const rel = path.relative(cwd, actualCwd);
  assert(!rel.startsWith('..') && !path.isAbsolute(rel), `Check ${check.id} escapes its workspace.`);
  assert(inside(fs.realpathSync(cwd), fs.realpathSync(actualCwd)), `Check ${check.id} escapes its workspace through a symlink/junction.`);
  const command = process.platform === 'win32' ? 'powershell.exe' : '/bin/sh';
  const args = process.platform === 'win32' ? ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference = 'Stop'\n${check.command}\n$checkSucceeded = $?\nif ($LASTEXITCODE -ne $null) { exit $LASTEXITCODE }; if (-not $checkSucceeded) { exit 1 }`] : ['-c', check.command];
  const startedAt = now();
  const result = await runProcess(command, args, { cwd: actualCwd, signal, onPid, timeoutMs: (check.timeoutSeconds || config.limits.checkTimeoutSeconds) * 1000, logFile: path.join(directory, `check-${check.id}.log`) });
  return { id: check.id, command: check.command, cwd: check.cwd, passed: result.code === 0 && !result.timedOut && !result.cancelled, code: result.code, timedOut: result.timedOut, startedAt, endedAt: now(), output: (result.stdout + '\n' + result.stderr).slice(-12000) };
}