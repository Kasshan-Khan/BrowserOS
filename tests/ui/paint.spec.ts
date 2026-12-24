import { test, expect } from '@playwright/test';
import { api, openDesktop, openExplorer } from './support';

interface File { id: string; name: string; content: string; mimeType: string; storageKey: string | null }

test('a drawing is saved, can be undone, and opens again', async ({ page }) => {
  await openDesktop(page);
  await page.keyboard.press('Control+Space');
  await page.getByRole('combobox', { name: 'Search' }).fill('paint');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'New drawing' }).click();
  const paint = page.getByRole('dialog', { name: 'Untitled drawing' });
  const paper = paint.getByRole('img');
  await expect(paper).toHaveAccessibleName('Drawing with 0 parts');

  const at = async (x: number, y: number): Promise<[number, number]> => {
    const box = (await paper.boundingBox())!;
    return [box.x + box.width * x, box.y + box.height * y];
  };
  const drag = async (...points: Array<[number, number]>) => {
    await page.mouse.move(...await at(...points[0]));
    await page.mouse.down();
    for (const point of points.slice(1)) await page.mouse.move(...await at(...point), { steps: 4 });
    await page.mouse.up();
  };
  await drag([0.1, 0.1], [0.2, 0.3], [0.3, 0.1]);
  await paint.getByRole('button', { name: 'Rectangle' }).click();
  await paint.getByRole('button', { name: 'Fill' }).click();
  await paint.getByRole('button', { name: 'Red', exact: true }).click();
  await drag([0.5, 0.5], [0.7, 0.7]);
  await paint.getByRole('button', { name: 'Text' }).click();
  await page.mouse.click(...await at(0.2, 0.8));
  await page.keyboard.type('Hello');
  await page.keyboard.press('Enter');
  await expect(paper).toHaveAccessibleName('Drawing with 3 parts');

  // What is on the paper: red in the middle of the rectangle
  const pixel = () => paper.evaluate((el) => [...(el as HTMLCanvasElement).getContext('2d')!.getImageData(960, 600, 1, 1).data]);
  expect(await pixel()).toEqual([210, 15, 57, 255]);
  await paint.getByRole('button', { name: 'Undo' }).click();
  await page.mouse.click(...await at(0.9, 0.9));
  await page.keyboard.press('Escape');
  await paint.getByRole('button', { name: 'Undo' }).click();
  await expect(paper).toHaveAccessibleName('Drawing with 1 part');
  await expect.poll(pixel).toEqual([255, 255, 255, 255]);
  await paint.getByRole('button', { name: 'Redo' }).click();
  await expect.poll(pixel).toEqual([210, 15, 57, 255]);
  await expect(paint.getByRole('status')).toHaveText('Saved');

  const { nodes } = await api<{ nodes: File[] }>(page, 'GET', '/api/fs?q=.bdraw');
  const { node } = await api<{ node: File }>(page, 'GET', `/api/fs/${nodes[0].id}`);
  expect(JSON.parse(node.content).shapes.map((s: { kind: string }) => s.kind)).toEqual(['pen', 'box']);

  await paint.getByRole('button', { name: 'Close' }).click();
  await page.reload();
  const explorer = await openExplorer(page);
  for (const name of ['home', 'Pictures', 'Untitled drawing.bdraw']) await explorer.getByText(name, { exact: true }).dblclick();
  await expect(paper).toHaveAccessibleName('Drawing with 2 parts');
  await expect.poll(pixel).toEqual([210, 15, 57, 255]);
});

test('folders seen before are there at once, and one that cannot be loaded says so', async ({ page }) => {
  await openDesktop(page);
  const { node } = await api<{ node: File }>(page, 'POST', '/api/fs', { name: 'Work', type: 'DIRECTORY' });
  await api(page, 'POST', '/api/fs', { name: 'Never opened', type: 'DIRECTORY' });
  await api(page, 'POST', '/api/fs', { name: 'plan.txt', type: 'FILE', parentId: node.id });
  const explorer = await openExplorer(page);
  await explorer.getByText('Work', { exact: true }).dblclick();
  await expect(explorer.getByText('plan.txt')).toBeVisible();

  await page.route('**/api/fs*', (route) => route.abort());
  await explorer.getByRole('button', { name: 'Home', exact: true }).click();
  await expect(explorer.getByText('Never opened')).toBeVisible();
  await explorer.getByText('Work', { exact: true }).dblclick();
  await expect(explorer.getByText('plan.txt')).toBeVisible();
  await explorer.getByRole('button', { name: 'Home', exact: true }).click();
  await explorer.getByText('Never opened', { exact: true }).dblclick();
  await expect(explorer.getByRole('alert')).toContainText('could not be loaded');
  await page.unroute('**/api/fs*');
  await explorer.getByRole('button', { name: 'Try again' }).click();
  await expect(explorer.getByText('This folder is empty')).toBeVisible();

  // New files get a free name
  for (const name of ['New File.txt', 'New File (2).txt']) {
    await explorer.getByTitle('New File', { exact: true }).click();
    await expect(explorer.locator('input:focus')).toHaveValue(name);
    await page.keyboard.press('Enter');
    await expect(explorer.getByText(name, { exact: true })).toBeVisible();
  }
});
