'use strict';
// 2026-12-27: Best Stream moved a US game to Sky Sports, whose studio panel fills the US
// commercials, while the CBS feed was running too; and No Commercials showed the panel.
const http = require('http');
const PORT = 17995;
process.env.PORT = String(PORT);
process.env.SPORTS_PROFILE = 'us-f1';
const BASE = 'https://sports.test.media';
const FPS = { sky: 50, cbs: 60, bite: 60 };
jest.mock('../src/services/StreamSmoothness', () => ({
  ...jest.requireActual('../src/services/StreamSmoothness'),
  check: jest.fn(async (source) => { const fps = global.fpsOf(decodeURIComponent(source)); return fps ? { fps, height: 1080, lost: 0, fresh: 1 } : null; }),
}));
global.fpsOf = (source) => FPS[(source.match(/live\/(\w+)/) || [])[1]];
const { bestSnapshot, setCategoryLookup } = require('../src/services/BestStreamService');
const { isForeignRate } = require('../src/services/StreamSmoothness');
const { Session } = require('../src/services/noads/NoAdsService');
const vision = require('../src/services/noads/VisionClient');
const { SourceHealth } = require('../src/services/SourceHealth');

let clock = 0; let server; let down = () => false; let rows = [];
const link = (name) => `${BASE}/api/manifest.m3u8?url=${encodeURIComponent(`https://${name}.test/live/${name}.m3u8`)}&referer=${encodeURIComponent(`https://${name}.test/embed`)}`;
beforeAll((done) => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url, BASE);
    if (url.pathname.startsWith('/stream/')) return res.end(JSON.stringify({ streams: rows.map((name) => ({ name: 'x', title: name, url: link(name) })) }));
    if (url.pathname === '/api/hlschunk') return res.end('GGGG');
    const name = url.searchParams.get('url').match(/live\/(\w+)/)[1];
    if (down(name)) { res.statusCode = 404; return res.end(); }
    const at = 100 + Math.floor(clock / 4);
    return res.end(`#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXT-X-MEDIA-SEQUENCE:${at}\n#EXTINF:4,\n${BASE}/api/hlschunk?url=${encodeURIComponent(`https://${name}.test/${at}.ts`)}\n`);
  }).listen(PORT, '127.0.0.1', done);
});
afterAll((done) => { server.closeAllConnections(); server.close(done); });
beforeEach(() => { jest.spyOn(Date, 'now').mockImplementation(() => 1.8e12 + clock * 1000); setCategoryLookup(() => 'american_football'); });
afterEach(() => { jest.restoreAllMocks(); down = () => false; });

async function play(id, seconds) {
  const shown = [];
  for (const end = clock + seconds; clock < end; clock += 2) {
    const snapshot = await bestSnapshot(id, BASE);
    await new Promise((resolve) => setTimeout(resolve, 3)); // work in the background
    const name = decodeURIComponent(snapshot.source).match(/live\/(\w+)/)[1];
    if (shown[shown.length - 1] !== name) shown.push(name);
  }
  return shown;
}

test('picture rates: US, film and foreign', () => {
  expect([60, 59.94, 30, 29.97, 24, 23.976].some(isForeignRate)).toBe(false);
  expect([50, 25].every(isForeignRate)).toBe(true);
});

test('a US game starts on the US broadcast, also when a foreign one is listed first', async () => {
  rows = ['sky', 'cbs'];
  expect(await play('nuvio_sport_us1', 10)).toEqual(['cbs']);
});

test('other sports keep the order of the list', async () => {
  rows = ['sky', 'cbs'];
  setCategoryLookup(() => 'motorsport');
  expect(await play('nuvio_sport_f1', 10)).toEqual(['sky']);
});

test('the main source dies: the US one takes over, not Sky', async () => {
  rows = ['bite', 'sky', 'cbs'];
  expect(await play('nuvio_sport_us2', 20)).toEqual(['bite']);
  down = (name) => name === 'bite';
  expect((await play('nuvio_sport_us2', 60)).pop()).toBe('cbs');
}, 30000);

test('only Sky works: it is used, and left once a US broadcast has been steady', async () => {
  rows = ['cbs', 'sky'];
  expect(await play('nuvio_sport_us3', 20)).toEqual(['cbs']);
  const from = clock;
  down = (name) => name === 'cbs' && clock < from + 60;
  expect(await play('nuvio_sport_us3', 60)).toEqual(['sky']);
  expect(await play('nuvio_sport_us3', 90)).toEqual(['sky']); // not at once
  expect(await play('nuvio_sport_us3', 300)).toEqual(['sky', 'cbs']);
}, 60000);

test('a failed US source still comes after a steady foreign one', () => {
  const health = new SourceHealth();
  const [sky, cbs] = [{ url: link('sky') }, { url: link('cbs') }];
  const foreign = (url) => url === sky.url;
  expect(health.order([sky, cbs], 0, foreign)).toEqual([cbs, sky]);
  health.failed(cbs.url, 'frozen', 0);
  expect(health.order([sky, cbs], 1000, foreign)).toEqual([sky, cbs]);
});

test('the studio counts as a break on a foreign broadcast only', async () => {
  const scores = jest.spyOn(vision, 'scores').mockImplementation(async (pictures, { studio } = {}) => pictures.map(() => (studio ? 3 : -4)));
  const session = new Session('nuvio_sport_z', BASE, {});
  const votes = async (fps) => {
    session.vote = null; session.format = { fps };
    const looks = [{ time: 1, visible: null, score: null }];
    await session.ask(looks, Buffer.alloc(vision.PICTURE_BYTES));
    return looks[0].score;
  };
  expect(await votes(50)).toBe(3);
  expect(await votes(59.94)).toBe(-4);
  expect(scores).toHaveBeenCalledTimes(2);
});
