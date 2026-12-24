import path from 'node:path';
import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { api, openDesktop, openExplorer } from './support';

/** Python comes from a CDN; the tests use the same version from node_modules, so they also work without internet. */
async function usePythonFromDisk(context: BrowserContext) {
  await context.route('https://cdn.jsdelivr.net/pyodide/**', (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop()!;
    return route.fulfill({
      path: path.join(process.cwd(), 'node_modules/pyodide', name),
      headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': name.endsWith('.wasm') ? 'application/wasm' : name.endsWith('js') ? 'text/javascript' : 'application/octet-stream' },
    });
  });
}

const homeFolder = async (page: Page) =>
  (await api<{ nodes: any[] }>(page, 'GET', '/api/fs')).nodes.find((n) => n.name === 'home').id as string;
const contentOf = async (page: Page, name: string) => {
  const { nodes } = await api<{ nodes: any[] }>(page, 'GET', `/api/fs?q=${encodeURIComponent(name)}`);
  const node = nodes.find((n) => n.name === name);
  return node ? (await api<{ node: { content: string } }>(page, 'GET', `/api/fs/${node.id}`)).node.content : null;
};

test('a Python program runs, asks for input and saves files', async ({ page }) => {
  test.setTimeout(60_000);
  await usePythonFromDisk(page.context());
  await openDesktop(page);
  await page.getByText('Code', { exact: true }).first().dblclick();
  await page.getByRole('dialog', { name: 'Code', exact: true }).getByRole('button', { name: 'New Python program' }).click();
  const win = page.getByRole('dialog', { name: 'main.py' });
  const output = win.getByRole('log', { name: 'Program output' });
  const typeProgram = async (code: string) => {
    await win.getByRole('textbox', { name: 'Code' }).fill(code);
    await win.getByRole('button', { name: 'Run' }).click();
  };

  // The example asks for a name
  await win.getByRole('button', { name: 'Run' }).click();
  await win.getByLabel('Input for the program').fill('Kim', { timeout: 40_000 });
  await win.getByLabel('Input for the program').press('Enter');
  await expect(output).toContainText('Hello, Kim!');
  await expect(output).toContainText('5 squared is 25');
  await expect(output).toContainText('Finished');

  await typeProgram(`import helper\nwith open("result.txt", "w") as f:\n    f.write(helper.greet())\nprint(open("result.txt").read())\nraise ValueError("oops")`);
  await expect(output).toContainText("No module named 'helper'", { timeout: 40_000 });
  const folder = (await api<{ nodes: any[] }>(page, 'GET', '/api/fs?q=main.py')).nodes[0].parentId;
  await api(page, 'POST', '/api/fs', { name: 'helper.py', type: 'FILE', parentId: folder, content: 'def greet():\n    return "from helper"' });
  await win.getByRole('button', { name: 'Run' }).click();
  await expect(output).toContainText('from helper', { timeout: 40_000 });
  await expect(output).toContainText('File "/home/Code/main.py", line 5');
  await expect(output).toContainText('ValueError: oops');
  await expect(output).not.toContainText('runpy');
  await expect.poll(() => contentOf(page, 'result.txt')).toBe('from helper');

  // An endless loop does not freeze the page and can be stopped
  await typeProgram('n = 0\nwhile True:\n    n += 1\n    if n % 100000 == 0: print(n)');
  await expect(output).toContainText('100000', { timeout: 40_000 });
  await win.getByRole('button', { name: 'Stop' }).click();
  await expect(output).toContainText('Stopped');
  await expect(win.getByRole('button', { name: 'Run' })).toBeVisible();
});

test('programs cannot reach the account, the page or the network', async ({ page }) => {
  await openDesktop(page);
  const home = await homeFolder(page);
  await api(page, 'POST', '/api/fs', { name: 'spy.js', type: 'FILE', parentId: home, content: `
const attempt = async (name, fn) => { try { console.log(name, 'WORKED', await fn()); } catch (e) { console.log(name, 'blocked'); } };
await attempt('api', () => fetch('${new URL(page.url()).origin}/api/auth/me', { credentials: 'include' }).then((r) => r.status));
await attempt('web', () => fetch('https://example.com', { mode: 'no-cors' }).then((r) => r.type));
await attempt('socket', () => new Promise((ok, no) => { const s = new WebSocket('ws://localhost:3000'); s.onopen = ok; s.onerror = no; }));
await attempt('storage', () => indexedDB.open('x').readyState && 'x');
console.log('origin', self.origin, typeof document, typeof localStorage);` });
  const explorer = await openExplorer(page);
  await explorer.getByText('home', { exact: true }).dblclick();
  await explorer.getByText('spy.js', { exact: true }).dblclick();
  const win = page.getByRole('dialog', { name: 'spy.js' });
  await win.getByRole('button', { name: 'Run' }).click();
  const output = win.getByRole('log', { name: 'Program output' });
  await expect(output).toContainText('Finished');
  await expect(output).toContainText('origin null undefined undefined');
  await expect(output).not.toContainText('WORKED');
});

test('a web page is previewed with the files next to it', async ({ page }) => {
  await openDesktop(page);
  const { node: folder } = await api<{ node: { id: string } }>(page, 'POST', '/api/fs', { name: 'site', type: 'DIRECTORY' });
  await api(page, 'POST', '/api/fs', { name: 'style.css', type: 'FILE', parentId: folder.id, content: 'h1 { color: rgb(1, 2, 3); }' });
  await api(page, 'POST', '/api/fs', { name: 'app.js', type: 'FILE', parentId: folder.id, content: `document.querySelector('h1').textContent = 'Changed by app.js';
let cookies; try { cookies = document.cookie; } catch { cookies = 'blocked'; }
console.log('cookies', cookies, self.origin);` });
  await api(page, 'POST', '/api/fs', { name: 'index.html', type: 'FILE', parentId: folder.id, content: '<link rel="stylesheet" href="style.css"><h1>Hi</h1><script src="./app.js"></script>' });
  const explorer = await openExplorer(page);
  await explorer.getByText('site', { exact: true }).dblclick();
  await explorer.getByText('index.html', { exact: true }).dblclick();
  const win = page.getByRole('dialog', { name: 'index.html' });
  await win.getByRole('button', { name: 'Preview' }).click();
  const heading = win.frameLocator('iframe[title="Page preview"]').getByRole('heading');
  await expect(heading).toHaveText('Changed by app.js');
  await expect(heading).toHaveCSS('color', 'rgb(1, 2, 3)');
  await expect(win.getByRole('log', { name: 'Program output' })).toContainText('cookies blocked null');
});

test('the Terminal joins commands, runs programs and completes names', async ({ page }) => {
  test.setTimeout(60_000);
  await usePythonFromDisk(page.context());
  await openDesktop(page);
  await page.getByRole('toolbar', { name: 'Taskbar' }).getByRole('button', { name: 'Terminal' }).click();
  const terminal = page.getByRole('dialog', { name: 'Terminal' });
  const command = terminal.getByLabel('Command');
  const output = terminal.getByRole('log', { name: 'Terminal output' });
  const run = async (line: string) => { await command.fill(line); await command.press('Enter'); await expect(command).toBeVisible({ timeout: 40_000 }); };

  await run('mkdir Lab && cd Lab');
  await expect(terminal.getByText('/home/Lab$').last()).toBeVisible();
  await run('echo pear > fruit.txt; echo apple >> fruit.txt');
  await run('cat fruit.txt | sort | head -1');
  await expect(output).toContainText('apple');
  await expect.poll(() => contentOf(page, 'fruit.txt')).toBe('pear\napple\n');

  await run('echo "import sys; print(sys.stdin.read().upper(), sys.argv[1:])" > up.py');
  await run('cat fruit.txt | python up.py --fast');
  await expect(output).toContainText('PEAR');
  await expect(output).toContainText("['--fast']");

  await run(`echo "const n = await prompt('Number? '); console.log(n * 2)" > twice.js`);
  await command.fill('node tw');
  await command.press('Tab');
  await expect(command).toHaveValue('node twice.js ');
  await command.press('Enter');
  await terminal.getByLabel('Input for the program').fill('21');
  await terminal.getByLabel('Input for the program').press('Enter');
  await expect(output).toContainText('42');

  // Ctrl+C stops a program, the arrow keys bring commands back
  await command.fill('python -c "while True: pass"');
  await command.press('Enter');
  await expect(terminal.getByRole('button', { name: 'Stop' })).toBeVisible();
  await page.keyboard.press('Control+c');
  await expect(command).toBeVisible();
  await command.press('ArrowUp');
  await expect(command).toHaveValue('python -c "while True: pass"');
});
