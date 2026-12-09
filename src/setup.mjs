import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, assert, now, readJson, writeJson } from './common.mjs';

const MARKER = '<!-- cline-autonomy-managed-v1 -->';
const RULE = `${MARKER}
# End-to-end execution and autonomous jobs

- Treat the full user request as the unit of completion. Architecture, scaffolding and individual phases are milestones, not completion. Unless the user requests phased delivery, proceed through all agreed work without asking permission between phases.
- Maintain a complete requirement/task checklist, including implementation, integration, relevant tests, runtime/browser checks, and documentation. Do not silently defer features into "future work" or replace them with TODOs/mocks.
- Before completion, reconcile the result with the original request and distinguish implemented, verified, blocked and unavailable verification. Preserve original scope in compaction/handoffs. Respect the current interaction mode and user cancellation.
- For explicitly authorized long-running implementation, use the cline-autonomy MCP to launch a job with the COMPLETE specification. It runs outside the chat and does not receive this conversation automatically.
- Confirm the launch provider/model shown by autonomy_start matches the intended billing route. Workers snapshot shared Cline settings; changing the selector does not change an active job. Pass explicit provider/model if the selected connection is not reflected in shared settings. Never silently substitute a billing provider.
- Poll autonomy_status or report the job ID as RUNNING, not finished. Do not edit the original repository while a job is running. Worker/task completion is not overall completion. A completed job is ready for user review, not user-approved. Questions use message intent ask; revisions use adjust and invalidate acceptance. Apply only with explicit user approval and the exact expectedCommit.
- User messages can be sent with autonomy_message; urgent changes should pause first. Respect real blockers and configured spending/runtime/retry limits rather than looping forever.
- Do not launch another autonomy job from inside a worker. Worktree isolation is not a sandbox; use development credentials and avoid unrequested deployments, purchases, destructive remote changes or personal browser profiles.
`;
const SKILL = `---
name: cline-autonomy
description: Launch, monitor, pause, resume and integrate end-to-end asynchronous Cline coding jobs with isolated parallel workers. Use when the user requests long-running autonomous development or wants the full task completed without stopping after intermediate phases.
---
${MARKER}
# Autonomous end-to-end coding

1. Establish the user's full scope, constraints, acceptance criteria, repository root, and authorization boundaries. In Plan mode, plan only: do not launch implementation.
2. Ensure the target repository is clean and committed. Ask before committing/stashing the user's unrelated changes. Do not modify the chat workspace as though it were a product repository.
3. Call autonomy_start with the absolute repository path and the complete specification. Default workers use the saved shared Cline provider/model at launch, not arbitrary bundled presets. The response displays the actual billing route. Supply explicit provider/model if needed.
4. Planning and worker processes run in background Git worktrees. A persistent supervisor keeps executing dependency-ready tasks, retries incomplete tasks within limits, integrates worker commits, and requires final checks and independent acceptance review.
5. Use autonomy_status and autonomy_logs to monitor. Avoid rapid pointless polling. User follow-ups go through autonomy_message; use autonomy_pause before changing in-flight scope urgently. autonomy_cancel kills active process trees and preserves work.
6. If blocked, inspect the exact failures and ask for missing decisions/credentials as necessary. Resume only after resolving the blocker. retryFailed resets exhausted failed-task attempts only; it is not permission to bypass acceptance or spending limits.
7. When status is completed, explain the branch/worktree, exact finalCommit and verification results. Keep chat available for questions (intent ask, no edits) and revisions (intent adjust, acceptance invalidated; resume for fresh checks/review). Apply via autonomy_apply with approved true and expectedCommit only when the user explicitly authorizes that candidate. It refuses stale candidates, pending messages, active execution and dirty/moved original branches. No push/deploy is implied.

The tooling project is at ${ROOT}. Run node "${path.join(ROOT, 'src', 'cli.mjs')}" doctor for an offline readiness check. Runtime model/authentication availability needs a live request; offline readiness is not proof.
`;
function configPaths(config) {
  const home = os.homedir();
  return [...new Set([
    path.join(config.connection.settingsDirectory, 'cline_mcp_settings.json'),
    path.join(home, 'AppData', 'Roaming', 'Code', 'User', 'globalStorage', 'saoudrizwan.claude-dev', 'settings', 'cline_mcp_settings.json'),
  ])].filter((file, index) => index === 0 || fs.existsSync(path.dirname(file)));
}
function ownedWrite(file, content) {
  if (fs.existsSync(file)) assert(fs.readFileSync(file, 'utf8').includes(MARKER), `Refusing to overwrite user-owned file ${file}.`);
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content, { mode: 0o600 });
}
export function install(config) {
  const settings = [];
  const ruleFile = path.join(os.homedir(), '.cline', 'rules', 'cline-autonomy.md');
  const skillFile = path.join(os.homedir(), '.cline', 'skills', 'cline-autonomy', 'SKILL.md');
  for (const file of [ruleFile, skillFile]) if (fs.existsSync(file)) assert(fs.readFileSync(file, 'utf8').includes(MARKER), `Refusing to overwrite user-owned file ${file}.`);
  const plans = configPaths(config).map(file => {
    const data = fs.existsSync(file) ? readJson(file) : { mcpServers: {} };
    assert(data && typeof data.mcpServers === 'object' && !Array.isArray(data.mcpServers), `Invalid MCP settings ${file}.`);
    const existing = data.mcpServers['cline-autonomy'];
    assert(!existing || existing.args?.includes(path.join(ROOT, 'src', 'mcp.mjs')), `An unrelated cline-autonomy MCP entry already exists in ${file}.`);
    return { file, data };
  });
  for (const { file, data } of plans) {
    const backup = fs.existsSync(file) ? `${file}.backup-${Date.now()}` : null;
    if (backup) fs.copyFileSync(file, backup);
    data.mcpServers['cline-autonomy'] = { command: process.execPath, args: [path.join(ROOT, 'src', 'mcp.mjs')], env: { CLINE_AUTONOMY_CONFIG: config.configFile }, disabled: false, autoApprove: ['autonomy_status', 'autonomy_list', 'autonomy_logs'] };
    writeJson(file, data); settings.push({ file, backup });
  }
  ownedWrite(ruleFile, RULE); ownedWrite(skillFile, SKILL);
  return { installed: true, settings, ruleFile, skillFile, installedAt: now(), note: 'Reload Cline/MCP servers if tools do not appear. Only status/list/logs are auto-approved; launching, applying and other controls require normal Cline approval (YOLO overrides this). No paid job was started.' };
}
export function uninstall(config) {
  const changed = [];
  for (const file of configPaths(config)) {
    if (!fs.existsSync(file)) continue;
    const data = readJson(file);
    if (!data.mcpServers?.['cline-autonomy']?.args?.includes(path.join(ROOT, 'src', 'mcp.mjs'))) continue;
    fs.copyFileSync(file, `${file}.backup-${Date.now()}`); delete data.mcpServers['cline-autonomy']; writeJson(file, data); changed.push(file);
  }
  for (const file of [path.join(os.homedir(), '.cline', 'rules', 'cline-autonomy.md'), path.join(os.homedir(), '.cline', 'skills', 'cline-autonomy', 'SKILL.md')]) {
    if (fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes(MARKER)) { fs.unlinkSync(file); changed.push(file); }
  }
  return { uninstalled: true, changed, note: 'Existing jobs, dependencies, branches and logs are untouched. Cancel running jobs separately.' };
}