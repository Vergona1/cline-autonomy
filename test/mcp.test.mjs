import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ROOT, writeJson } from '../src/common.mjs';

test('real stdio MCP handshake, tool discovery, safe reads and validation failures', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cline-autonomy-mcp-'));
  const configFile = path.join(root, 'config.json');
  writeJson(configFile, {
    stateDirectory: path.join(root, 'state'), connection: { settingsDirectory: path.join(root, 'settings') },
    limits: {}, autoApprove: true, requireIndependentReview: true, allowedWorkspaceRoots: [], agentExecutable: null,
  });
  const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(ROOT, 'src', 'mcp.mjs')], env: { ...process.env, CLINE_AUTONOMY_CONFIG: configFile } });
  const client = new Client({ name: 'autonomy-test', version: '1.0.0' });
  try {
    await client.connect(transport);
    const tools = await client.listTools(); assert.equal(tools.tools.length, 9); assert.ok(tools.tools.some(tool => tool.name === 'autonomy_cancel'));
    const list = await client.callTool({ name: 'autonomy_list', arguments: {} });
    assert.equal(list.isError, undefined); assert.deepEqual(JSON.parse(list.content[0].text), []);
    const invalid = await client.callTool({ name: 'autonomy_status', arguments: { jobId: '../../escape' } });
    assert.equal(invalid.isError, true);
    const start = await client.callTool({ name: 'autonomy_start', arguments: { workspace: 'relative', request: 'Build' } });
    assert.equal(start.isError, true); assert.match(start.content[0].text, /absolute/);
  } finally { await client.close(); fs.rmSync(root, { recursive: true, force: true }); }
});