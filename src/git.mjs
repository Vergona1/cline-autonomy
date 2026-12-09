import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { assert, hash } from './common.mjs';

export function git(cwd, args, { allowFailure = false } = {}) {
  const result = spawnSync('git', ['-c', 'core.quotePath=false', ...args], { cwd, encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (!allowFailure && result.status !== 0) throw new Error(`Git ${args[0]} failed: ${(result.stderr || result.stdout).slice(-4000)}`);
  return { code: result.status, stdout: result.stdout?.trimEnd() || '', stderr: result.stderr?.trimEnd() || '' };
}
export function inspectRepository(workspace) {
  const cwd = fs.realpathSync(workspace);
  const root = git(cwd, ['rev-parse', '--show-toplevel']).stdout;
  assert(path.resolve(root).toLowerCase() === cwd.toLowerCase(), 'Use the Git repository root as the workspace.');
  const head = git(cwd, ['rev-parse', 'HEAD']).stdout;
  const status = git(cwd, ['status', '--porcelain']).stdout;
  assert(!status, 'Workspace has uncommitted/untracked changes. Commit or stash them before starting an isolated autonomy job.');
  return { workspace: cwd, baseCommit: head, originalBranch: git(cwd, ['symbolic-ref', '--quiet', '--short', 'HEAD'], { allowFailure: true }).stdout || null };
}
export function addWorktree(repo, directory, branch, commit) {
  fs.mkdirSync(path.dirname(directory), { recursive: true });
  git(repo, ['worktree', 'add', '-b', branch, directory, commit]);
  return directory;
}
export function fingerprint(cwd) {
  const diff = git(cwd, ['diff', 'HEAD', '--binary']).stdout;
  const files = git(cwd, ['ls-files', '--others', '--exclude-standard', '-z']).stdout.split('\0').filter(Boolean).sort();
  const chunks = [git(cwd, ['rev-parse', 'HEAD']).stdout, diff];
  for (const file of files) {
    const full = path.join(cwd, file);
    try { const stat = fs.lstatSync(full); if (stat.isFile()) chunks.push(file, hash(fs.readFileSync(full))); else chunks.push(file, String(stat.size)); } catch {}
  }
  return hash(chunks.join('\0'));
}
export function commitChanges(cwd, message) {
  git(cwd, ['add', '-A']);
  const dirty = git(cwd, ['diff', '--cached', '--quiet'], { allowFailure: true });
  if (dirty.code === 1) git(cwd, ['-c', 'user.name=Cline Autonomy', '-c', 'user.email=cline-autonomy@localhost', 'commit', '-m', message]);
  else assert(dirty.code === 0, 'Unable to inspect staged changes.');
  return git(cwd, ['rev-parse', 'HEAD']).stdout;
}
export function changedFiles(cwd, base = 'HEAD') {
  return [...new Set([
    ...git(cwd, ['diff', '--name-only', '--no-renames', '-z', base]).stdout.split('\0'),
    ...git(cwd, ['log', '--format=', '--name-only', '--no-renames', '-z', `${base}..HEAD`]).stdout.split('\0').map(s=>s.replace(/^\n+/,'')),
    ...git(cwd, ['ls-files', '--others', '--exclude-standard', '-z']).stdout.split('\0'),
  ].filter(Boolean))];
}
export function integrateTask(integration, worker, base, taskId) {
  assert(!git(integration, ['status', '--porcelain']).stdout, 'Integration worktree must be clean before merging a worker.');
  const previous = git(integration, ['rev-parse', 'HEAD']).stdout;
  const commit = commitChanges(worker, `autonomy: ${taskId}`);
  const commits = git(worker, ['rev-list', '--reverse', `${base}..${commit}`]).stdout.split('\n').filter(Boolean);
  for (const sha of commits) {
    const result = git(integration, ['-c', 'user.name=Cline Autonomy', '-c', 'user.email=cline-autonomy@localhost', 'cherry-pick', sha], { allowFailure: true });
    if (result.code !== 0) {
      git(integration, ['cherry-pick', '--abort'], { allowFailure: true });
      // Only this supervisor-owned, initially clean integration worktree is reset.
      // Worker branches and the user's original worktree are never reset.
      git(integration, ['reset', '--hard', previous]);
      throw new Error(`Integration conflict for ${taskId}. Worker changes are preserved in ${worker}. ${result.stderr.slice(-1000)}`);
    }
  }
  return git(integration, ['rev-parse', 'HEAD']).stdout;
}