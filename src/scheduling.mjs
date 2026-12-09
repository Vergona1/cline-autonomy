import { z } from 'zod';
const assert = (condition, message) => { if (!condition) throw new Error(message); };

export function normalizeScope(value) {
  assert(typeof value === 'string' && value.trim() && value.length <= 500, 'Invalid write scope path.');
  const input = value.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/$/, '');
  assert(!input.startsWith('/') && !/^[a-z]:/i.test(input) && !/[\x00-\x1f:*?"<>|]/.test(input) && !input.split('/').some(p => p === '..' || p.toLowerCase() === '.git' || !p || (p!=='.' && /[. ]$/.test(p)) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p)), 'Write scope paths must be relative, unambiguous paths without traversal, wildcards or Git control files.');
  return input === '.' ? '.' : input;
}
export const scopeSchema = z.string().transform(normalizeScope);
export const ownershipSchema = z.object({ writes: z.array(scopeSchema).max(100).default([]), resources: z.array(z.string().min(1).max(200)).max(30).default([]), reason: z.string().min(1).max(1000) }).strict();
export const helperSchema = z.object({ title: z.string().min(1).max(500), instructions: z.string().min(1).max(10000), writes: z.array(scopeSchema).max(100).default([]), resources: z.array(z.string().min(1).max(200)).max(30).default([]) }).strict();
export const staffingSchema = z.object({ workers: z.number().int().min(1).max(10), reason: z.string().min(1).max(600) }).strict();

export function scopesOverlap(left, right) {
  return left.some(a => right.some(b => {
    const x = normalizeScope(a).toLowerCase(), y = normalizeScope(b).toLowerCase();
    return x === '.' || y === '.' || x === y || x.startsWith(y + '/') || y.startsWith(x + '/');
  }));
}
export function covers(scopes, file) { return scopesOverlap(scopes, [file]) && scopes.some(s => { const x = normalizeScope(s).toLowerCase(), y = normalizeScope(file).toLowerCase(); return x === '.' || x === y || y.startsWith(x + '/'); }); }
export function conflicts(a, b) { return scopesOverlap(a.writes || ['.'], b.writes || ['.']) || (a.resources || []).some(r => (b.resources || []).some(s => r.toLowerCase() === s.toLowerCase())); }
export function independentTasks(tasks, limit = 10) {
  const selected = [];
  for (const task of tasks) {
    task.waitingFor = null;
    const owner = selected.find(other => conflicts(task, other));
    if (owner) task.waitingFor = `Waiting for ${owner.title || owner.id} (${owner.id}) to release overlapping ownership`;
    else if (selected.length < limit) selected.push(task);
  }
  return selected;
}