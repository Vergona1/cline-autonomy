import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { ROOT, loadConfig, writeJson, readJson, sleep, alive } from '../src/common.mjs';
import { killTree } from '../src/process.mjs';
import { git } from '../src/git.mjs';
import { createJob, getStatus } from '../src/supervisor.mjs';
import { createControlServer } from '../src/control-server.mjs';

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'autonomy-window-'));
  const workspace = path.join(root, 'Window sample'); fs.mkdirSync(workspace);
  git(workspace, ['init']); fs.writeFileSync(path.join(workspace, 'README.md'), 'Window fixture'); git(workspace, ['add', '-A']); git(workspace, ['-c', 'user.name=Test', '-c', 'user.email=test@localhost', 'commit', '-m', 'initial']);
  const settings = path.join(root, 'cline', 'data', 'settings');
  writeJson(path.join(settings, 'providers.json'), { lastUsedProvider: 'openrouter', providers: { openrouter: { settings: { model: 'test-model', apiKey: 'test-placeholder' } } } });
  const configFile = path.join(root, 'config.json');
  writeJson(configFile, { stateDirectory: path.join(root, 'state'), connection: { settingsDirectory: settings }, limits: { maxParallel: 2, maxTaskAttempts: 1, maxRuntimeMinutes: 2, agentTimeoutSeconds: 10, checkTimeoutSeconds: 10 }, window: { enabled: false, closePauses: true }, agentExecutable: { command: process.execPath, args: [path.join(ROOT, 'test', 'fake-agent.mjs')] } });
  const config = loadConfig(configFile);
  const manifest = { requirements: [{ id: 'R1', description: 'Complete geometry feature' }], tasks: [{ id: 'T1', title: 'Geometry worker', instructions: 'Implement geometry feature', dependsOn: [], requirementIds: ['R1'], checks: [] }], checks: [{ id: 'final', command: `node -e "if(!require('fs').readFileSync('T1.txt','utf8').includes('fully complete'))process.exit(1)"`, cwd: '.' }] };
  const job = createJob(config, { workspace, request: 'Build complete feature.', manifest });
  return { root, config, job, dispose() { fs.rmSync(root, { recursive: true, force: true }); } };
}
async function until(config, id, predicate) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) { const state = getStatus(config, id); if (predicate(state)) return state; await sleep(100); }
  throw new Error(`Job did not reach expected state: ${getStatus(config, id).status}`);
}

test('window disconnect pauses active execution; reconnect in grace prevents a false pause', async () => {
  const f = fixture(); const host = await createControlServer(f.config, f.job.id, { leaseMs: 1200, closeGraceMs: 100 });
  const headers = { 'x-autonomy-token': host.token, 'content-type': 'application/json' };
  try {
    const file = path.join(f.config.stateDirectory, 'jobs', f.job.id, 'state.json'); const job = readJson(file); job.status = 'running'; job.process.supervisorPid = process.pid; writeJson(file, job);
    await fetch(host.url + '/api/heartbeat', { method: 'POST', headers, body: JSON.stringify({ client: 'first' }) });
    await fetch(host.url + '/api/leave', { method: 'POST', headers, body: JSON.stringify({ client: 'first' }) });
    await fetch(host.url + '/api/heartbeat', { method: 'POST', headers, body: JSON.stringify({ client: 'first' }) });
    await sleep(1050); assert.equal(fs.existsSync(path.join(path.dirname(file), 'controls')), false);
    await fetch(host.url + '/api/leave', { method: 'POST', headers, body: JSON.stringify({ client: 'first' }) });
    await sleep(1100);
    const controls = fs.readdirSync(path.join(path.dirname(file), 'controls')).map(name => readJson(path.join(path.dirname(file), 'controls', name)));
    assert.equal(controls.filter(c => c.action === 'pause').length, 1);
  } finally { await host.close(); f.dispose(); }
});
test('separate jobs have distinct capability endpoints and retained services after terminal states', async () => {
  const first = fixture(); const second = fixture();
  const a = await createControlServer(first.config, first.job.id); const b = await createControlServer(second.config, second.job.id);
  try {
    assert.notEqual(a.url, b.url); assert.notEqual(a.token, b.token);
    assert.equal((await fetch(b.url + '/api/status', { headers: { 'x-autonomy-token': a.token } })).status, 401);
    const file = path.join(first.config.stateDirectory, 'jobs', first.job.id, 'state.json'); const state = readJson(file); state.status = 'completed'; writeJson(file, state);
    assert.equal((await fetch(a.url + '/api/status', { headers: { 'x-autonomy-token': a.token } })).status, 200);
    assert.equal((await fetch(b.url + '/api/status', { headers: { 'x-autonomy-token': b.token } })).status, 200);
  } finally { await a.close(); await b.close(); first.dispose(); second.dispose(); }
});

test('rendered window drives real pause/stop/resume, retains completed jobs, handles keyboard and mobile layout', { timeout: 60000 }, async t => {
  const { chromium } = await import('../mcp-stack/node_modules/playwright/index.mjs');
  const f = fixture(); const host = await createControlServer(f.config, f.job.id); let browser; let browserServer;
  const errors = [];
  try {
    browserServer = await chromium.launchServer({ channel: 'msedge', headless: true }); browser = await chromium.connect(browserServer.wsEndpoint()); const page = await browser.newPage({ viewport: { width: 1320, height: 950 } }); page.setDefaultTimeout(7000);
    t.diagnostic('Browser launched');
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.goto(`${host.url}/#${host.token}`); await page.getByRole('heading', { name: 'Window sample', exact: true }).waitFor();
    t.diagnostic('Window connected');
    assert.equal(await page.locator('#total').textContent(), 'Not reported'); assert.equal(await page.locator('#acceptance').textContent(), 'Not passed');
    await page.getByRole('textbox', { name: 'Message to supervisor' }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth), true);
    await page.getByRole('button', { name: 'Resume', exact: true }).click(); await page.getByRole('button', { name: 'Resume', exact: true }).last().click();
    await page.getByRole('button', { name: 'Pause', exact: true }).waitFor({ state: 'visible' }); await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await until(f.config, f.job.id, s => s.status === 'paused');
    t.diagnostic('Paused');
    await page.getByRole('button', { name: 'Stop', exact: true }).click(); await page.getByRole('button', { name: 'Stop job', exact: true }).click();
    await until(f.config, f.job.id, s => s.status === 'cancelled');
    t.diagnostic('Stopped');
    await page.getByRole('button', { name: 'Resume', exact: true }).click(); await page.getByRole('button', { name: 'Resume', exact: true }).last().click();
    await until(f.config, f.job.id, s => s.status === 'completed');
    t.diagnostic('Completed');
    await page.locator('#acceptance').getByText('Passed', { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Resume', exact: true }).isVisible(), false); assert.equal(await page.isClosed(), false);
    assert.equal(await page.getByRole('button', { name: 'Approve & apply', exact: true }).isEnabled(), true);
    assert.equal(await page.getByRole('textbox', { name: 'Message to supervisor' }).isEnabled(), true);
    await page.getByRole('button', { name: /^Inspect Geometry worker / }).click(); assert.equal(await page.locator('#detail-title').textContent(), 'Geometry worker');
    await page.getByRole('tab', { name: 'Cost ledger' }).click(); await page.getByRole('cell', { name: 'Job total', exact: true }).waitFor();
    await page.getByRole('tab', { name: 'Cost ledger' }).focus(); await page.keyboard.press('ArrowRight'); assert.equal(await page.getByRole('tab', { name: 'Verification' }).getAttribute('aria-selected'), 'true');
    await page.getByRole('button', { name: 'Close details' }).click();
    const output = path.join(ROOT, '.autonomy', 'validation'); fs.mkdirSync(output, { recursive: true });
    await page.screenshot({ path: path.join(output, 'control-desktop.png'), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight), true);
    const composer = await page.locator('#message-form').boundingBox(); assert.ok(composer.y + composer.height <= 844);
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('#chat .bubble')].every(b => b.querySelector('.bubble-meta').getBoundingClientRect().bottom <= b.querySelector('p').getBoundingClientRect().top && b.getBoundingClientRect().top >= document.querySelector('#chat').getBoundingClientRect().top - 1)), true, 'Chat messages must be whole and metadata must not overlap text');
    await page.screenshot({ path: path.join(output, 'control-mobile.png'), fullPage: true });
    const snapshot = await page.locator('body').ariaSnapshot(); assert.ok(snapshot.includes('Geometry worker')); assert.ok(snapshot.includes('Message to supervisor'));
    assert.deepEqual(errors, []);
  } finally {
    if (browser) {
      try { const page = browser.contexts()[0]?.pages()[0]; if (page) fs.writeFileSync(path.join(ROOT, '.autonomy', 'validation', 'last-window-state.json'), JSON.stringify({ snapshot: await page.locator('body').ariaSnapshot({ timeout: 2000 }), job: getStatus(f.config, f.job.id) }, null, 2)); } catch {}
    }
    try { const state = getStatus(f.config, f.job.id); if (['running', 'queued'].includes(state.status)) { const { queueControl } = await import('../src/supervisor.mjs'); queueControl(f.config, f.job.id, 'cancel'); await until(f.config, f.job.id, s => s.status === 'cancelled'); } } catch {}
    await host.close();
    if (browser) await Promise.race([browser.close(), sleep(3000)]);
    if (browserServer) {
      const ownedPid = browserServer.process().pid;
      await Promise.race([browserServer.close(), sleep(3000)]);
      if (alive(ownedPid)) killTree(ownedPid);
    }
    f.dispose(); t.diagnostic('Cleanup complete');
  }
});

test('review chat, diff, revision rerun and exact approval application work in the window', {timeout:60000}, async () => {
  const {chromium}=await import('../mcp-stack/node_modules/playwright/index.mjs'); const f=fixture(); const host=await createControlServer(f.config,f.job.id);let server,browser;
  try {
    const {Supervisor}=await import('../src/supervisor.mjs');await new Supervisor(f.config,f.job.id).run();
    server=await chromium.launchServer({channel:'msedge',headless:true});browser=await chromium.connect(server.wsEndpoint());const page=await browser.newPage({viewport:{width:390,height:844}});await page.goto(`${host.url}/#${host.token}`);
    const input=page.getByRole('textbox',{name:'Message to supervisor'});await input.fill('FAKE_STATUS_QUESTION');await input.press('Enter');await page.locator('#chat').getByText(/verified candidate passed/).waitFor();
    await until(f.config,f.job.id,s=>!s.process.supervisorPid&&s.messages.length===1);
    await page.getByRole('button',{name:'Review changes',exact:true}).click();await page.locator('#candidate-diff').getByText(/T1.txt/).waitFor();await page.getByRole('button',{name:'Close changes'}).click();
    await page.getByRole('combobox',{name:'Message type'}).selectOption('adjust');await input.fill('FAKE_REVISION');await input.press('Enter');
    await until(f.config,f.job.id,s=>s.status==='revision_requested'&&!s.process.supervisorPid);await page.getByRole('button',{name:'Resume revisions',exact:true}).click();await page.getByRole('button',{name:'Resume',exact:true}).click();
    const revised=await until(f.config,f.job.id,s=>s.status==='completed'&&!s.process.supervisorPid);
    await page.getByRole('button',{name:'Approve & apply',exact:true}).click();await page.locator('#confirm-text').getByText(new RegExp(revised.finalCommit)).waitFor();
    await page.getByRole('button',{name:'Apply approved changes',exact:true}).click();await until(f.config,f.job.id,s=>s.status==='applied');
    assert.equal(git(f.job.workspace,['rev-parse','HEAD']).stdout,revised.finalCommit);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&document.documentElement.scrollHeight<=innerHeight),true);
  } finally {try{const s=getStatus(f.config,f.job.id);if(s.process.supervisorPid){const {queueControl}=await import('../src/supervisor.mjs');queueControl(f.config,f.job.id,'cancel');await until(f.config,f.job.id,s=>!s.process.supervisorPid);}}catch{} await host.close();if(browser)await Promise.race([browser.close(),sleep(3000)]);if(server){const pid=server.process().pid;await Promise.race([server.close(),sleep(3000)]);if(alive(pid))killTree(pid);}f.dispose();}
});

test('chat-only supervisor answers paused-job questions without restarting workers, then safely resumes', async () => {
  const { chromium } = await import('../mcp-stack/node_modules/playwright/index.mjs');
  const f = fixture(); const stateFile = path.join(f.config.stateDirectory, 'jobs', f.job.id, 'state.json');
  const initial = readJson(stateFile); initial.status = 'paused'; writeJson(stateFile, initial);
  const host = await createControlServer(f.config, f.job.id);
  let browserServer, browser;
  try {
    browserServer = await chromium.launchServer({ channel: 'msedge', headless: true }); browser = await chromium.connect(browserServer.wsEndpoint());
    const page = await browser.newPage({ viewport: { width: 1320, height: 900 } }); const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.goto(`${host.url}/#${host.token}`);
    const input = page.getByRole('textbox', { name: 'Message to supervisor' });
    await input.fill('FAKE_CHAT_QUESTION'); await input.press('Enter');
    await page.locator('#question-text').getByText('Which color should I use?', { exact: true }).waitFor();
    const waiting = await until(f.config, f.job.id, s => s.question && !s.process.supervisorPid);
    assert.equal(waiting.status, 'paused'); assert.ok(waiting.tasks.every(t => t.turns === 0));
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.locator('#question').isVisible());
    assert.equal(await page.getByRole('button', { name: 'Resume', exact: true }).isDisabled(), true);
    const box = await page.locator('#message-form').boundingBox(); assert.ok(box.y + box.height <= 844);
    await page.getByRole('button', { name: 'Cyan', exact: true }).click();
    await page.locator('#chat').getByText('Got it. I’ll use cyan.', { exact: true }).waitFor();
    const answered = await until(f.config, f.job.id, s => !s.question && s.messages.length === 2 && !s.process.supervisorPid);
    assert.equal(answered.status, 'paused'); assert.ok(answered.tasks.every(t => t.turns === 0));
    assert.equal(answered.directives[0].instruction, 'Use cyan'); assert.equal(answered.reportedCostUsd, .02);
    await page.getByRole('button', { name: 'History', exact: true }).click();
    await page.locator('#history').getByText('Which color should I use?', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Close history' }).click();
    await page.getByRole('button', { name: 'Resume', exact: true }).click(); await page.getByRole('button', { name: 'Resume', exact: true }).last().click();
    const done = await until(f.config, f.job.id, s => s.status === 'completed' && !s.process.supervisorPid);
    assert.equal(done.messages[1].status, 'delivered'); assert.ok(Math.abs(done.reportedCostUsd - done.runs.reduce((n, r) => n + r.usage.reportedCostUsd, 0)) < 1e-9);
    assert.deepEqual(errors, []);
  } finally {
    try { const state = getStatus(f.config, f.job.id); if (state.process.supervisorPid) { const { queueControl } = await import('../src/supervisor.mjs'); queueControl(f.config, f.job.id, 'cancel'); await until(f.config, f.job.id, s => !s.process.supervisorPid); } } catch {}
    await host.close(); if (browser) await Promise.race([browser.close(), sleep(3000)]);
    if (browserServer) { const pid = browserServer.process().pid; await Promise.race([browserServer.close(), sleep(3000)]); if (alive(pid)) killTree(pid); }
    f.dispose();
  }
});

test('chat stays chronological across viewport changes and worker paging, with reduced motion and intact drafts', async () => {
  const { chromium } = await import('../mcp-stack/node_modules/playwright/index.mjs');
  const f = fixture(); const file = path.join(f.config.stateDirectory, 'jobs', f.job.id, 'state.json');
  const state = readJson(file); state.status = 'paused';
  state.chat = Array.from({ length: 16 }, (_, n) => ({ id: `m${n}`, role: n % 3 ? 'supervisor' : 'user', text: `Message ${n} ${'short update '.repeat(7)}`, status: 'delivered', at: new Date().toISOString() }));
  state.tasks = Array.from({ length: 9 }, (_, n) => ({ ...state.tasks[0], id: `T${n + 1}`, title: `Worker ${n + 1}`, status: 'pending' })); writeJson(file, state);
  const host = await createControlServer(f.config, f.job.id); let server, browser;
  try {
    server = await chromium.launchServer({ channel: 'msedge', headless: true }); browser = await chromium.connect(server.wsEndpoint());
    const page = await browser.newPage({ viewport: { width: 1320, height: 900 } }); await page.goto(`${host.url}/#${host.token}`);
    const input = page.getByRole('textbox', { name: 'Message to supervisor' }); await input.fill('An unsent draft');
    for (const [width, height] of [[390,844],[320,568],[768,600],[1320,900]]) {
      await page.setViewportSize({ width, height }); await page.waitForTimeout(100);
      const ids = await page.locator('#chat .bubble').evaluateAll(nodes => nodes.map(n => Number(n.dataset.id.slice(1))));
      assert.deepEqual(ids, [...ids].sort((a,b) => a-b)); assert.ok(ids.length > 0);
      const visible = await page.locator('#message-form').boundingBox(); assert.ok(visible.y + visible.height <= height);
      const footer = await page.locator('.footer').boundingBox(); assert.ok(footer.x + footer.width <= width);
    }
    assert.equal(await input.inputValue(), 'An unsent draft');
    await page.getByRole('button', { name: 'Next workers' }).click(); await page.getByRole('button', { name: /^Inspect Worker 3 / }).waitFor();
    await page.getByRole('button', { name: 'History', exact: true }).click(); await page.getByRole('button', { name: 'Older', exact: true }).click();
    await page.locator('#history').getByText(/^Message 0 /).waitFor(); await page.getByRole('button', { name: 'Close history' }).click();
    await page.emulateMedia({ reducedMotion: 'reduce' }); assert.equal(await page.locator('.supervisor-orb').evaluate(n => getComputedStyle(n,'::before').animationName), 'none');
    assert.equal(await page.locator('#cost-open').getAttribute('aria-label'), null, 'The cost button uses its visible label');
    assert.equal(await page.locator('#supervisor').getAttribute('aria-label'), null, 'Node labels derive from their visible content rather than replacing it');
  } finally { await host.close(); if (browser) await Promise.race([browser.close(), sleep(3000)]); if (server) { const pid=server.process().pid; await Promise.race([server.close(),sleep(3000)]); if(alive(pid))killTree(pid); } f.dispose(); }
});