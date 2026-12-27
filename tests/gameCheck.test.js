'use strict';
const { GameRecord, sourceId } = require('../src/services/GameCheck');
const { nextSource } = require('../src/services/BestStreamService');
const wrap = (url, referer) => `https://a.test/api/manifest.m3u8?url=${encodeURIComponent(url)}&referer=${encodeURIComponent(referer)}`;

test('a source keeps its id when its link token changes; two entries of one site differ', () => {
  const a = sourceId(wrap('https://sportsbite.org/k/peW9wYfpj68pCVr-mw1Lsn7HYqYESxAGaMH', 'https://sportsbite.org/selfhost/embed/s-1'));
  expect(sourceId(wrap('https://sportsbite.org/k/Dhk4l0JjAaA__fFkC6zzNvnF3Ln7F-GSQ7p', 'https://sportsbite.org/selfhost/embed/s-1'))).toBe(a);
  expect(sourceId(wrap('https://sportsbite.org/k/peW9wYfpj68pCVr-mw1Lsn7HYqYESxAGaMH', 'https://sportsbite.org/selfhost/embed/s-2'))).not.toBe(a);
  expect(sourceId(wrap('https://x.test/nba8.m3u8', 'https://r.test/'))).not.toBe(sourceId(wrap('https://x.test/nba4.m3u8', 'https://r.test/')));
});

test('leaves a source that shows something else while another shows the game', () => {
  const record = new GameRecord();
  const other = [{ id: 'b', shows: true }];
  expect([1, 2, 3].map(() => record.playing('a', false, other))).toEqual([false, false, false]);
  expect(record.playing('a', false, other)).toBe(true);
  expect(record.isBad('a')).toBe(true);
  expect(record.isBad('b')).toBe(false);
});

test('half-time, a commercial break and an unsure model blame nobody', () => {
  const record = new GameRecord();
  for (let i = 0; i < 30; i++) expect(record.playing('a', false, [{ id: 'b', shows: false }])).toBe(false);
  for (let i = 0; i < 30; i++) expect(record.playing('a', null, [{ id: 'b', shows: true }])).toBe(false);
  // Feeds out of step at breaks: up to three mismatches, then play again.
  for (let i = 0; i < 10; i++) {
    for (let n = 0; n < 3; n++) expect(record.playing('a', false, [{ id: 'b', shows: true }])).toBe(false);
    for (let n = 0; n < 6; n++) expect(record.playing('a', true, [])).toBe(false);
  }
  expect(record.isBad('a')).toBe(false);
});

test('a reserve that shows the game less than half the time is known as bad, a normal one is not', () => {
  const record = new GameRecord();
  [1, 0, 0, 1, 0, 0, 1, 0].forEach((v) => record.playing('a', true, [{ id: 'doc', shows: Boolean(v) }]));
  [1, 1, 0, 1, 1, 1, 0, 1].forEach((v) => record.playing('a', true, [{ id: 'real', shows: Boolean(v) }]));
  expect(record.isBad('doc')).toBe(true);
  expect(record.isBad('real')).toBe(false);
});

test('a pause in the game beats another programme, unless it stays stuck', () => {
  const [main, doc, spare] = ['main', 'doc', 'spare'].map((url) => ({ url }));
  const isBad = (url) => url === 'doc';
  const pick = (working, stuck = false) => nextSource(working, { avoidUrl: 'main', isBad, stuck }).url;
  expect(pick([main, doc, spare])).toBe('spare');
  expect(pick([main, doc])).toBe('main');
  expect(pick([main, doc], true)).toBe('doc');
  expect(pick([doc])).toBe('doc');
  expect(nextSource([doc, spare], { avoidUrl: null, isBad, stuck: false }).url).toBe('spare');
});
