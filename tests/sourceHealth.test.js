'use strict';
const { SourceHealth, siteOf } = require('../src/services/SourceHealth');

const link = (site, name) => `https://a.test/api/manifest.m3u8?url=${encodeURIComponent(`https://${site}/k/${name}`)}&referer=${encodeURIComponent(`https://${site}/embed/${name}`)}`;
const bite1 = { url: link('bite.test', 'one') };
const bite2 = { url: link('bite.test', 'two') };
const roxie = { url: link('roxie.test', 'sky') };
const MIN = 60000;

test('one stall sends the whole site to the back', () => {
  const health = new SourceHealth();
  expect(health.order([bite1, bite2, roxie], 0)).toEqual([bite1, bite2, roxie]);
  health.failed(bite1.url, 'frozen', 0);
  expect(health.order([bite1, bite2, roxie], 1000)).toEqual([roxie, bite2, bite1]);
});

test('a source that keeps failing rests longer, and is forgiven in the end', () => {
  const health = new SourceHealth();
  health.failed(bite1.url, 'frozen', 0);
  expect(health.order([bite1, roxie], 4 * MIN)[0]).toBe(bite1);
  health.failed(bite1.url, 'frozen', 5 * MIN);
  expect(health.order([bite1, roxie], 10 * MIN)[0]).toBe(roxie);
  expect(health.order([bite1, roxie], 26 * MIN)[0]).toBe(bite1);
});

test('leaving another programme is not a stall', () => {
  const health = new SourceHealth();
  health.failed(bite1.url, 'not the game', 0);
  expect(health.order([bite1, roxie], 1)[0]).toBe(bite1);
});

test('a reserve that stands still goes last, one that moves in bursts does not', () => {
  const health = new SourceHealth();
  for (let at = 0; at <= 48000; at += 12000) {
    health.pulse(bite1.url, 'same', 4, at);
    health.pulse(roxie.url, `t${Math.floor(at / 24000)}`, 10, at);
  }
  expect(health.stalled(bite1.url, 48000)).toBe(true);
  expect(health.stalled(roxie.url, 48000)).toBe(false);
  expect(health.order([bite1, roxie], 48000)[0]).toBe(roxie);
  expect(health.stalled(bite1.url, 48000 + 5 * MIN)).toBe(false); // old news
});

test('when everything failed, the one that failed longest ago comes first', () => {
  const health = new SourceHealth();
  health.failed(bite1.url, 'frozen', 0);
  health.failed(roxie.url, 'frozen', 30000);
  expect(health.order([roxie, bite1], 31000)[0]).toBe(bite1);
  expect(siteOf(bite1.url)).toBe('bite.test');
});
