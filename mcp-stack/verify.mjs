import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { STACK_ROOT, definitions, settingsPaths } from './install.mjs';
import { now, readJson, writeJson } from '../src/common.mjs';

const testServer = http.createServer((request, response) => {
  response.writeHead(200, { 'Content-Type': 'text/html' });
  response.end('<!doctype html><html><head><title>Cline MCP verification</title></head><body><h1>MCP browser verification</h1><label>Name <input id="name"></label><button onclick="document.getElementById(\'result\').textContent=\'Hello \'+document.getElementById(\'name\').value">Greet</button><p id="result"></p></body></html>');
});
await new Promise(resolve => testServer.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${testServer.address().port}`;
const report = [];
const artifacts = path.join(STACK_ROOT, 'artifacts'); fs.mkdirSync(artifacts, { recursive: true });
async function verify(name, definition) {
  const result = { name, startedAt: now(), configuredDisabled: definition.disabled, handshake: false, tools: [], checks: [] };
  const client = new Client({ name: 'cline-stack-verification', version: '1.0.0' }, { capabilities: { roots: { listChanged: false } } });
  const { ListRootsRequestSchema } = await import('@modelcontextprotocol/sdk/types.js');
  client.setRequestHandler(ListRootsRequestSchema, async () => ({ roots: [{ uri: new URL(`file:///${STACK_ROOT.replaceAll('\\', '/')}/`).href, name: 'MCP installation test artifacts' }] }));
  const transport = definition.url ? new StreamableHTTPClientTransport(new URL(definition.url), { requestInit: { headers: definition.headers || {} } }) : new StdioClientTransport({ command: definition.command, args: definition.args, env: { ...process.env, ...definition.env }, cwd: STACK_ROOT, stderr: 'pipe' });
  let stderr = ''; transport.stderr?.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-12000); });
  const deadline = setTimeout(() => transport.close().catch(() => {}), 120000); deadline.unref();
  try {
    await client.connect(transport);
    const list = await client.listTools(); result.handshake = true; result.tools = list.tools.map(tool => tool.name);
    const call = async (tool, args) => {
      const response = await client.callTool({ name: tool, arguments: args }, undefined, { timeout: 60000 });
      if (response.isError) throw new Error(`${tool}: ${response.content?.filter(item => item.type === 'text').map(item => item.text).join('\n').slice(0, 2000)}`);
      return response;
    };
    if (name === 'playwright') {
      await call('browser_navigate', { url });
      await call('browser_evaluate', { function: "() => { document.querySelector('#name').value='Cline'; document.querySelector('button').click(); return document.querySelector('#result').textContent; }" });
      const snap = await call('browser_snapshot', {});
      if (!JSON.stringify(snap).includes('Hello Cline')) throw new Error('Browser interaction result not found.');
      result.checks.push('Local page navigation, DOM interaction and accessibility snapshot passed.');
      const shot = list.tools.find(tool => tool.name === 'browser_take_screenshot');
      const args = { filename: path.join(artifacts, 'playwright.png'), type: 'png', fullPage: true };
      if (shot.inputSchema.properties?.scale) args.scale = 'css';
      await call('browser_take_screenshot', args); result.checks.push('Screenshot captured.');
      await call('browser_close', {});
    } else if (name === 'chrome-devtools') {
      await call('new_page', { url });
      const pages = await call('list_pages', {});
      const pageText = pages.content.filter(item => item.type === 'text').map(item => item.text).join('\n');
      const pageLine = pageText.split('\n').find(line => line.includes(url));
      const pageId = Number(pageLine?.match(/(?:^|\s)(\d+):/)?.[1]);
      if (!Number.isFinite(pageId)) throw new Error(`Could not resolve Chrome page ID: ${pageText.slice(0, 2000)}`);
      const response = await call('evaluate_script', { pageId, function: '() => document.title' });
      if (!JSON.stringify(response).includes('Cline MCP verification')) throw new Error('Chrome page title was not returned.');
      await call('list_console_messages', { pageId }); await call('list_network_requests', { pageId });
      result.checks.push('Local Chrome page, JavaScript evaluation, console and network inspection passed.');
      await call('take_screenshot', { pageId, filePath: path.join(artifacts, 'chrome-devtools.png'), format: 'png', fullPage: true });
      result.checks.push('Screenshot captured.');
    } else if (name === 'context7') {
      const response = await call('resolve-library-id', { libraryName: 'react', query: 'React official documentation for useState' });
      result.checks.push(`Documentation lookup responded (${JSON.stringify(response).length} characters).`);
    } else if (name === 'serena') {
      if (!result.tools.includes('activate_project')) throw new Error('Global Serena needs activate_project but did not expose it.');
      const project = path.join(artifacts, 'serena-fixture'); fs.mkdirSync(project, { recursive: true });
      fs.writeFileSync(path.join(project, 'example.py'), 'def greet(name: str) -> str:\n    return f"Hello {name}"\n');
      fs.writeFileSync(path.join(project, 'README.md'), 'Serena installation verification fixture.\n');
      const init = spawnSync('git', ['init', '--quiet'], { cwd: project, windowsHide: true });
      if (init.status !== 0) throw new Error('Could not create Serena test project.');
      await call('activate_project', { project });
      await call('get_current_config', {});
      const symbol = await call('find_symbol', { name_path_pattern: 'greet', relative_path: 'example.py', include_body: true });
      if (!JSON.stringify(symbol).includes('greet')) throw new Error('Serena symbol lookup failed.');
      result.checks.push('Activated an isolated Python fixture and resolved a function through its language server. Other languages require their own toolchains.');
    } else if (name === 'github') {
      result.checks.push('Official read-only native server starts and lists tools. No account login or private-repository access was attempted.');
    } else if (name === 'shadcn') {
      result.checks.push('Installed MCP command starts and lists tools; remains disabled pending compatible project and security review.');
    } else if (name === 'exa') result.checks.push('Anonymous hosted search/fetch tools discovered; no paid or deep-research request made.');
    result.passed = true;
  } catch (error) { result.passed = false; result.error = error.message; result.stderr = stderr; }
  finally { clearTimeout(deadline); await client.close().catch(() => {}); result.endedAt = now(); }
  console.log(JSON.stringify({ name, passed: result.passed, tools: result.tools.length, checks: result.checks, error: result.error }));
  return result;
}
try {
  const servers = process.argv.includes('--installed') ? readJson(settingsPaths[0]).mcpServers : definitions();
  report.push(...await Promise.all(['context7', 'exa', 'playwright', 'chrome-devtools', 'serena', 'github', 'shadcn'].map(name => verify(name, servers[name]))));
} finally { await new Promise(resolve => testServer.close(resolve)); }
writeJson(path.join(STACK_ROOT, 'verification.json'), { verifiedAt: now(), report });
if (report.some(item => !item.passed)) process.exitCode = 1;