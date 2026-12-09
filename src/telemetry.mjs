import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { readJson } from './common.mjs';

export function isTransient(message) {
  return !/401|403|invalid.*(?:key|token)|credentials|cost.limit|runtime.limit|worker blocked/i.test(message) && /ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket hang up|\b(?:429|502|503|504)\b|rate limit|service unavailable/i.test(message);
}

export function createUsageTracker() {
  const usage = { reportedCostUsd: 0, costObserved: false, inputTokens: 0, outputTokens: 0 };
  const seen = new Set();
  return { usage, accept(outer) {
    const event = outer.type === 'agent_event' ? outer.event : outer;
    if (!event) return false;
    let value = event.type === 'usage' ? event : event.metrics || event.usage;
    if (['api_req_started', 'api_req_finished'].includes(event.say)) {
      try { value = typeof event.text === 'string' ? JSON.parse(event.text) : event.text; } catch { return false; }
    }
    if (!value || typeof value !== 'object') return false;
    const cost = value.cost ?? value.totalCost;
    if (typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0) return false;
    const key = JSON.stringify([outer.ts ?? event.ts, event.id, event.say || event.type, value]);
    if (seen.has(key)) return false;
    seen.add(key);
    if (seen.size > 20000) seen.delete(seen.values().next().value);
    const cumulative = event.type === 'run_result' || (value.cost == null && value.totalCost != null);
    for (const [field, amount] of Object.entries({ reportedCostUsd: cost, inputTokens: Number(value.inputTokens ?? value.tokensIn) || 0, outputTokens: Number(value.outputTokens ?? value.tokensOut) || 0 })) {
      usage[field] = cumulative ? Math.max(usage[field], amount) : usage[field] + amount;
    }
    if (event.type === 'usage') {
      for (const [field, total] of Object.entries({ reportedCostUsd: value.totalCost, inputTokens: value.totalInputTokens, outputTokens: value.totalOutputTokens })) {
        if (typeof total === 'number' && Number.isFinite(total) && total >= 0) usage[field] = Math.max(usage[field], total);
      }
    }
    usage.costObserved = true;
    return true;
  } };
}

export function activityEvent(outer) {
  const e = outer.type === 'agent_event' ? outer.event : outer;
  if (outer.type === 'hook_event' && outer.agentId) return { agentId: outer.agentId, parentAgentId: outer.parentAgentId || null, state: /end|complete/.test(outer.hookEventName) ? 'waiting' : 'working', action: outer.hookEventName || 'Agent activity', at: outer.ts };
  if (e?.contentType === 'tool' && e.toolName) {
    const name = e.toolName.toLowerCase();
    const action = /read|view|inspect/.test(name) ? 'Reading the relevant files' : /search|find|symbol/.test(name) ? 'Finding the code I need' : /patch|write|replace|insert|edit/.test(name) ? 'Making the changes' : /browser|playwright|screenshot/.test(name) ? 'Checking it in the browser' : /run_commands|execute|terminal/.test(name) ? 'Running commands and checks' : /skill/.test(name) ? 'Checking the project guidance' : /ask_question/.test(name) ? 'Preparing a question for you' : /fetch|web|docs|context7/.test(name) ? 'Looking up the details' : 'Using a development tool';
    return { state: e.type === 'content_end' ? 'working' : 'tool', action: e.type === 'content_end' ? 'That step finished; checking what’s next' : action, tool: e.toolName, at: outer.ts };
  }
  if (e?.type === 'iteration_start') return { state: 'working', action: 'Thinking through the next step', call: e.iteration, at: outer.ts };
  if (e?.type === 'iteration_end') return { state: 'working', action: 'Getting the next step ready', at: outer.ts };
  return null;
}

export async function readRunUsage(directory) {
  const tracker = createUsageTracker();
  const log = path.join(directory, 'agent.log');
  if (fs.existsSync(log)) {
    const lines = readline.createInterface({ input: fs.createReadStream(log), crlfDelay: Infinity });
    for await (const line of lines) {
      if (line.length > 65536 || !/"usage"|api_req_finished|"run_result"/.test(line)) continue;
      try { tracker.accept(JSON.parse(line)); } catch {}
    }
  }
  let result;
  try { result = readJson(path.join(directory, 'result.json')); } catch {}
  if (result?.usage?.costObserved) tracker.accept({ type: 'run_result', usage: { totalCost: result.usage.reportedCostUsd, inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens } });
  // Session messages are a reconciliation source, not extra charges.
  const sessions = path.join(directory, 'sessions');
  let sessionCost = 0; let observed = false; const messages = new Set();
  if (fs.existsSync(sessions)) for (const entry of fs.readdirSync(sessions, { recursive: true })) {
    if (!entry.endsWith('.messages.json')) continue;
    const file = path.join(sessions, entry);
    if (fs.statSync(file).size > 32 * 1024 * 1024) continue;
    try {
      for (const m of readJson(file).messages || []) {
        const c = m.metrics?.cost;
        if (m.id && !messages.has(m.id) && typeof c === 'number' && Number.isFinite(c) && c >= 0) { messages.add(m.id); sessionCost += c; observed = true; }
      }
    } catch {}
  }
  if (observed) { tracker.usage.reportedCostUsd = Math.max(tracker.usage.reportedCostUsd, sessionCost); tracker.usage.costObserved = true; }
  return tracker.usage;
}

export async function reconcileRuns(state, directory) {
  state.runs ||= [];
  const root = path.join(directory, 'runs');
  if (!fs.existsSync(root)) return;
  for (const name of fs.readdirSync(root)) {
    const full = path.join(root, name);
    if (!fs.statSync(full).isDirectory()) continue;
    let run = state.runs.find(r => r.id === name);
    if (!run) {
      let metadata; try { metadata = readJson(path.join(full, 'run.json')); } catch {}
      const label = metadata?.label || name.replace(/-[a-z0-9]+-[a-f0-9]{10}$/, '');
      const task = state.tasks.find(t => label.startsWith(`${t.id}-turn-`));
      run = { id: name, label, taskId: task?.id || null, role: task ? 'worker' : 'supervisor', status: 'interrupted', startedAt: fs.statSync(full).birthtime.toISOString(), ...metadata };
      state.runs.push(run);
    }
    run.usage = await readRunUsage(full);
    try { const result = readJson(path.join(full, 'result.json')); run.status = result.cancelled ? 'interrupted' : result.code === 0 && !result.timedOut ? 'finished' : 'failed'; run.endedAt = result.endedAt; } catch {}
  }
  const sum = state.runs.reduce((n, r) => n + (r.usage?.reportedCostUsd || 0), 0);
  state.reportedCostUsd = Math.max(state.reportedCostUsd || 0, sum);
  state.costObserved ||= state.runs.some(r => r.usage?.costObserved);
}