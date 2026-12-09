import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ROOT, jobDir, readJson, writeJson, alive, acquireLock, assert, loadConfig } from './common.mjs';

export function browserExecutable() {
  const candidates = process.platform === 'win32' ? [path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'), path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe')] : [];
  const browser = candidates.find(file => fs.existsSync(file));
  assert(browser, 'Microsoft Edge is required for job windows on Windows. Use explicit --no-window only for intentional headless execution.');
  return browser;
}

export function openJobWindow(config, id) {
  const directory = jobDir(config, id); const file = path.join(directory, 'window.json');
  let descriptor; try { descriptor = readJson(file); } catch {}
  if (descriptor && alive(descriptor.pid)) {
    // The same isolated Edge profile reuses its job app instead of a personal profile.
    let lease; try { lease = readJson(path.join(directory, 'window-lease.json')); } catch {}
    if (!lease || lease.expiresAt <= Date.now()) launchBrowser(descriptor, directory);
    return { opened: true, reused: true };
  }
  browserExecutable();
  const output = fs.openSync(path.join(directory, 'window.log'), 'a', 0o600);
  const child = spawn(process.execPath, [path.join(ROOT, 'src', 'window.mjs'), '--config', config.configFile, '--job', id], { cwd: ROOT, detached: true, windowsHide: true, stdio: ['ignore', output, output] });
  fs.closeSync(output); child.on('error', () => {}); child.unref();
  for (let attempt = 0; attempt < 100; attempt++) {
    try { descriptor = readJson(file); if (descriptor.pid === child.pid && alive(child.pid)) return { opened: true, reused: false }; } catch {}
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  }
  throw new Error('Job window did not start. Execution was not launched; inspect window.log and reopen the job.');
}

function launchBrowser(descriptor, directory) {
  const child = spawn(browserExecutable(), [`--user-data-dir=${path.join(directory, 'window-profile')}`, '--no-first-run', '--no-default-browser-check', `--app=${descriptor.url}/#${descriptor.token}`, '--window-size=1320,900'], { detached: true, windowsHide: false, stdio: 'ignore' });
  child.on('error', error => console.error(error.message)); child.unref();
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.join(ROOT, 'src', 'window.mjs')) {
  const config = loadConfig(process.argv[process.argv.indexOf('--config') + 1]); const id = process.argv[process.argv.indexOf('--job') + 1];
  const directory = jobDir(config, id);
  const release = acquireLock(path.join(directory, 'window.lock'));
  const { createControlServer } = await import('./control-server.mjs');
  const host = await createControlServer(config, id);
  const descriptor = { pid: process.pid, url: host.url, token: host.token };
  launchBrowser(descriptor, directory); writeJson(path.join(directory, 'window.json'), descriptor);
  // Retain completed windows, but do not leave an unused local service forever after the last window closes.
  let attachedOnce = false;
  const retention = setInterval(async () => {
    if (host.isAttached()) { attachedOnce = true; return; }
    if (attachedOnce) {
      const { readJob } = await import('./common.mjs');
      const job = readJob(config, id);
      if (!alive(job.process?.supervisorPid)) { clearInterval(retention); await host.close(); release(); process.exit(0); }
    }
  }, 10000); retention.unref();
  const stop = async () => { await host.close(); release(); process.exit(0); };
  process.once('SIGINT', stop); process.once('SIGTERM', stop);
}