#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { CONFIG_PATH, ROOT, assert, jobDir, loadConfig, readJson, resolveConnection, sleep } from './common.mjs';
import { openJobWindow } from './window.mjs';
import { applyJob, cleanupJob, createJob, getStatus, listJobs, queueControl, Supervisor } from './supervisor.mjs';
import { startSupervisor } from './jobs.mjs';
import { killTree, resolveAgentExecutable } from './process.mjs';

function parseArgs(args) {
  const options = {}; let command = 'help';
  if (args[0] && !args[0].startsWith('--')) command = args.shift();
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]; assert(arg.startsWith('--'), `Unexpected argument ${arg}.`);
    const key = arg.slice(2); assert(!(key in options), `Duplicate option ${arg}.`);
    const next = args[i + 1]; options[key] = next && !next.startsWith('--') ? args[++i] : true;
  }
  return { command, options };
}
const HELP = `Cline Autonomy — local asynchronous workers and completion supervisor

node "${path.join(ROOT, 'src', 'cli.mjs')}" <command> [options]

doctor                         Check executable and selected provider without AI calls
start --workspace ABS --request "FULL REQUEST" [--manifest ABS] [--provider ID --model ID] [--foreground]
                               Creates a job; plans automatically when no manifest supplied
status --job ID                 Show requirements/tasks, selected model, limits and evidence
list                           List recent jobs
logs --job ID [--tail 40]       Show supervisor event history (may contain project data)
message --job ID --text TEXT [--intent ask|adjust|auto]
                               Queue questions or revisions without authorizing application
pause --job ID                 Stop active workers and preserve progress
cancel --job ID                 Cancel supervisor and active child processes
resume --job ID [--retry-failed] [--reverify]
                               Resume work, or explicitly reverify a legacy completed candidate
window --job ID                 Open/reopen the local job-control application
apply --job ID --approve --commit SHA
                               Apply only the exact verified commit explicitly approved by you
cleanup --job ID                Remove clean successful worktrees; retain branches/logs
install-mcp                    Back up/merge Cline MCP configuration and install skill/rules
uninstall-mcp                  Remove only this tool's MCP entry and owned skill/rule files

Use --config ABS to choose another tooling configuration. No provider fallback is permitted.
Running jobs are fixed to their launch provider/model. Limits are in config.json.
Worktrees are NOT an operating-system sandbox. Review commands and use dev credentials.
`;
export function doctor(config) {
  const findings = []; let connection; let executable;
  try { connection = resolveConnection(config); } catch (error) { findings.push(error.message); }
  try {
    executable = resolveAgentExecutable(config);
    const result = spawnSync(executable.command, [...executable.args, '--version'], { encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert(result.status === 0, `Cline CLI did not start: ${result.error?.message || result.stderr}`);
    executable = { ...executable, version: result.stdout.trim() };
  } catch (error) { findings.push(error.message); }
  const git = spawnSync('git', ['--version'], { encoding: 'utf8', windowsHide: true });
  if (git.status !== 0) findings.push('Git is unavailable.');
  return { ready: findings.length === 0, connection, executable, git: git.stdout?.trim(), findings,
    limits: config.limits, authenticationTested: false, note: 'No paid requests made. Runtime authentication, subscription eligibility and model availability are not proven by local configuration.' };
}
async function main() {
  const { command, options } = parseArgs(process.argv.slice(2));
  if (command === 'help' || options.help) { console.log(HELP); return; }
  const config = loadConfig(options.config || CONFIG_PATH);
  let result;
  switch (command) {
    case 'doctor': result = doctor(config); if (!result.ready) process.exitCode = 1; break;
    case 'start': {
      assert(typeof options.workspace === 'string', '--workspace requires an absolute repository path.');
      assert(path.isAbsolute(options.workspace), 'Workspace path must be absolute.');
      const request = options['request-file'] ? fs.readFileSync(options['request-file'], 'utf8') : options.request;
      const job = createJob(config, { workspace: options.workspace, request, manifest: options.manifest ? readJson(options.manifest) : undefined,
        connection: options.provider || options.model ? { provider: options.provider, model: options.model } : undefined });
      if (options.foreground && !options['no-window'] && config.window.enabled) openJobWindow(config, job.id);
      result = options.foreground ? await new Supervisor(config, job.id).run() : { ...startSupervisor(config, job.id, { showWindow: !options['no-window'] && config.window.enabled }), connection: job.connection };
      break;
    }
    case 'worker': {
      if (options['launch-token']) {
        let ready = false;
        for (let attempt = 0; attempt < 100; attempt++) {
          try { const handoff = readJson(path.join(jobDir(config, options.job), 'launch.ready.json')); ready = handoff.pid === process.pid && handoff.token === options['launch-token']; } catch {}
          if (ready) break; await sleep(50);
        }
        assert(ready, 'No matching supervisor startup handoff; refusing duplicate execution.');
      }
      const supervisor = new Supervisor(config, options.job);
      const stop = () => { supervisor.state.status = 'cancelled'; supervisor.abort.abort(); };
      process.once('SIGINT', stop); process.once('SIGTERM', stop);
      result = await supervisor.run(); if (result.status !== 'completed') process.exitCode = 2; break;
    }
    case 'status': result = getStatus(config, options.job); break;
    case 'list': result = listJobs(config); break;
    case 'logs': {
      const file = path.join(jobDir(config, options.job), 'events.ndjson');
      const tail = Math.max(1, Math.min(1000, Number(options.tail) || 40));
      result = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').slice(-tail).map(line => JSON.parse(line)) : []; break;
    }
    case 'message': {
      result = queueControl(config, options.job, 'message', options.text, { intent: options.intent });
      const state=getStatus(config,options.job);
      if(!result.supervisorRunning && ['completed','revision_requested'].includes(state.status)) {
        try { result.conversation=startSupervisor(config,options.job,{conversationOnly:true,showWindow:false,windowRequired:false}); }
        catch(error){ result.note=`Message saved; conversation could not start: ${error.message}`; }
      }
      break;
    }
    case 'pause': result = queueControl(config, options.job, 'pause'); break;
    case 'cancel': {
      result = queueControl(config, options.job, 'cancel');
      if (!result.supervisorRunning) { const state = getStatus(config, options.job); for (const pid of Object.values(state.process?.childPids || {})) killTree(pid); }
      break;
    }
    case 'resume': result = startSupervisor(config, options.job, { retryFailed: Boolean(options['retry-failed']), reverify: options.reverify === true, showWindow: !options['no-window'] && config.window.enabled }); break;
    case 'window': result = openJobWindow(config, options.job); break;
    case 'apply': result = applyJob(config, options.job, { approved: options.approve === true, expectedCommit: options.commit }); break;
    case 'cleanup': result = cleanupJob(config, options.job); break;
    case 'install-mcp': case 'uninstall-mcp': {
      const { install, uninstall } = await import('./setup.mjs'); result = command === 'install-mcp' ? install(config) : uninstall(config); break;
    }
    default: throw new Error(`Unknown command ${command}.\n${HELP}`);
  }
  console.log(JSON.stringify(result, null, 2));
}
if (process.argv[1] && path.resolve(process.argv[1]) === path.join(ROOT, 'src', 'cli.mjs')) {
  main().catch(error => { console.error(JSON.stringify({ error: error.message })); process.exitCode = 1; });
}