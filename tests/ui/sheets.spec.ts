import { test, expect, type Locator, type Page } from '@playwright/test';
import { api, openDesktop, openExplorer } from './support';

type NodeBody = { node: { id: string; content: string } };

const cell = (win: Locator, name: string) => win.locator(`[data-cell="${name}"]`);

async function openSheet(page: Page, content: string) {
  await openDesktop(page);
  const { node } = await api<NodeBody>(page, 'POST', '/api/fs', { name: 'costs.csv', type: 'FILE', content });
  const explorer = await openExplorer(page);
  await explorer.getByText('costs.csv', { exact: true }).dblclick();
  const win = page.getByRole('dialog', { name: 'costs', exact: true });
  await expect(cell(win, 'A1')).toBeVisible();
  const saved = async () => (await api<NodeBody>(page, 'GET', `/api/fs/${node.id}`)).node.content;
  return { win, saved, id: node.id };
}

test('a CSV file opens as a spreadsheet, calculates, and saves its formulas', async ({ page }) => {
  const { win, saved } = await openSheet(page, 'item,price\nrent,900\nfood,300.5\n');
  await expect(cell(win, 'B3')).toHaveText('300.5');

  // Typing replaces the cell and Enter goes down
  await cell(win, 'B4').click();
  await page.keyboard.type('=SUM(B2:B3)');
  await page.keyboard.press('Enter');
  await expect(cell(win, 'B4')).toHaveText('1200.5');
  await expect(win.getByTestId('cell-name')).toHaveText('B5');

  // Results follow their cells
  await cell(win, 'B2').click();
  await page.keyboard.type('1000');
  await page.keyboard.press('Enter');
  await expect(cell(win, 'B4')).toHaveText('1300.5');
  await expect.poll(saved).toBe('item,price\nrent,1000\nfood,300.5\n,=SUM(B2:B3)\n');

  await page.keyboard.press('Control+z');
  await expect(cell(win, 'B4')).toHaveText('1200.5');
  await page.keyboard.press('Control+y');
  await expect(cell(win, 'B4')).toHaveText('1300.5');

  // A formula can be pointed together with the mouse
  await cell(win, 'C2').click();
  await page.keyboard.type('=');
  await cell(win, 'B2').click();
  await page.keyboard.type('*2');
  await page.keyboard.press('Enter');
  await expect(cell(win, 'C2')).toHaveText('2000');

  // Copied down, its references move along
  await cell(win, 'C2').click();
  await cell(win, 'C3').click({ modifiers: ['Shift'] });
  await page.keyboard.press('Control+d');
  await expect(cell(win, 'C3')).toHaveText('601');
  await expect(win.getByTestId('summary')).toContainText('Sum: 2601');
});

test('cells are copied and pasted, rows inserted and sorted', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const { win, saved } = await openSheet(page, 'n,x\n3,=A2*2\n1,\n2,\n');
  await cell(win, 'B2').click();
  await page.keyboard.press('Control+c');
  await cell(win, 'B3').click();
  await cell(win, 'B4').click({ modifiers: ['Shift'] });
  await page.keyboard.press('Control+v');
  await expect(cell(win, 'B3')).toHaveText('2');
  await expect(cell(win, 'B4')).toHaveText('4');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('6'); // others get the result

  await cell(win, 'A3').click();
  await win.getByRole('button', { name: 'Insert row above' }).click();
  await expect(cell(win, 'A4')).toHaveText('1');
  await expect(cell(win, 'B4')).toHaveText('2');
  await win.getByRole('button', { name: 'Delete selected rows' }).click();
  await expect(cell(win, 'A3')).toHaveText('1');

  await win.getByRole('button', { name: 'Sort Z to A by this column' }).click();
  await expect(cell(win, 'A1')).toHaveText('n'); // the heading stays
  await expect.poll(saved).toMatch(/^n,x\n3,.*\n2,.*\n1,/);

  await cell(win, 'A2').click();
  await page.keyboard.press('Delete');
  await expect(cell(win, 'A2')).toHaveText('');
});

test('the last edit is saved when the window is closed at once, and a large table scrolls', async ({ page }) => {
  const { win, saved } = await openSheet(page, Array.from({ length: 5000 }, (_, i) => `row ${i + 1},${i}`).join('\n'));
  await page.keyboard.press('Control+End');
  await expect(cell(win, 'A5000')).toHaveText('row 5000');
  expect(await win.locator('[data-cell]').count()).toBeLessThan(600); // only what can be seen is drawn
  await page.keyboard.press('Control+Home');
  await cell(win, 'A1').click();
  await page.keyboard.type('first');
  await page.keyboard.press('Enter');
  await win.getByRole('button', { name: 'Close' }).click();
  await expect.poll(async () => (await saved()).slice(0, 8)).toBe('first,0\n');
});

test('selected cells are shown as a chart that follows them', async ({ page }) => {
  const { win } = await openSheet(page, 'Month,Sales,Costs\nJan,10,7\nFeb,20,9\nMar,15,12\n');
  await cell(win, 'A1').click();
  await win.getByRole('button', { name: 'Chart', exact: true }).click();
  const chart = win.getByRole('region', { name: 'Chart' });
  await expect(chart.getByRole('heading')).toHaveText('Sales, Costs by Month');
  await expect(chart.getByRole('list', { name: 'Legend' }).getByRole('listitem')).toHaveText(['Sales', 'Costs']);
  await expect(chart.getByRole('img').locator('path')).toHaveCount(6);

  // The values can be read with the keyboard, and follow the table
  await chart.getByRole('img').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(chart.getByRole('status')).toContainText('Month: Feb');
  await expect(chart.getByRole('status')).toContainText('20Sales');
  await cell(win, 'B3').click();
  await page.keyboard.type('55');
  await page.keyboard.press('Enter');
  await chart.getByRole('img').hover();
  await expect(chart.getByRole('status')).toContainText('55Sales');

  // Other cells, as a line; the window remembers it
  await cell(win, 'A1').click();
  await cell(win, 'B4').click({ modifiers: ['Shift'] });
  await chart.getByRole('button', { name: 'Use selected cells' }).click();
  await chart.getByRole('button', { name: 'Line' }).click();
  await expect(chart.getByRole('heading')).toHaveText('Sales by Month');
  await expect(chart.getByRole('list', { name: 'Legend' })).toHaveCount(0);
  await chart.getByRole('button', { name: 'Close the chart' }).click();
  await expect(chart).toHaveCount(0);
});
