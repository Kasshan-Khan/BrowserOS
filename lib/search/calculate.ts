import { SheetError, evaluate, formatValue, parseFormula } from '@/lib/sheets/formula';

// Sums for the Calculator and the search, worked out by the formulas of Sheets.

/** What people type and the buttons show, as a formula. */
function toFormula(text: string): string {
  const formula = text.trim().replace(/^=/, '').replace(/=$/, '')
    .replace(/%\s*of\s+/gi, '%*').replace(/[×x](?=\s*[-\d(.√π])/gi, '*').replace(/÷/g, '/').replace(/[−–]/g, '-')
    .replace(/√\s*(\d+(?:\.\d+)?)/g, 'SQRT($1)').replace(/√/g, 'SQRT').replace(/π/g, 'PI()')
    .replace(/(\d),(?=\d{3}(\D|$))/g, '$1');
  // 200 + 10% is 220, as on any calculator
  const percent = /^(.+[\d)%])\s*([+-])\s*(\d+(?:\.\d+)?)%$/.exec(formula);
  return percent && balanced(percent[1]) ? `(${percent[1]})*(1${percent[2]}${percent[3]}/100)` : formula;
}

const balanced = (text: string) => openBrackets(text) === 0;

/** How many brackets are still open. */
export const openBrackets = (text: string) => (text.match(/\(/g)?.length ?? 0) - (text.match(/\)/g)?.length ?? 0);

export type Answer = { value: string } | { error: string };

/** The answer to a sum; what is missing at the end may be left out: "√(16". */
export function workOut(text: string): Answer {
  const sum = toFormula(text + ')'.repeat(Math.max(0, openBrackets(text))));
  const node = parseFormula(sum);
  if (!sum || node instanceof SheetError || /["':!&]/.test(sum)) return { error: 'This cannot be worked out' };
  try {
    // There are no cells here
    const value = evaluate(node, () => { throw new SheetError('#REF!'); }, { rows: 0, cols: 0 });
    if (typeof value === 'number' && Number.isFinite(value)) return { value: formatValue(value) };
    return { error: value instanceof SheetError && value.code === '#DIV/0!' ? 'Nothing can be divided by zero' : 'This cannot be worked out' };
  } catch {
    return { error: 'This cannot be worked out' };
  }
}

/** The answer to a sum typed into the search ("12*3", "15% of 80", "sqrt(2)"); null when it is not one. */
export function calculate(query: string): string | null {
  // Something to work out: a date or a phone number is more likely a file's name
  const sum = toFormula(query);
  if (!/\d/.test(sum) || !/[+*/^%(]|\d\s+-\s+\d|^\d+(\.\d+)?-\d+(\.\d+)?$/.test(sum) || openBrackets(query) !== 0) return null;
  const answer = workOut(query);
  return 'value' in answer ? answer.value : null;
}
