import test from 'node:test';
import assert from 'node:assert/strict';
import { finalAddress, toAddress } from '../lib/browser-address';

test('addresses are opened, words are searched for', () => {
  assert.equal(toAddress('https://example.com/a?b=1'), 'https://example.com/a?b=1');
  assert.equal(toAddress(' example.com '), 'https://example.com');
  assert.equal(toAddress('news.example.co.in:8080/today#top'), 'https://news.example.co.in:8080/today#top');
  assert.equal(toAddress('93.184.216.34/x'), 'https://93.184.216.34/x');
  for (const words of ['weather in delhi', 'taj', 'what is 2.5 + 3', 'node.js tutorial', 'me@example.com', '3.5']) {
    assert.equal(toAddress(words), `https://html.duckduckgo.com/html/?q=${encodeURIComponent(words)}`, words);
  }
  assert.equal(toAddress('   '), null);
  assert.equal(toAddress('https://'), null);
});

test('search results lead to the page itself, and only to web pages', () => {
  assert.equal(finalAddress('https://duckduckgo.com/l/?uddg=https%3A%2F%2Fen.wikipedia.org%2Fwiki%2FTaj_Mahal&rut=1'), 'https://en.wikipedia.org/wiki/Taj_Mahal');
  assert.equal(finalAddress('https://example.com/l/?uddg=https%3A%2F%2Fother.org'), 'https://example.com/l/?uddg=https%3A%2F%2Fother.org');
  assert.equal(finalAddress('https://duckduckgo.com/l/?uddg=javascript%3Aalert(1)'), null);
  assert.equal(finalAddress('nothing'), null);
});
