const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const source = fs.readFileSync(path.join(root, 'src/components/os/modules/registerModules.ts'), 'utf8');
const entries = [...source.matchAll(/id: '([^']+)',[\s\S]*?title: '([^']+)',[\s\S]*?permissions: '([^']+)',([\s\S]*?)render:/g)].map(([, id, title, permission, rest]) => ({ id, title, permission, hidden: /launcherHidden: true/.test(rest) }));
if (!entries.some(e => e.id === 'assistant')) throw new Error('Module registry format changed; update desktop catalog generation.');
// Windows that moved into another one. Older links, saved places and notifications still name them; the page opens the new place.
const retired = fs.readFileSync(path.join(root, 'src/lib/os/workspaceRoutes.ts'), 'utf8').match(/RETIRED_WINDOWS = \[([^\]]+)\]/)?.[1].match(/[a-z-]+/g);
if (!retired?.includes('meeting')) throw new Error('Retired window list changed; update desktop catalog generation.');
for (const id of retired) entries.push({ id, title: 'Nucleas', permission: id.startsWith('ai-') ? 'admin' : 'member', hidden: true });
fs.writeFileSync(path.join(root, 'desktop/renderer/catalog.json'), JSON.stringify(entries, null, 2));
const creativeTools = JSON.parse(fs.readFileSync(path.join(root, 'src/lib/creative/tools.json'), 'utf8'));
if (creativeTools.some(tool => !entries.some(entry => entry.id === tool.moduleId))) throw new Error('A creative tool references an unregistered module.');
fs.writeFileSync(path.join(root, 'desktop/renderer/creative-tools.json'), JSON.stringify(creativeTools, null, 2));
// The six team spaces, as the web rail has them, for the floating bar's menu.
const nav = fs.readFileSync(path.join(root, 'src/lib/os/shellNav.ts'), 'utf8');
const spaces = [...nav.matchAll(/\{ id: '([a-z]+)', label: '([^']+)', roles: \[[^\]]+\]/g)].map(([, id, label]) => ({ id, label, module: 'team-space', payload: { space: id } }));
if (spaces.length !== 6) throw new Error('Team spaces format changed; update desktop catalog generation.');
fs.writeFileSync(path.join(root, 'desktop/renderer/team-spaces.json'), JSON.stringify(spaces, null, 2));
require('./icons.cjs').icons().catch(error=>{console.error(error.message);process.exitCode=1;});

// Native windows and the web app share one source of theme tokens.
fs.copyFileSync(path.join(root, "src/styles/nucleas-tokens.css"), path.join(root, "desktop/renderer/theme.css"));
