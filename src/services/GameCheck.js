'use strict';

/**
 * Homelab fork: is a source showing the game at all? Some links work perfectly but
 * carry something else, such as a documentary between two games.
 *
 * One look proves nothing: a game has commercials and half-time, and a film about
 * football shows football. So sources of the same game are compared with each other,
 * over time. While nobody shows the game (half-time), nobody is blamed.
 * Needs the picture model in vision/ and ffmpeg; without them nothing changes.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const segmentRelay = require('./SegmentRelay');
const vision = require('./noads/VisionClient');

const STRIKES = 4;               // looks 30 s apart; feeds can be 90 s out of step at a commercial break
const SAMPLES = 10;
const MIN_SAMPLES = 5;
const MIN_SHARE = 0.6;           // a real game shows play in 75 to 90 % of looks, the documentary in 45 %
const BAD_MS = 20 * 60 * 1000;
const MAX_PICTURES = 5;
const LOOK_TIMEOUT_MS = 8000;
let last = Promise.resolve();

/** Key frames of a piece of video as raw pictures. */
function pictures(file) {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', ['-v', 'error', '-threads', '1', '-skip_frame', 'nokey', '-i', file, '-an', '-vsync', 'passthrough',
      '-vf', `scale=${vision.SIDE}:${vision.SIDE}:flags=bicubic,format=rgb24`, '-frames:v', String(MAX_PICTURES), '-f', 'rawvideo', 'pipe:1'], { stdio: ['ignore', 'pipe', 'ignore'] });
    const chunks = [];
    const timer = setTimeout(() => child.kill('SIGKILL'), LOOK_TIMEOUT_MS);
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('close', () => {
      clearTimeout(timer);
      const all = Buffer.concat(chunks);
      const list = [];
      for (let at = 0; at + vision.PICTURE_BYTES <= all.length; at += vision.PICTURE_BYTES) list.push(all.subarray(at, at + vision.PICTURE_BYTES));
      resolve(list);
    });
  });
}

async function measure(target) {
  if (!vision.enabled()) return null;
  const data = await segmentRelay.buffer(target);
  if (!data) return null;
  const file = path.join(os.tmpdir(), `look-${crypto.randomBytes(6).toString('hex')}.ts`);
  try {
    await fs.promises.writeFile(file, data);
    const scores = await vision.scores(await pictures(file));
    if (!scores || !scores.length) return null;
    return [...scores].sort((a, b) => a - b)[scores.length >> 1] < 0;
  } finally {
    fs.rm(file, { force: true }, () => {});
  }
}

/** true: looks like play, false: something else, null: could not tell. One at a time, to stay light. */
function look(target) {
  const job = last.then(() => measure(target)).catch(() => null);
  last = job;
  return job;
}

/** What is known about the sources of one game. Sources are named by an id that survives new link tokens. */
class GameRecord {
  constructor() { this.sources = new Map(); }

  of(id) {
    let item = this.sources.get(id);
    if (!item) this.sources.set(id, item = { strikes: 0, samples: [], badUntil: 0, shows: null });
    return item;
  }

  /** The source on screen, against the others looked at in the same moment. True: leave it. */
  playing(id, shows, others) {
    const item = this.of(id);
    if (shows === null) return false;
    item.shows = shows;
    if (shows) item.strikes = Math.max(0, item.strikes - 1);
    else if (others.some((other) => other.shows)) item.strikes += 1;
    if (shows) for (const other of others) this.sample(other.id, other.shows);
    if (item.strikes < STRIKES) return false;
    item.strikes = 0;
    item.badUntil = Date.now() + BAD_MS;
    return true;
  }

  /** A source in reserve, at a moment when the one on screen shows the game. */
  sample(id, shows) {
    if (shows === null) return;
    const item = this.of(id);
    item.samples.push(shows);
    if (item.samples.length > SAMPLES) item.samples.shift();
  }

  known(id) { return this.of(id).samples.length >= MIN_SAMPLES; }

  isBad(id) {
    const item = this.sources.get(id);
    if (!item) return false;
    if (Date.now() < item.badUntil) return true;
    return item.samples.length >= MIN_SAMPLES && item.samples.filter(Boolean).length / item.samples.length < MIN_SHARE;
  }
}

/** Survives a new link token: host, page it is embedded in, and the path unless that is the token. */
function sourceId(url) {
  try {
    const params = new URL(url).searchParams;
    const inner = new URL(params.get('url'));
    return `${inner.host}|${inner.pathname.replace(/[A-Za-z0-9_-]{25,}/g, '*')}|${params.get('referer') || ''}`;
  } catch (_) { return url; }
}

module.exports = { look, sourceId, GameRecord, enabled: vision.enabled };
