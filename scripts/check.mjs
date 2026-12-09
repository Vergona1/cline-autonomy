import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const roots = ['src', 'test', 'scripts', 'mcp-stack'];
let count = 0;
for (const root of roots) {
  if (!fs.existsSync(root)) continue;
  for (const entry of fs.readdirSync(root, { recursive: true })) {
    if (!entry.endsWith('.mjs')) continue;
    if (root === 'mcp-stack' && /(?:^|[\\/])(node_modules|vendor|python-tools|uv-data|browsers|artifacts|reports)[\\/]/.test(entry)) continue;
    const file = path.join(root, entry);
    const result = spawnSync(process.execPath, ['--check', file], { stdio: 'inherit' });
    if (result.status !== 0) process.exit(1);
    count++;
  }
}
console.log(`Syntax checked ${count} JavaScript modules.`);