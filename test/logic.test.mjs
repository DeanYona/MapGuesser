// Plain-node checks for the matching/scoring logic (no DOM, no network).
import assert from 'node:assert/strict';
import { normalize, stripGeneric, editDistance, typoBudget } from '../js/util.js';
import { Game, maskName } from '../js/game.js';
import { classesFor, pointsFor, tierOf } from '../js/levels.js';

let passed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { console.error('  ✗ ' + name + '\n    ' + e.message); process.exitCode = 1; }
};

function target(name, cls = 'residential', alts = []) {
  const keys = [...new Set([name, ...alts].map(normalize))];
  return {
    id: 'x' + name, name, cls, tier: tierOf('streets', cls), points: pointsFor('streets', cls),
    kind: 'street', keys, cores: [...new Set(keys.map(stripGeneric))],
    lines: [[[0, 0], [0, 1]]], point: [0, 0.5], found: false, hinted: false,
  };
}
const mk = (targets, style = 'free') => new Game({ targets, mode: 'streets', level: 4, style });
/** Answers are always about the selected feature. */
const pick = (g, name) => g.select(g.targets.find(t => t.name === name));

console.log('normalisation');
test('folds case, punctuation and diacritics', () => {
  assert.equal(normalize('  Café  Ampère! '), 'cafe ampere');
  assert.equal(normalize("O'Connell St."), 'o connell st');
  assert.equal(normalize('Hauptstraße'), 'hauptstrasse');
});
test('keeps non-latin scripts intact once their marks are stripped', () => {
  assert.equal(normalize('רְחוֹב הֶרְצֵל'), 'רחוב הרצל');
  assert.equal(normalize('أيالون جنوب'), 'ايالون جنوب');
});
test('strips generic road words in several languages', () => {
  assert.equal(stripGeneric(normalize('Main Street')), 'main');
  assert.equal(stripGeneric(normalize('Rue de la Paix')), 'de la paix');
  assert.equal(stripGeneric(normalize('רחוב הרצל')), 'הרצל');
  assert.equal(stripGeneric(normalize('Hauptstrasse')), 'haupt');
});
test('never strips a name down to nothing', () => {
  assert.equal(stripGeneric(normalize('Broadway')), 'broadway');
  assert.equal(stripGeneric(normalize('The Street')), 'the');
});
test('edit distance bails out beyond the budget', () => {
  assert.equal(editDistance('rothschild', 'rotschild', 2), 1);
  assert.equal(editDistance('abc', 'xyzxyz', 2), 3);
  assert.equal(typoBudget('abc'.length), 0);
});

console.log('selecting');
test('typing without selecting anything is refused', () => {
  const g = mk([target('Herzl Street')]);
  const r = g.guess('Herzl Street');
  assert.equal(r.status, 'noselection');
  assert.equal(g.foundCount, 0);
  assert.equal(g.misses, 0);            // not a wrong answer — there was no question
});
test('the selection clears once it is named', () => {
  const g = mk([target('A Street'), target('B Street')]);
  pick(g, 'A Street');
  g.guess('A Street');
  assert.equal(g.current, null);
  assert.equal(g.guess('B Street').status, 'noselection');
});
test('an already-found feature cannot be selected again', () => {
  const g = mk([target('Herzl Street')]);
  pick(g, 'Herzl Street');
  g.guess('Herzl Street');
  assert.equal(pick(g, 'Herzl Street'), null);
});

console.log('matching');
test('naming the selected street scores it', () => {
  const g = mk([target('Rothschild Boulevard', 'secondary')]);
  pick(g, 'Rothschild Boulevard');
  const r = g.guess('rothschild boulevard');
  assert.equal(r.status, 'hit');
  assert.equal(r.points, 8);
  assert.equal(g.foundCount, 1);
});
test('accepts the name without its road type', () => {
  const g = mk([target('Herzl Street')]);
  pick(g, 'Herzl Street');
  assert.equal(g.guess('Herzl').status, 'hit');
});
test('accepts an alternate name from OSM tags', () => {
  const g = mk([target('Sderot Ben Gurion', 'primary', ['Ben Gurion Avenue'])]);
  pick(g, 'Sderot Ben Gurion');
  assert.equal(g.guess('ben gurion avenue').status, 'hit');
});
test('forgives a small typo', () => {
  const g = mk([target('Rothschild Boulevard', 'secondary')]);
  pick(g, 'Rothschild Boulevard');
  const r = g.guess('rothschild boulevrd');
  assert.equal(r.status, 'hit');
  assert.equal(r.typo, true);
});
test("another street's name is a miss, not a typo of the selected one", () => {
  const g = mk([target('Marom'), target('Karom')]);
  pick(g, 'Marom');
  const r = g.guess('Karom');
  assert.equal(r.status, 'miss');
  assert.equal(r.other, true);
  assert.equal(g.targets.find(t => t.name === 'Karom').found, false);
});
test('rejects a name that is nowhere on the board', () => {
  const g = mk([target('Herzl Street')]);
  pick(g, 'Herzl Street');
  const r = g.guess('Kaplan');
  assert.equal(r.status, 'miss');
  assert.equal(r.other, false);
  assert.equal(g.streak, 0);
});
test('two streets sharing a bare name are told apart by the selection', () => {
  const g = mk([target('Park Street'), target('Park Avenue')]);
  pick(g, 'Park Avenue');
  assert.equal(g.guess('Park').status, 'hit');
  assert.equal(g.targets.find(t => t.name === 'Park Street').found, false);
});

console.log('scoring');
test('smaller streets are worth more than arteries', () => {
  assert.ok(pointsFor('streets', 'residential') > pointsFor('streets', 'motorway'));
  assert.ok(pointsFor('places', 'village') > pointsFor('places', 'city'));
});
test('a streak multiplies the award', () => {
  const g = mk([target('A St'), target('B St'), target('C St')]);
  pick(g, 'A St'); const first = g.guess('A St').points;
  pick(g, 'B St'); g.guess('B St');
  pick(g, 'C St'); const third = g.guess('C St').points;
  assert.ok(third > first, `${third} should beat ${first}`);
  assert.equal(g.bestStreak, 3);
});
test('a miss resets the streak', () => {
  const g = mk([target('A St'), target('B St')]);
  pick(g, 'A St'); g.guess('A St');
  pick(g, 'B St'); g.guess('nope');
  assert.equal(g.streak, 0);
});
test('hints describe the selection, cost points and halve the payout', () => {
  const g = mk([target('Herzl Street')]);
  assert.equal(g.hint(), null);              // nothing selected yet
  pick(g, 'Herzl Street');
  const h = g.hint();
  assert.equal(h.text, 'H···· S·····');
  assert.equal(g.score, 0);                  // clamped, never negative
  assert.equal(g.guess('Herzl Street').points, Math.round(15 * 0.5));
});
test('a second hint on the same answer reveals more', () => {
  const g = mk([target('Herzl Street')]);
  pick(g, 'Herzl Street');
  g.hint();
  assert.equal(g.hint().text, 'Her·· Str···');
  assert.equal(maskName('Ibn Gvirol', 1), 'I·· G·····');
});

console.log('levels');
test('each level contains everything below it', () => {
  for (const mode of ['streets', 'places']) {
    for (let l = 2; l <= 5; l++) {
      const lower = classesFor(mode, l - 1);
      assert.ok(lower.every(c => classesFor(mode, l).includes(c)), `${mode} L${l}`);
    }
  }
  assert.ok(classesFor('streets', 4).includes('residential'));
  assert.ok(!classesFor('streets', 3).includes('residential'));
});

console.log('spotlight');
test('the game picks the target and the player cannot change it', () => {
  const g = mk([target('A Street'), target('B Street')], 'spotlight');
  const first = g.current;
  assert.ok(first);
  const other = g.targets.find(t => t !== first);
  assert.equal(g.select(other), first);
  assert.equal(g.guess(other.name).status, 'miss');
});
test('skip defers the current one and comes back to it', () => {
  const g = mk([target('A Street'), target('B Street')], 'spotlight');
  const first = g.current;
  const other = g.targets.find(t => t !== first);
  g.skip();
  assert.equal(g.current, other);
  assert.equal(g.guess(other.name).status, 'hit');
  assert.equal(g.current, first);
  g.guess(first.name);
  assert.equal(g.done, true);
  assert.ok(g.finishedAt);
});

console.log(`\n${passed} checks passed`);
