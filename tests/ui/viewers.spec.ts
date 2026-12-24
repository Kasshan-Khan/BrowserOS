import { deflateSync, crc32 } from 'node:zlib';
import { test, expect, type Page } from '@playwright/test';
import { api, openDesktop, openExplorer } from './support';

/** A plain picture of the given size. */
function png(width: number, height: number): string {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head[8] = 8; // bits; color type 0 is gray
  const file = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.alloc((width + 1) * height, 0))), chunk('IEND', Buffer.alloc(0))]);
  return `data:image/png;base64,${file.toString('base64')}`;
}

const make = (page: Page, name: string, content: string, mimeType: string, parentId?: string) =>
  api<{ node: { id: string } }>(page, 'POST', '/api/fs', { name, type: 'FILE', content, mimeType, parentId });

test('pictures: the next one, and zooming in', async ({ page }) => {
  await openDesktop(page);
  const { node: folder } = await api<{ node: { id: string } }>(page, 'POST', '/api/fs', { name: 'Trip', type: 'DIRECTORY' });
  for (const [name, w, h] of [['pic 10.png', 2000, 1000], ['pic 2.png', 40, 20], ['pic 1.png', 30, 30]] as const) await make(page, name, png(w, h), 'image/png', folder.id);
  await make(page, 'note.txt', 'not a picture', 'text/plain', folder.id);

  const explorer = await openExplorer(page);
  await explorer.getByText('Trip', { exact: true }).dblclick();
  await explorer.getByText('pic 2.png', { exact: true }).dblclick();
  let viewer = page.getByRole('dialog', { name: 'pic 2.png' });
  await expect(viewer.getByText('2 / 3')).toBeVisible();
  // Small pictures are not blown up
  await expect.poll(async () => (await viewer.getByRole('img', { name: 'pic 2.png' }).boundingBox())?.width).toBe(40);

  await page.keyboard.press('ArrowRight');
  viewer = page.getByRole('dialog', { name: 'pic 10.png' });
  const picture = viewer.getByRole('img', { name: 'pic 10.png' });
  await expect(viewer.getByText('3 / 3')).toBeVisible();
  const width = async () => Math.round((await picture.boundingBox())?.width ?? 0);
  await expect.poll(width).toBeGreaterThan(300);
  const whole = await width();
  await viewer.getByRole('button', { name: 'Zoom in' }).click();
  await expect.poll(width).toBeGreaterThan(whole * 1.4);
  await viewer.getByRole('group').press('0');
  await expect.poll(width).toBe(whole);

  await viewer.getByRole('group').press('ArrowRight'); // the first one again
  await expect(page.getByRole('dialog', { name: 'pic 1.png' }).getByText('1 / 3')).toBeVisible();
});

test('Markdown files have a preview, and line numbers follow the text', async ({ page }) => {
  await openDesktop(page);
  const lines = Array.from({ length: 200 }, (_, i) => `- item ${i + 1}`).join('\n');
  const { node } = await make(page, 'plan.md', `# The plan\n\nSee **this** [page](https://example.com) and [that](javascript:alert(1))\n\n${lines}\n`, 'text/markdown');
  const explorer = await openExplorer(page);
  await explorer.getByText('plan.md', { exact: true }).dblclick();
  const editor = page.getByRole('dialog', { name: 'plan.md' });
  const text = editor.getByRole('textbox', { name: 'Text' });
  await expect(text).toHaveValue(/^# The plan/);
  await editor.getByRole('button', { name: 'Preview' }).click();
  const preview = editor.getByRole('article', { name: 'Preview' });
  await expect(preview.getByRole('heading', { name: 'The plan' })).toBeVisible();
  await expect(preview.getByRole('link')).toHaveCount(1); // the other one is only text
  await expect(preview.getByRole('listitem')).toHaveCount(200);

  await text.press('Control+Home');
  await page.keyboard.type('# New\n');
  await expect(preview.getByRole('heading', { name: 'New' })).toBeVisible();
  await expect.poll(async () => (await api<{ node: { content: string } }>(page, 'GET', `/api/fs/${node.id}`)).node.content.startsWith('# New\n# The plan')).toBe(true);

  await editor.getByRole('button', { name: 'Preview' }).click();
  await editor.getByRole('button', { name: 'Wrap' }).click();
  const numbers = editor.locator('[data-line-numbers]');
  await expect(numbers).toContainText('200');
  await text.evaluate((el) => { el.scrollTop = 480; });
  await expect(numbers).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, -480)');
});
