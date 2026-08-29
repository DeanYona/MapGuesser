// Round state: answer matching, scoring, hints and the spotlight queue.

import { normalize, stripGeneric, editDistance, typoBudget, shuffle } from './util.js';

const STREAK_STEP = 0.08;   // +8% per consecutive hit
const STREAK_CAP = 10;
const HINT_COST = 0.4;      // fraction of the answer's base value
const HINT_PENALTY = 0.5;   // what a hinted answer is still worth

export class Game {
  constructor({ targets, mode, level, style }) {
    this.targets = targets;
    this.mode = mode;
    this.level = level;
    this.style = style;              // 'free' | 'spotlight'

    this.byKey = new Map();
    this.byCore = new Map();
    for (const t of targets) {
      for (const k of t.keys) push(this.byKey, k, t);
      for (const c of t.cores) push(this.byCore, c, t);
    }

    this.score = 0;
    this.streak = 0;
    this.bestStreak = 0;
    this.foundCount = 0;
    this.misses = 0;
    this.hintsUsed = 0;
    this.skipped = 0;
    this.startedAt = Date.now();
    this.finishedAt = null;

    this.queue = shuffle(targets.map(t => t.id));
    this.current = null;
    this.hintLevel = 0;
    if (style === 'spotlight') this.next();
  }

  get total() { return this.targets.length; }
  get remaining() { return this.total - this.foundCount; }
  get elapsed() { return (this.finishedAt ?? Date.now()) - this.startedAt; }
  get done() { return this.foundCount >= this.total; }

  byId(id) { return this.targets.find(t => t.id === id); }

  /**
   * Choose which feature the next answer is about. Answers are always about the
   * selected feature — this is a "name what you are looking at" game, not a
   * "type anything and see what sticks" one.
   */
  select(target) {
    if (this.finishedAt || this.style === 'spotlight') return this.current;
    if (!target || target.found) return this.current;
    if (this.current !== target) this.hintLevel = 0;
    this.current = target;
    return target;
  }

  /**
   * Answer for the currently selected feature.
   * @returns {{status:'hit'|'miss'|'empty'|'noselection', target?, points?, typo?, other?}}
   */
  guess(text) {
    const n = normalize(text);
    if (!n) return { status: 'empty' };

    const t = this.current;
    if (!t) return { status: 'noselection' };

    const m = matchesTarget(t, n);
    if (m === 'exact') return this._award(t, false);

    // A name that belongs to some other feature is a wrong answer, never a typo
    // of the selected one.
    const elsewhere = [...(this.byKey.get(n) ?? []), ...(this.byCore.get(stripGeneric(n)) ?? [])]
      .filter(x => x !== t);
    if (m === 'typo' && !elsewhere.length) return this._award(t, true);

    this.misses++;
    this.streak = 0;
    return { status: 'miss', other: elsewhere.length > 0 };
  }

  _award(target, typo) {
    target.found = true;
    this.foundCount++;
    this.streak++;
    this.bestStreak = Math.max(this.bestStreak, this.streak);

    let pts = target.points;
    if (target.hinted) pts *= HINT_PENALTY;
    pts = Math.max(1, Math.round(pts * (1 + Math.min(this.streak - 1, STREAK_CAP) * STREAK_STEP)));
    this.score += pts;

    if (this.style === 'spotlight') this.next();
    else this.current = null;          // pick the next one off the map
    if (this.done) this.finishedAt = Date.now();
    return { status: 'hit', target, points: pts, typo };
  }

  /** Reveal more of the selected answer, for a price. */
  hint() {
    const t = this.current;
    if (!t || t.found || this.finishedAt) return null;

    this.hintLevel = Math.min(this.hintLevel + 1, 2);
    const cost = Math.ceil(t.points * HINT_COST);
    this.score = Math.max(0, this.score - cost);
    this.hintsUsed++;
    t.hinted = true;

    return { target: t, cost, text: maskName(t.name, this.hintLevel), level: this.hintLevel };
  }

  /** Spotlight: move to the next unfound target. */
  next() {
    this.hintLevel = 0;
    while (this.queue.length) {
      const t = this.byId(this.queue[0]);
      if (t && !t.found) { this.current = t; return t; }
      this.queue.shift();
    }
    this.current = null;
    if (this.done) this.finishedAt = Date.now();
    return null;
  }

  skip() {
    if (!this.current) return null;
    this.queue.push(this.queue.shift());
    this.skipped++;
    this.streak = 0;
    return this.next();
  }

  /** End the round and mark everything still open as missed. */
  reveal() {
    for (const t of this.targets) if (!t.found) t.missed = true;
    this.finishedAt = Date.now();
    this.current = null;
  }

  foundTargets() { return this.targets.filter(t => t.found); }
  missedTargets() { return this.targets.filter(t => !t.found); }
}

function push(map, key, val) {
  const arr = map.get(key);
  if (arr) arr.push(val); else map.set(key, [val]);
}

/** Does `n` answer this specific target? Returns false | 'exact' | 'typo'. */
function matchesTarget(t, n) {
  if (t.keys.includes(n)) return 'exact';
  const core = stripGeneric(n);
  if (t.cores.includes(core)) return 'exact';
  const budget = typoBudget(n.length);
  if (budget > 0 && t.keys.some(k => editDistance(n, k, budget) <= budget)) return 'typo';
  return false;
}

/** "Rothschild Blvd" -> "R········· B···" (level 1) or "Roth····· Bl··" (level 2). */
export function maskName(name, level = 1) {
  return name.split(/(\s+)/).map(word => {
    if (/^\s+$/.test(word)) return word;
    const keep = level >= 2 ? Math.max(1, Math.ceil(word.length / 2)) : 1;
    return word.slice(0, keep) + '·'.repeat(Math.max(0, word.length - keep));
  }).join('');
}
