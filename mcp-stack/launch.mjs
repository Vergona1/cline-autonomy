import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const root = path.dirname(fileURLToPath(import.meta.url));
const kind = process.argv[2];
const chrome = path.join(root, 'browsers', 'chrome-win64', 'chrome.exe');
const extra = process.argv.slice(3);
let command = process.execPath; let args;
const env = { ...process.env, NO_COLOR: '1' };
switch (kind) {
  case 'playwright':
    args = [path.join(root, 'node_modules', '@playwright', 'mcp', 'cli.js'), '--isolated', '--headless', '--executable-path', chrome, '--no-webmcp', ...extra];
    break;
  case 'chrome-devtools':
    args = [path.join(root, 'node_modules', 'chrome-devtools-mcp', 'build', 'src', 'bin', 'chrome-devtools-mcp.js'), '--isolated', '--headless', '--executablePath', chrome,
      '--no-usage-statistics', '--no-performance-crux', '--categoryInput=false', '--categoryEmulation=false', '--redactNetworkHeaders', ...extra];
    env.CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS = '1'; env.CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS = '1'; env.CHROME_DEVTOOLS_MCP_NO_CONFIG_DISCOVERY = '1';
    break;
  case 'serena':
    command = path.join(root, 'uv-data', 'bin', 'serena.exe');
    args = ['start-mcp-server', '--context', 'ide', '--enable-web-dashboard', 'false', '--open-web-dashboard', 'false', '--enable-gui-log-window', 'false', '--log-level', 'WARNING', ...extra];
    {
      const pythonTools = path.join(root, 'python-tools');
      const uvRelative = fs.readdirSync(pythonTools, { recursive: true }).find(file => path.basename(file).toLowerCase() === 'uv.exe');
      if (!uvRelative) throw new Error('The local uv executable required by Serena language servers is missing.');
      const uvBin = path.dirname(path.join(pythonTools, uvRelative));
      const oldPath = Object.entries(env).find(([key]) => key.toLowerCase() === 'path')?.[1] || '';
      for (const key of Object.keys(env)) if (key.toLowerCase() === 'path') delete env[key];
      env.PATH = [uvBin, path.join(root, 'uv-data', 'bin'), oldPath].join(path.delimiter);
      env.UV_TOOL_DIR = path.join(root, 'uv-data', 'tools');
      env.UV_TOOL_BIN_DIR = path.join(root, 'uv-data', 'bin');
      env.UV_PYTHON_INSTALL_DIR = path.join(root, 'uv-data', 'python');
      env.UV_CACHE_DIR = path.join(root, 'uv-data', 'cache');
    }
    break;
  case 'github': {
    command = path.join(root, 'vendor', 'github-mcp-server', 'github-mcp-server.exe');
    args = ['stdio', '--read-only', '--oauth-scopes', 'repo,read:org', '--toolsets', 'repos,issues,pull_requests,actions', ...extra];
    // Read environment credentials only when provided by the user's account;
    // never write or echo them. The official binary otherwise performs OAuth.
    const token = process.env.GITHUB_PERSONAL_ACCESS_TOKEN || process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
    if (token) env.GITHUB_PERSONAL_ACCESS_TOKEN = token;
    break;
  }
  case 'shadcn':
    args = [path.join(root, 'node_modules', 'shadcn', 'dist', 'index.js'), 'mcp', ...extra];
    break;
  default: throw new Error(`Unknown MCP server ${kind}.`);
}
if (!fs.existsSync(command) || !fs.existsSync(args[0]) && command === process.execPath) throw new Error(`Installed executable for ${kind} is missing.`);
if (['playwright', 'chrome-devtools'].includes(kind) && !fs.existsSync(chrome)) throw new Error('Installed Chrome for Testing is missing.');
const child = spawn(command, args, { cwd: process.env.CLINE_AUTONOMY_WORKSPACE || process.cwd(), env, windowsHide: true, stdio: 'inherit', shell: false });
child.once('error', error => { process.stderr.write(`${kind} startup failed: ${error.message}\n`); process.exitCode = 1; });
child.once('exit', (code, signal) => { process.exitCode = code ?? (signal ? 1 : 0); });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { try { child.kill(signal); } catch {} });