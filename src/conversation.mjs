import { z } from 'zod';
import { now, uid } from './common.mjs';
import { helperSchema, ownershipSchema } from './scheduling.mjs';

export const questionSchema = z.object({ text: z.string().min(1).max(500), choices: z.array(z.string().min(1).max(100)).max(5).default([]), taskId: z.string().max(80).nullable().default(null) }).strict();
export const replySchema = z.object({
  reply: z.string().min(1).max(600),
  directives: z.array(z.object({ taskId: z.string().max(80).nullable(), instruction: z.string().min(1).max(4000) }).strict()).max(100),
  question: questionSchema.nullable().default(null),
}).strict();
export const updateSchema = z.object({ summary: z.string().min(1).max(240), question: questionSchema.nullable().optional(), ownershipRequest: ownershipSchema.optional(), helperRequest: helperSchema.optional() }).strict();

export function appendChat(state, role, text, extra = {}) {
  const message = { id: uid(), role, text, at: now(), ...extra };
  state.chat = [...(state.chat || []), message].slice(-500);
  return message;
}

export function eventUpdate(type, payload, state) {
  const name = state.tasks?.find(t => t.id === payload.taskId)?.title || payload.taskId || 'The worker';
  switch (type) {
    case 'started': return 'I’m here. Let’s pick up the work.';
    case 'planning': return 'I’m figuring out the full plan before splitting up the work.';
    case 'planned': return `The plan is ready: ${payload.tasks} pieces of work. I’ll start the ones that can run together.`;
    case 'batch_started': return `I’m handing work to ${payload.taskIds.length === 1 ? 'one worker' : `${payload.taskIds.length} workers`}.`;
    case 'team_selected': return `I’m using ${payload.workers} ${payload.workers === 1 ? 'worker' : 'workers'} for this batch. ${payload.reason}`;
    case 'ownership_wait': return `${name} is waiting for shared files or resources. I’ll hand over the updated version when it’s safe.`;
    case 'ownership_granted': return `${name} can now use the extra files. I’ve updated its write scope.`;
    case 'helper_scheduled': return `I’ve scheduled a helper for ${name}. It uses the same team limit and an isolated worktree.`;
    case 'revision_requested': return 'I’ve saved your revision request. The previous candidate is no longer approved for application. Resume revisions when you’re ready.';
    case 'applied': return 'Your approved changes are now on the original branch. Nothing was pushed or deployed.';
    case 'task_ready': return `${name} is ready. I’ll check how it fits with the rest.`;
    case 'task_recovered': return `${name}’s saved work passed its checks. No need to repeat it.`;
    case 'task_integrated': return `${name} passed its checks and is now in the combined version.`;
    case 'task_failed': return `${name} hit a problem. ${String(payload.message || '').slice(0, 180)}`;
    case 'integration_failed': return `${name} didn’t merge cleanly. I’m keeping the work safe.`;
    case 'reviewing': return 'The checks passed. I’m taking a separate look at the whole result now.';
    case 'reviewed': return payload.approved ? 'The review looks good. I’m checking the last acceptance details.' : 'The review found something to fix. I’m sending it back.';
    case 'repairing': return 'I’m fixing the remaining issues before running the checks again.';
    case 'verifying': return 'The pieces are together. I’m testing the whole thing now.';
    case 'completed': return 'Everything passed the final checks and review. It’s ready for you to apply; I haven’t changed your original branch.';
    case 'pause': return 'Paused. Your work is safe; we can pick up here later.';
    case 'cancel': return 'Stopped. I’ve kept the files and branches for you.';
    case 'window_disconnected': return 'The window disconnected, so I paused the work.';
    case 'agent_retry': return 'The model connection had a hiccup. I’ll retry shortly without losing the work.';
    case 'limit': return `I stopped at the execution limit. ${payload.message}`;
    case 'stopped': return state.status === 'blocked' ? `I need a hand before continuing. ${String(payload.message || '').slice(0, 220)}` : null;
    default: return null;
  }
}