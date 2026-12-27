'use strict';
// 2026-12-27, 49ers at Chiefs: both feeds of one site stalled again and again while a
// third source ran fine. Best Stream hopped between the two until the TV gave up.
const http = require('http');
const fs = require('fs');

const PORT = 17993;
process.env.PORT = String(PORT);
process.env.SPORTS_PROFILE = 'us-f1';
const BASE = 'https://sports.test.media';
const { bestSnapshot } = require('../src/services/BestStreamService');
const { Session } = require('../src/services/noads/NoAdsService');

const T0 = 1.8e12;
let clock = 0;
const bursts = (offset) => (t) => (t < 40 ? Math.floor(t / 4) : 10 + Math.floor((t + offset) / 40) * 2);
const feeds = {
  'https://bite.test/k/one': bursts(0),
  'https://bite.test/k/two': bursts(20),
  'https://roxie.test/live/sky.m3u8': (t) => Math.floor(t / 4),
};
const link = (url) => `${BASE}/api/manifest.m3u8?url=${encodeURIComponent(url)}&referer=${encodeURIComponent(`${new URL(url).origin}/embed`)}`;
let server;
beforeAll((done) => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url, BASE);
    if (url.pathname.startsWith('/stream/')) return res.end(JSON.stringify({ streams: Object.keys(feeds).map((feed) => ({ name: 'x', title: feed, url: link(feed) })) }));
    if (url.pathname === '/api/hlschunk') return res.end('GGGG');
    const feed = url.searchParams.get('url');
    const at = 100 + feeds[feed](clock);
    return res.end(`#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXT-X-MEDIA-SEQUENCE:${at}\n${[0, 1, 2, 3].map((n) => `#EXTINF:4,\n${BASE}/api/hlschunk?feed=${encodeURIComponent(feed)}&n=${at + n}`).join('\n')}\n`);
  }).listen(PORT, '127.0.0.1', done);
});
afterAll((done) => { server.closeAllConnections(); server.close(done); });
afterEach(() => jest.restoreAllMocks());

test('two stalling feeds of one site: one change, to the steady source', async () => {
  jest.spyOn(Date, 'now').mockImplementation(() => T0 + clock * 1000);
  const played = [];
  for (clock = 0; clock <= 400; clock += 2) {
    const { source } = await bestSnapshot('nuvio_sport_replay', BASE);
    const host = new URL(new URL(source).searchParams.get('url')).host + new URL(new URL(source).searchParams.get('url')).pathname;
    if (played[played.length - 1] !== host) played.push(host);
  }
  expect(played).toEqual(['bite.test/k/one', 'roxie.test/live/sky.m3u8']);
}, 60000);

test('without commercials: a change of source gives back the video missed during the stall', () => {
  let now = 1e12;
  const s = new Session('nuvio_sport_y', BASE, { snapshot: async () => null, fetch: async () => null, now: () => now });
  const list = (from, count) => Array.from({ length: count }, (_, i) => ({ sequence: from + i, duration: 4, url: 'x', discontinuity: false }));
  const seconds = (items) => items.reduce((sum, item) => sum + item.duration, 0);
  s.clock = s.edge = seconds(s.selectNew(list(0, 20), 'one'));
  s.due();
  expect(s.holdS).toBe(45);
  now += 24000; // silence
  const gained = seconds(s.selectNew(list(500, 20), 'two'));
  expect(gained).toBeGreaterThanOrEqual(24);
  expect(gained).toBeLessThanOrEqual(28);
  s.clock += gained; s.edge = s.clock;
  expect(s.edge - s.due()).toBeGreaterThanOrEqual(45);
  // Far longer silence than the delay: go on at once, and rebuild the delay later.
  now += 200000;
  s.due();
  expect(s.holdS).toBe(0);
  fs.rmSync(s.dir, { recursive: true, force: true });
});
