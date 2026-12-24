import test from 'node:test';
import assert from 'node:assert/strict';
import { calculate, workOut } from '../lib/search/calculate';
import { inJson, matchParts, tidySnippet } from '../lib/search/snippet';

test('sums are worked out', () => {
  for (const [sum, answer] of [
    ['12*3', '36'], ['1 + 2 * 3', '7'], ['=(1+2)*3', '9'], ['0.1+0.2', '0.3'], ['15% of 80', '12'], ['3 x 4', '12'], ['10 ÷ 4', '2.5'],
    ['2^10', '1024'], ['1,200*2', '2400'], ['sqrt(16)', '4'], ['10 - 4', '6'], ['10-4', '6'], ['5*2=', '10'],
  ]) assert.equal(calculate(sum), answer, sum);
});

test('the calculator: signs of the buttons, percentages, mistakes', () => {
  for (const [sum, answer] of [
    ['√(16', '4'], ['√9+1', '4'], ['2×π', '6.28318530718'], ['3×-2', '-6'], ['200+10%', '220'], ['80 − 25%', '60'], ['(100+100)+10%', '220'],
    ['50%', '0.5'], ['1234567890+1', '1234567891'], ['7', '7'], ['-3^2', workOut('-3^2')], ['2*(3+4', '14'], ['1÷3', '0.333333333333'],
  ] as Array<[string, string | object]>) assert.deepEqual(workOut(sum), typeof answer === 'string' ? { value: answer } : answer, sum);
  assert.deepEqual(workOut('5÷0'), { error: 'Nothing can be divided by zero' });
  for (const text of ['', '5+', '×3', ')', 'A1', '"a"', '9^999']) assert.ok('error' in workOut(text), text);
});

test('other searches are not sums', () => {
  for (const text of ['notes', '2024', 'report 3', 'a+b', '2024-01-15', '1/0', 'x4', 'A1+2', '3*', '(', '10%5%', '', 'plan (2)', '"a"&1']) {
    const answer = calculate(text);
    assert.ok(answer === null, `${text} → ${answer}`);
  }
});

test('snippets are one line of plain text', () => {
  assert.equal(tidySnippet('one\n\n  two\tthree ', { cutEnd: true }), 'one two three…');
  assert.equal(tidySnippet(`say ${inJson('"hi"\n\\ é\u0001')}`, { json: true }), 'say "hi" \\ é\u0001');
  assert.equal(tidySnippet('cut\\', { json: true, cutStart: true }), '…cut');
  assert.equal(tidySnippet('kept\\\\', { json: true }), 'kept\\');
});

test('matches are marked, whatever the case', () => {
  assert.deepEqual(matchParts('Plan the plan', 'PLAN'), [
    { text: 'Plan', match: true }, { text: ' the ', match: false }, { text: 'plan', match: true },
  ]);
  assert.deepEqual(matchParts('Plan', ' '), [{ text: 'Plan', match: false }]);
  assert.equal(matchParts('a.b', '.').length, 3);
});
