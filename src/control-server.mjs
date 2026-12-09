import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ROOT, jobDir, readJob, writeJson, alive } from './common.mjs';
import { applyJob, queueControl } from './supervisor.mjs';
import { changedFiles, git } from './git.mjs';
import { reconcileRuns } from './telemetry.mjs';
import { controlView, tailEvents, redact } from './control-view.mjs';

export async function createControlServer(config, id, { leaseMs = 120000, closeGraceMs = 8000 } = {}) {
  const directory = jobDir(config, id); readJob(config, id);
  // Reconcile old telemetry only while no supervisor owns state.
  const saved = readJob(config, id);
  if (!alive(saved.process?.supervisorPid) && !fs.existsSync(path.join(directory, 'launch.lock'))) {
    await reconcileRuns(saved, directory);
  }
  const token = crypto.randomBytes(32).toString('hex'); const clients = new Map(); let previouslyAttached = false; let busy = false;
  const persistLease = () => writeJson(path.join(directory, 'window-lease.json'), { expiresAt: Math.max(0, ...clients.values()), updatedAt: Date.now() });
  const assets = { '/': ['control.html', 'text/html'], '/control.mjs': ['control.mjs', 'text/javascript'], '/control.css': ['control.css', 'text/css'], '/layout.css': ['layout.css', 'text/css'] };
  const reply = (res, code, data) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
  let url;
  const server = http.createServer(async (req, res) => {
    res.setHeader('cache-control', 'no-store'); res.setHeader('referrer-policy', 'no-referrer'); res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('content-security-policy', "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    try {
      if (req.headers.host !== new URL(url).host) return reply(res, 403, { error: 'Invalid local host.' });
      if (req.headers.origin && req.headers.origin !== url) return reply(res, 403, { error: 'Cross-origin access denied.' });
      const pathname = new URL(req.url, url).pathname;
      if (req.method === 'GET' && pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }
      if (req.method === 'GET' && assets[pathname]) {
        const [file, mime] = assets[pathname]; const data = fs.readFileSync(path.join(ROOT, 'src', 'ui', file)); res.writeHead(200, { 'content-type': mime }); return res.end(data);
      }
      let body = {};
      if (req.method === 'POST') {
        let raw = ''; let size = 0;
        for await (const chunk of req) { size += chunk.length; if (size > 22000) return reply(res, 413, { error: 'Request is too large.' }); raw += chunk; }
        try { body = JSON.parse(raw || '{}'); } catch { return reply(res, 400, { error: 'Invalid JSON.' }); }
        if (!body || typeof body !== 'object' || Array.isArray(body)) return reply(res, 400, { error: 'Expected a JSON object.' });
      }
      const supplied = req.headers['x-autonomy-token'] || (pathname === '/api/leave' ? body.token : '');
      if (typeof supplied !== 'string' || Buffer.byteLength(supplied) !== Buffer.byteLength(token) || !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(token))) return reply(res, 401, { error: 'Window capability required.' });
      if (req.method === 'GET' && pathname === '/api/status') {
        const state = readJob(config, id);
        if (!state.runs?.length && !alive(state.process?.supervisorPid)) { state.runs = saved.runs; state.reportedCostUsd = saved.reportedCostUsd; state.costObserved = saved.costObserved; }
        return reply(res, 200, controlView(state, tailEvents(directory)));
      }
      if (req.method === 'GET' && pathname === '/api/candidate') {
        const state=readJob(config,id);
        if(alive(state.process?.supervisorPid) && !state.conversationOnly) return reply(res,409,{error:'Wait for implementation to stop before inspecting its candidate.'});
        if(!['completed','revision_requested','applied'].includes(state.status) || !fs.existsSync(path.join(state.integrationDirectory,'.git'))) return reply(res,409,{error:'No review candidate is available yet.'});
        const diff=git(state.integrationDirectory,['diff',state.baseCommit,'--no-ext-diff','--no-textconv','--','.',':(exclude)*.lock',':(exclude)package-lock.json']).stdout;
        return reply(res,200,{commit:state.finalCommit,branch:state.integrationBranch,files:changedFiles(state.integrationDirectory,state.baseCommit).map(redact),diff:redact(diff),truncated:diff.length>12000});
      }
      if (req.method === 'POST' && ['/api/heartbeat', '/api/leave'].includes(pathname)) {
        if (typeof body.client !== 'string' || !/^[a-z0-9-]{1,80}$/i.test(body.client)) return reply(res, 400, { error: 'Invalid window session.' });
        if (!clients.has(body.client) && clients.size >= 20) return reply(res, 429, { error: 'Too many window sessions.' });
        clients.set(body.client, Date.now() + (pathname === '/api/leave' ? closeGraceMs : leaseMs)); previouslyAttached = true;
        persistLease();
        return reply(res, 200, { attached: true });
      }
      if (req.method === 'POST' && pathname === '/api/control') {
        if (!['pause', 'stop', 'resume', 'message','apply'].includes(body.action)) return reply(res, 400, { error: 'Unsupported control.' });
        if (busy) return reply(res, 409, { error: 'Another control is in progress.' });
        busy = true;
        try {
          if(body.action==='apply') return reply(res,200,applyJob(config,id,{approved:body.approved===true,expectedCommit:body.expectedCommit}));
          if (body.action === 'resume') {
            const { startSupervisor } = await import('./jobs.mjs');
            return reply(res, 200, startSupervisor(config, id, { retryFailed: body.retryFailed === true, reverify: body.reverify === true, showWindow: false, windowRequired: true }));
          }
          const result = queueControl(config, id, body.action === 'stop' ? 'cancel' : body.action, body.message, { intent: body.intent, pauseFirst: body.pauseFirst, questionId: body.questionId, retryMessageId: body.retryMessageId });
          if (body.action === 'message' && !result.supervisorRunning && !body.pauseFirst) {
            const { startSupervisor } = await import('./jobs.mjs');
            try { startSupervisor(config, id, { showWindow: false, windowRequired: true, conversationOnly: true }); }
            catch (error) { result.note = `Message saved. Resume to interpret it. ${redact(error.message)}`; }
          }
          return reply(res, 200, result);
        } finally { busy = false; }
      }
      reply(res, 404, { error: 'Not found.' });
    } catch (error) { if (!res.headersSent) reply(res, 400, { error: redact(error.message) }); else res.end(); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  url = `http://127.0.0.1:${server.address().port}`;
  const timer = setInterval(() => {
    try {
      const attached = [...clients.values()].some(expiry => expiry > Date.now());
      if (previouslyAttached && !attached && config.window?.closePauses !== false) {
        previouslyAttached = false;
        const job = readJob(config, id);
        if (['running', 'queued'].includes(job.status)) queueControl(config, id, 'pause');
      }
    } catch {}
  }, 1000); timer.unref();
  return { server, token, url, isAttached: () => [...clients.values()].some(expiry => expiry > Date.now()), close: () => { clearInterval(timer); return new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }); } };
}