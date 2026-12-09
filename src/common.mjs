import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { scopeSchema } from './scheduling.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CONFIG_PATH = process.env.CLINE_AUTONOMY_CONFIG || path.join(ROOT, 'config.json');
export const now = () => new Date().toISOString();
export const uid = () => `${Date.now().toString(36)}-${crypto.randomBytes(5).toString('hex')}`;
export const hash = value => crypto.createHash('sha256').update(value).digest('hex');
export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
export function assert(condition, message) { if (!condition) throw new Error(message); }
export function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); }
export function writeJson(file, value, { rename = fs.renameSync, wait = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  try {
    for (let attempt = 0; ; attempt++) {
      try { rename(temp, file); break; } catch (error) {
        if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || attempt >= 6) throw error;
        wait(10 * 2 ** attempt);
      }
    }
  } finally { try { fs.unlinkSync(temp); } catch {} }
}
export function inside(parent, child) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel));
}
export function alive(pid) {
  if (!Number.isInteger(pid) || pid < 1) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}
export const idSchema = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/);
export const checkSchema = z.object({
  id: idSchema,
  command: z.string().min(1).max(12000),
  cwd: z.string().default('.'),
  timeoutSeconds: z.number().int().min(1).max(7200).optional(),
}).strict();
export const taskSchema = z.object({
  id: idSchema,
  title: z.string().min(1).max(500),
  instructions: z.string().min(1).max(40000),
  dependsOn: z.array(idSchema).default([]),
  requirementIds: z.array(idSchema).min(1),
  checks: z.array(checkSchema).default([]),
  writes: z.array(scopeSchema).max(100).default(['.']),
  resources: z.array(z.string().min(1).max(200)).max(30).default([]),
}).strict();
export const manifestSchema = z.object({
  requirements: z.array(z.object({ id: idSchema, description: z.string().min(1).max(4000) }).strict()).min(1),
  tasks: z.array(taskSchema).min(1).max(100),
  checks: z.array(checkSchema).min(1).max(30),
  staffing: z.object({ workers: z.number().int().min(1).max(10), reason: z.string().min(1).max(600) }).strict().optional(),
}).strict();
export function validateManifest(input) {
  const manifest = manifestSchema.parse(input);
  const unique = (values, kind) => assert(new Set(values).size === values.length, `Duplicate ${kind} IDs.`);
  unique(manifest.requirements.map(r => r.id), 'requirement');
  unique(manifest.tasks.map(t => t.id), 'task');
  unique(manifest.checks.map(c => c.id), 'check');
  const reqs = new Set(manifest.requirements.map(r => r.id));
  const tasks = new Map(manifest.tasks.map(t => [t.id, t]));
  for (const task of manifest.tasks) {
    unique(task.checks.map(c => c.id), `check in ${task.id}`);
    for (const id of task.requirementIds) assert(reqs.has(id), `Task ${task.id} refers to missing requirement ${id}.`);
    for (const id of task.dependsOn) assert(tasks.has(id) && id !== task.id, `Invalid dependency ${id} for ${task.id}.`);
  }
  for (const id of reqs) assert(manifest.tasks.some(t => t.requirementIds.includes(id)), `Requirement ${id} has no task.`);
  const visited = new Set(); const visiting = new Set();
  const visit = id => {
    assert(!visiting.has(id), `Dependency cycle at ${id}.`);
    if (visited.has(id)) return;
    visiting.add(id); tasks.get(id).dependsOn.forEach(visit); visiting.delete(id); visited.add(id);
  };
  tasks.forEach((_, id) => visit(id));
  return manifest;
}
const configSchema = z.object({
  stateDirectory: z.string().default('.autonomy'),
  connection: z.object({
    source: z.enum(['cline', 'explicit']).default('cline'),
    settingsDirectory: z.string().min(1),
    mode: z.enum(['act', 'plan']).default('act'),
    provider: z.string().optional(), model: z.string().optional(),
  }).strict(),
  limits: z.object({
    maxParallel: z.number().int().min(1).max(10).default(10),
    maxTurnsPerTask: z.number().int().min(1).max(100).default(12),
    maxTaskAttempts: z.number().int().min(1).max(10).default(2),
    maxNoProgressTurns: z.number().int().min(1).max(20).default(3),
    maxRuntimeMinutes: z.number().min(1).max(1440).default(240),
    agentTimeoutSeconds: z.number().int().min(1).max(7200).default(1800),
    checkTimeoutSeconds: z.number().int().min(1).max(7200).default(300),
    maxReportedCostUsd: z.number().positive().default(30),
  }).strict(),
  autoApprove: z.boolean().default(true),
  requireIndependentReview: z.boolean().default(true),
  window: z.object({ enabled: z.boolean().default(true), closePauses: z.boolean().default(true) }).strict().default({ enabled: true, closePauses: true }),
  allowedWorkspaceRoots: z.array(z.string()).default([]),
  agentExecutable: z.object({ command: z.string().min(1), args: z.array(z.string()).default([]) }).strict().nullable().default(null),
}).strict();
export function loadConfig(file = CONFIG_PATH) {
  const config = configSchema.parse(readJson(file));
  config.stateDirectory = path.resolve(path.dirname(file), config.stateDirectory);
  config.connection.settingsDirectory = path.resolve(config.connection.settingsDirectory);
  return { ...config, configFile: path.resolve(file) };
}
export function resolveConnection(config, override = {}) {
  if (config.connection.source === 'explicit') assert(config.connection.provider && config.connection.model, 'Explicit connection mode requires both provider and model in config.json.');
  const store = readJson(path.join(config.connection.settingsDirectory, 'providers.json'));
  const provider = override.provider || config.connection.provider || store.lastUsedProvider;
  assert(provider && /^[a-zA-Z0-9-]+$/.test(provider), 'No valid selected provider. Configure Cline authentication first.');
  const settings = store.providers?.[provider]?.settings;
  assert(settings, `Provider ${provider} is not configured in the shared Cline settings. No fallback is allowed.`);
  const model = override.model || config.connection.model || settings.model;
  assert(typeof model === 'string' && model.trim(), `No model selected for ${provider}. Select one in Cline first.`);
  const authenticated = Boolean(settings.apiKey || settings.auth?.apiKey || settings.auth?.accessToken || settings.aws?.profile || settings.aws?.accessKey);
  const local = ['ollama', 'lmstudio', 'claude-code'].includes(provider);
  assert(authenticated || local, `Credentials are missing for ${provider}. Authenticate this provider in Cline; no fallback is allowed.`);
  return { provider, model, settingsDirectory: config.connection.settingsDirectory, source: override.provider || override.model ? 'explicit override' : config.connection.source, selectedAt: now() };
}
export function jobDir(config, id) { idSchema.parse(id); return path.join(config.stateDirectory, 'jobs', id); }
export function readJob(config, id) { return readJson(path.join(jobDir(config, id), 'state.json')); }
export function publicJob(job) {
  return { ...job, config: undefined };
}
export function acquireLock(file, data = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(file, 'wx', 0o600);
      fs.writeFileSync(fd, JSON.stringify({ ...data, pid: process.pid, createdAt: now() })); fs.closeSync(fd);
      return () => { try { if (readJson(file).pid === process.pid) fs.unlinkSync(file); } catch {} };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      let owner; try { owner = readJson(file); } catch { throw new Error(`Unreadable lock ${file}; inspect it before removing it.`); }
      assert(!alive(owner.pid), `Another running process owns this workspace/job (PID ${owner.pid}).`);
      fs.unlinkSync(file);
    }
  }
  throw new Error(`Could not acquire lock ${file}.`);
}