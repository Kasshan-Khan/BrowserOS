import test from 'node:test';
import assert from 'node:assert/strict';
import { safePath } from '../lib/safe-path';

const at = (wanted: string | null) => safePath(wanted, 'https://os.example');

test('pages of this site are followed after signing in', () => {
  assert.equal(at('/desktop?a=1#b'), '/desktop?a=1#b');
  assert.equal(at(null), '/desktop');
  assert.equal(at(''), '/desktop');
});

test('other sites and scripts are not', () => {
  for (const wanted of ['https://evil.example/login', '//evil.example', '/\\evil.example', '\\\\evil.example', '/\t/evil.example', 'javascript:alert(1)', 'data:text/html,x', 'http://os.example/desktop', 'https://os.example@evil.example', 'https://os.example.evil.example']) {
    assert.equal(at(wanted), '/desktop', wanted);
  }
});
