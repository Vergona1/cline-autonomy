import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { definitions, STACK_ROOT } from '../mcp-stack/install.mjs';

test('development stack has explicit transports, scoped disabled integrations and approval-gated tools', () => {
  const servers = definitions();
  assert.deepEqual(Object.keys(servers).sort(), ['chrome-devtools', 'context7', 'exa', 'figma', 'github', 'playwright', 'sentry', 'serena', 'shadcn', 'supabase', 'vercel']);
  for (const [name, entry] of Object.entries(servers)) {
    assert.deepEqual(entry.autoApprove, [], `${name} should not grant blanket approval`);
    if (entry.url) { assert.equal(entry.type, 'streamableHttp'); assert.equal(new URL(entry.url).protocol, 'https:'); }
    else { assert.ok(fs.existsSync(entry.command)); assert.ok(fs.existsSync(entry.args[0])); }
  }
  for (const name of ['shadcn', 'supabase', 'sentry', 'figma', 'vercel']) assert.equal(servers[name].disabled, true);
  assert.equal(new URL(servers.supabase.url).searchParams.get('read_only'), 'true');
});
test('optional service enable commands refuse missing scope/risk consent without changing settings', () => {
  const commands = [['enable', 'supabase'], ['enable', 'sentry'], ['enable', 'figma'], ['enable', 'vercel'], ['enable', 'shadcn']];
  for (const args of commands) {
    const result = spawnSync(process.execPath, [path.join(STACK_ROOT, 'manage.mjs'), ...args], { encoding: 'utf8', windowsHide: true });
    assert.notEqual(result.status, 0, `${args.join(' ')} must not bypass setup requirements`);
    assert.match(result.stderr, /requires|compatibility|security advisory/);
  }
});
test('installed skill directory names match frontmatter and preserve supporting source metadata', () => {
  const names = ['frontend-design', 'vercel-react-best-practices', 'vercel-composition-patterns', 'web-design-guidelines', 'systematic-debugging', 'verification-before-completion', 'test-driven-development'];
  for (const name of names) {
    const directory = path.join(os.homedir(), '.cline', 'skills', name);
    const text = fs.readFileSync(path.join(directory, 'SKILL.md'), 'utf8');
    assert.equal(text.match(/^name:\s*([a-z0-9-]+)\s*$/m)?.[1], name);
    assert.ok(text.includes('Cline compatibility and scope'));
    const source = JSON.parse(fs.readFileSync(path.join(directory, 'CLINE-SOURCE.json'), 'utf8'));
    assert.match(source.revision, /^[a-f0-9]{40}$/);
  }
  const debugging = fs.readFileSync(path.join(os.homedir(), '.cline', 'skills', 'systematic-debugging', 'SKILL.md'), 'utf8');
  assert.ok(!debugging.includes('${IDENTITY:-UNSET}')); assert.ok(debugging.includes('value redacted'));
  const tdd = fs.readFileSync(path.join(os.homedir(), '.cline', 'skills', 'test-driven-development', 'SKILL.md'), 'utf8');
  assert.ok(!tdd.includes('Write code before the test? Delete it.')); assert.ok(tdd.includes('Never delete user work'));
});