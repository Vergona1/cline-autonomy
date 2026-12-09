import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assert, readJson, writeJson } from '../src/common.mjs';
import { definitions, settingsPaths, STACK_ROOT } from './install.mjs';

const args = process.argv.slice(2); const command = args.shift() || 'list'; const name = args[0]?.startsWith('--') ? undefined : args.shift();
const options = {};
for (let i = 0; i < args.length; i++) {
  assert(args[i].startsWith('--'), `Unexpected argument ${args[i]}.`);
  const key = args[i].slice(2); options[key] = args[i + 1] && !args[i + 1].startsWith('--') ? args[++i] : true;
}
const configured = settingsPaths.filter(file => fs.existsSync(file)).map(file => ({ file, settings: readJson(file) }));
const help = `Stack controls (no account consent is automated)
node "${fileURLToPath(import.meta.url)}" list
node "${fileURLToPath(import.meta.url)}" disable SERVER
node "${fileURLToPath(import.meta.url)}" enable SERVER
node "${fileURLToPath(import.meta.url)}" enable supabase --project-ref PROJECT_REF
node "${fileURLToPath(import.meta.url)}" enable sentry --organization ORG --project PROJECT
node "${fileURLToPath(import.meta.url)}" enable figma --confirm-client-support
node "${fileURLToPath(import.meta.url)}" enable vercel --confirm-client-support
node "${fileURLToPath(import.meta.url)}" enable shadcn --accept-upstream-risk
node "${fileURLToPath(import.meta.url)}" sync-vscode
node "${fileURLToPath(import.meta.url)}" remove

Supabase/Sentry/Figma/Vercel still require the user's OAuth login in Cline.
shadcn has an unresolved upstream braces advisory and requires a compatible project.
GitHub remains read-only. Context7 uses anonymous limits unless a key is configured.
sync-vscode copies the stack entries from VS Code to shared worker settings, preserving unrelated servers.
remove removes this stack's entries/owned skills/rule only, leaving cline-autonomy and installed binaries untouched.
`;
if (command === 'help' || options.help) console.log(help);
else if (command === 'list') {
  console.log(JSON.stringify(configured.map(({ file, settings }) => ({ file, servers: Object.entries(settings.mcpServers || {}).map(([name, entry]) => ({ name, enabled: !entry.disabled, transport: entry.type || 'stdio' })) })), null, 2));
} else if (command === 'remove') {
  const known = definitions(); const removed = [];
  for (const { file, settings } of configured) {
    fs.copyFileSync(file, `${file}.backup-stack-${Date.now()}`);
    for (const [name, entry] of Object.entries(known)) {
      const current = settings.mcpServers[name];
      if (current?.args?.includes(path.join(STACK_ROOT, 'launch.mjs')) || current?.type === 'streamableHttp' && new URL(current.url).hostname === new URL(entry.url || 'https://invalid.local').hostname) {
        delete settings.mcpServers[name]; removed.push(`${file}: ${name}`);
      }
    }
    writeJson(file, settings);
  }
  const installation = readJson(path.join(STACK_ROOT, 'installation.json'));
  for (const skill of installation.skills) {
    const source = path.join(skill.destination, 'CLINE-SOURCE.json');
    if (fs.existsSync(source) && readJson(source).revision === skill.revision) { fs.rmSync(skill.destination, { recursive: true }); removed.push(skill.destination); }
  }
  if (fs.existsSync(installation.ruleFile) && fs.readFileSync(installation.ruleFile, 'utf8').includes('cline-mcp-stack-managed-v1')) { fs.unlinkSync(installation.ruleFile); removed.push(installation.ruleFile); }
  console.log(JSON.stringify({ removed, note: 'Reload MCP servers. Autonomy settings, jobs and binaries are unchanged.' }, null, 2));
} else if (command === 'sync-vscode') {
  assert(configured.length === 2, 'Both VS Code and shared settings must exist.');
  const source = configured[1].settings; const target = configured[0];
  fs.copyFileSync(target.file, `${target.file}.backup-stack-${Date.now()}`);
  for (const name of Object.keys(definitions())) if (source.mcpServers[name]) target.settings.mcpServers[name] = source.mcpServers[name];
  writeJson(target.file, target.settings);
  console.log(JSON.stringify({ synced: true, source: configured[1].file, target: target.file, note: 'Only stack entries were synchronized. OAuth session tokens maintained internally by Cline are not copied.' }));
} else {
  assert(['enable', 'disable'].includes(command), help);
  assert(Object.hasOwn(definitions(), name), 'Choose a registered stack server.');
  let url;
  if (command === 'enable') {
    if (name === 'supabase') {
      assert(typeof options['project-ref'] === 'string' && /^[a-z0-9_-]+$/i.test(options['project-ref']), 'Supabase requires a specific development --project-ref.');
      url = `https://mcp.supabase.com/mcp?project_ref=${encodeURIComponent(options['project-ref'])}&read_only=true&features=docs,database,debugging`;
    }
    if (name === 'sentry') {
      for (const key of ['organization', 'project']) assert(typeof options[key] === 'string' && /^[a-z0-9_-]+$/i.test(options[key]), `Sentry requires --${key}.`);
      url = `https://mcp.sentry.dev/mcp/${options.organization}/${options.project}`;
    }
    if (['figma', 'vercel'].includes(name)) assert(options['confirm-client-support'] === true, 'Check client compatibility in the official approved-client policy, then use --confirm-client-support. Cline may not be eligible.');
    if (name === 'shadcn') assert(options['accept-upstream-risk'] === true, 'shadcn has an unresolved upstream security advisory. Review STACK.md, then explicitly use --accept-upstream-risk if appropriate.');
  }
  const changes = configured.map(({ file, settings }) => {
    assert(settings.mcpServers[name], `Server ${name} is missing in ${file}. Install stack first.`);
    return { file, settings };
  });
  for (const { file, settings } of changes) {
    fs.copyFileSync(file, `${file}.backup-stack-${Date.now()}`);
    settings.mcpServers[name].disabled = command === 'disable';
    if (url) settings.mcpServers[name].url = url;
    writeJson(file, settings);
  }
  console.log(JSON.stringify({ server: name, enabled: command === 'enable', files: changes.map(change => change.file), authenticationCompleted: false, note: 'Reload MCP servers. Complete any OAuth yourself; no account permissions have been granted by this command.' }, null, 2));
}