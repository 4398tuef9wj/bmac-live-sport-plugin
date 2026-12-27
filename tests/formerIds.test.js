'use strict';

const MatchAggregator = require('../src/services/MatchAggregator');
const CacheService = require('../src/services/CacheService');

const NOW = Date.UTC(2026, 11, 27, 23);
const HOUR = 3600000;
const game = (id, source, overrides = {}) => ({
  id, title: 'San Francisco 49ers at Kansas City Chiefs', category: 'american_football',
  date: String(NOW - 2 * HOUR), status: 'live', sources: [{ source, id: `src-${id}` }], ...overrides,
});

function memoryCache(previous) {
  const cache = Object.create(CacheService.prototype);
  Object.assign(cache, { cachedMatches: previous, rev: 0 });
  cache._ensureLoaded = () => {};
  cache._saveDiskCache = () => {};
  cache._rebuildIndices();
  return cache;
}

async function sync(cache, fresh) {
  const aggregator = new MatchAggregator({ cacheService: cache });
  aggregator.providers = [{ sourceName: 'damitv', getMatches: async () => fresh }];
  await aggregator.syncMatches();
  return cache;
}

describe('a game keeps answering to the id a TV already has', () => {
  beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue(NOW);
    for (const k of ['log', 'warn', 'error']) jest.spyOn(console, k).mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  test('the provider that named the game drops it', async () => {
    const cache = memoryCache([game('cdn_1', 'cdnlive', { aliasIds: ['ppv_1'] })]);
    await sync(cache, [game('dami_1', 'damitv')]);
    expect(cache.findMatch('cdn_1').id).toBe('dami_1');
    expect(cache.findMatch('ppv_1').id).toBe('dami_1');
  });

  test('the old id survives further syncs', async () => {
    const cache = memoryCache([game('cdn_1', 'cdnlive')]);
    for (let i = 0; i < 3; i++) await sync(cache, [game('dami_1', 'damitv')]);
    expect(cache.findMatch('cdn_1').id).toBe('dami_1');
    expect(cache.findMatch('dami_1').aliasIds.filter((a) => a === 'cdn_1')).toHaveLength(1);
  });

  test('a different game never takes over the id', async () => {
    const cache = memoryCache([game('cdn_1', 'cdnlive')]);
    await sync(cache, [game('dami_2', 'damitv', { title: 'Buffalo Bills at Miami Dolphins' })]);
    expect(cache.findMatch('cdn_1')).toBeNull();
  });

  test('games long over are not kept', async () => {
    const old = { date: String(NOW - 30 * HOUR) };
    const cache = memoryCache([game('cdn_1', 'cdnlive', old)]);
    await sync(cache, [game('dami_1', 'damitv', old)]);
    expect(cache.findMatch('cdn_1')).toBeNull();
  });
});
