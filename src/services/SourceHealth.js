'use strict';

/**
 * Homelab fork: remembers which sources of a game stalled. Without a memory Best
 * Stream hops back and forth between two failing feeds of one site and never tries
 * another site, because each of them still answers when asked.
 *
 * A source that fails rests, longer each time. Its site rests with it: feeds of one
 * site usually fail together. The sources in reserve are watched as well, so one that
 * stands still is not picked. Resting only changes the order; when nothing else works,
 * a resting source is still used.
 */
const { sourceId } = require('./GameCheck');

const MEMORY_MS = 20 * 60 * 1000;
const FIRST_REST_MS = 3 * 60 * 1000;
const STALL_MIN_MS = 25000;
const FORGET_PULSE_MS = 60000;   // not looked at for this long: nothing is known
const STEADY_LOOKS = 6;           // about a minute
const FAILURES = new Set(['frozen', 'playlist failed', 'video failed', 'choppy']);

/** The site behind a link: the page it is embedded in, else the host of the video. */
function siteOf(url) {
  try {
    const params = new URL(url).searchParams;
    try { return new URL(params.get('referer')).host; } catch (_) { return new URL(params.get('url')).host; }
  } catch (_) { return url; }
}

class SourceHealth {
  constructor() {
    this.failures = []; // { id, site, at }
    this.pulses = new Map(); // id -> { tail, movedAt, seenAt, looks, target }
  }

  failed(url, reason, now = Date.now()) {
    if (!FAILURES.has(reason)) return;
    this.failures = this.failures.filter((item) => now - item.at < MEMORY_MS);
    this.failures.push({ id: sourceId(url), site: siteOf(url), at: now });
  }

  restUntil(match, now) {
    const mine = this.failures.filter((item) => now - item.at < MEMORY_MS && match(item));
    if (!mine.length) return 0;
    return mine[mine.length - 1].at + Math.min(MEMORY_MS, FIRST_REST_MS * 2 ** (mine.length - 1));
  }

  siteRests(url, now = Date.now()) {
    const site = siteOf(url);
    return this.restUntil((failure) => failure.site === site, now) > now;
  }

  /** Seen moving for a while, and neither it nor its site failed lately. */
  steady(url, now = Date.now()) {
    const item = this.pulses.get(sourceId(url));
    return Boolean(item && item.looks >= STEADY_LOOKS && now - item.seenAt < FORGET_PULSE_MS && item.tail !== null)
      && !this.stalled(url, now) && !this.siteRests(url, now);
  }

  /** A look at a playlist in reserve: its last entry, or null when it did not answer. */
  pulse(url, tail, target = 0, now = Date.now()) {
    const id = sourceId(url);
    let item = this.pulses.get(id);
    if (!item || now - item.seenAt > FORGET_PULSE_MS) this.pulses.set(id, item = { tail: null, movedAt: now, looks: 0, target: 0 });
    if (tail !== null && tail !== item.tail) { item.tail = tail; item.movedAt = now; }
    item.target = target || item.target;
    item.seenAt = now;
    item.looks += 1;
  }

  stalled(url, now = Date.now()) {
    const item = this.pulses.get(sourceId(url));
    if (!item || item.looks < 2 || now - item.seenAt > FORGET_PULSE_MS) return false;
    return item.seenAt - item.movedAt > Math.max(STALL_MIN_MS, item.target * 3000);
  }

  /**
   * Steady sources first, then other feeds of a resting site, then foreign broadcasts of a
   * US game, then the ones that failed. The given order decides ties.
   */
  order(items, now = Date.now(), isForeign = () => false) {
    const rank = new Map(items.map((item) => {
      const id = sourceId(item.url);
      const own = this.restUntil((failure) => failure.id === id, now);
      if (own > now) return [item, [4, own]];
      if (this.stalled(item.url, now)) return [item, [4, now]];
      const resting = this.siteRests(item.url, now);
      return [item, [(isForeign(item.url) ? 2 : 0) + (resting ? 1 : 0), 0]];
    }));
    return [...items].sort((a, b) => rank.get(a)[0] - rank.get(b)[0] || rank.get(a)[1] - rank.get(b)[1]);
  }
}

module.exports = { SourceHealth, siteOf };
