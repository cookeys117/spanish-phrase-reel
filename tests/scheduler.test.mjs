// Run: node tests/scheduler.test.mjs
import { computeStates, intervalFor, addDays, dayKey, pickTheme, choosePhrase, todaysVerdict, phraseDay, choosePhraseAuto } from '../app/scheduler.mjs';
import { readFileSync } from 'node:fs';

let fail = 0;
const eq = (got, exp, msg) => { if(JSON.stringify(got) !== JSON.stringify(exp)){ fail++; console.log(`FAIL ${msg}: expected ${JSON.stringify(exp)}, got ${JSON.stringify(got)}`); } };
const at = (day, hour = 10) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d, hour).getTime(); };
const ev = (day, r, i = 'w:x', hour = 10) => ({ t: at(day, hour), r, i, ph: 'p1' });

// intervals ×2: 1, 2, 4(±12%), 8…
eq(intervalFor(0), 1, 'rung 0'); eq(intervalFor(1), 1, 'rung 1'); eq(intervalFor(2), 2, 'rung 2');
eq(intervalFor(3, undefined, 'a') >= 4 && intervalFor(3, undefined, 'a') <= 5, true, 'rung 3 ≈4');
eq(intervalFor(20), Math.round(intervalFor(20)), 'cap stays integer');
eq(intervalFor(20) <= 202, true, 'cap ≈180 ±12%');

// green promotes one rung per day only
let s = computeStates([ev('2026-11-01', 'g'), ev('2026-11-01', 'g', 'w:x', 15)], {}).get('w:x');
eq([s.rung, s.due], [1, '2026-11-02'], 'two greens same day = one rung');

// green before due = practice only
s = computeStates([ev('2026-11-01', 'g'), ev('2026-11-02', 'g'), ev('2026-11-03', 'g')], {}).get('w:x');
eq([s.rung, s.due], [2, '2026-11-04'], 'g d1 (rung1 due d2), g d2 (rung2 due d4), g d3 not due');

// red stands over green the same day, drops 2 rungs
s = computeStates([ev('2026-11-01', 'g'), ev('2026-11-02', 'g'), ev('2026-11-04', 'g'), ev('2026-11-05', 'r', 'w:x', 9), ev('2026-11-05', 'g', 'w:x', 11)], {}).get('w:x');
eq(s.rung, 1, 'rung 3 then red -> 1');
eq(s.due, '2026-11-06', 'red -> due tomorrow');

// clear removes the day's verdict
s = computeStates([ev('2026-11-01', 'g'), ev('2026-11-01', 'x', 'w:x', 11)], {}).get('w:x');
eq([s.rung, s.rated], [0, false], 'cleared item is seen but unrated');

// never below bottom
s = computeStates([ev('2026-11-01', 'r')], {}).get('w:x');
eq([s.rung, s.due], [0, '2026-11-02'], 'red on new item');

// today's verdict
eq(todaysVerdict([ev('2026-11-01', 'g'), ev('2026-11-01', 'r', 'w:x', 11)], 'w:x', '2026-11-01'), 'r', 'verdict r');

// theme is stable for a day and respects zero weights
const w = { pres: 1, pret: 1, impf: 0 };
eq(pickTheme('2026-11-16', w, ['pres','pret','impf']) === pickTheme('2026-11-16', w, ['pres','pret','impf']), true, 'stable theme');
const themes = new Set(); for(let i = 1; i <= 28; i++) themes.add(pickTheme(`2026-11-${String(i).padStart(2,'0')}`, w, ['pres','pret','impf']));
eq(themes.has('impf'), false, 'zero-weight tense never chosen');
eq(themes.size, 2, 'both weighted tenses get chosen over a month');

// phrase choice (reel): simulate a day with the real library
{
  const lib = JSON.parse(readFileSync(new URL('../build/library.json', import.meta.url)));
  const today = '2026-11-29', T0 = Date.parse(today + 'T12:00:00Z');
  let seq = 0; const rnd = () => { seq = (seq * 9301 + 49297) % 233280; return seq / 233280; };
  // yesterday: 30 phrases seen and rated green (like Simon's history)
  const events = [];
  lib.phrases.slice(0, 30).forEach((p, k) => {
    const c = 'y' + k, t = T0 - 86400e3 + k * 1000;
    events.push({ t, m: 'reel', ph: p.id, c, r: 'shown' });
    for(const tk of p.tokens) for(const i of tk.items || []) events.push({ t, m: 'reel', ph: p.id, c, i, r: 'g' });
  });
  const recent = [], shownAt = new Map(), skippedAt = new Map(); let newCount = 0, finishedRepeat = 0, skipBackTooSoon = 0, skipCame = 0;
  for(let n = 0; n < 120; n++){
    const states = computeStates(events, {});
    const info = phraseDay(events, today);
    const { phrase } = choosePhrase({ phrases: lib.phrases, states, today, recent, info, newPhraseCap: 10, random: rnd });
    const d = info.today.get(phrase.id);
    if(d?.done && !d?.red && !d?.skipped) finishedRepeat++;
    if(skippedAt.has(phrase.id)){ skipCame++; if(n - skippedAt.get(phrase.id) < 15) skipBackTooSoon++; skippedAt.delete(phrase.id); }
    if(!info.firstDay.has(phrase.id)) newCount++;
    const c = 'c' + n, t = T0 + n * 60e3; recent.push(phrase.id);
    events.push({ t, m: 'reel', ph: phrase.id, c, r: 'shown' });
    if(n % 7 === 3) skippedAt.set(phrase.id, n);                  // skip about 1 card in 7
    else for(const tk of phrase.tokens) for(const i of tk.items || []) events.push({ t, m: 'reel', ph: phrase.id, c, i, r: 'g' });
  }
  eq(finishedRepeat, 0, 'a phrase finished today never comes back the same day (while others remain)');
  eq(skipBackTooSoon, 0, 'a skipped card comes back no sooner than 15 cards later');
  eq(skipCame > 5, true, 'skipped cards do come back later the same day');
  eq(newCount >= 10, true, 'at least the daily number of new phrases came in: ' + newCount);
  if(process.env.SIMSTATS) console.log('sim: new', newCount, 'skip returns', skipCame, 'distinct', new Set(recent).size, 'of', recent.length);
}
// Auto mode: a card played through with nothing tapped is "heard" (done for today), not "skipped"
{
  const T = Date.parse('2026-12-04T15:00:00Z'), d = '2026-12-04';
  const evs = [{ t: T, m: 'reel', ph: 'pA', c: 'c1', r: 'shown', a: 1 }, { t: T + 1, m: 'reel', ph: 'pM', c: 'c2', r: 'shown' }];
  const info = phraseDay(evs, d);
  eq(info.today.get('pA').skipped, false, 'auto, untapped: not skipped');
  eq(info.today.get('pA').done, true, 'auto, untapped: heard = done for today');
  eq(info.today.get('pM').skipped, true, 'manual, untapped: still skipped');
}
// Auto mode: only phrases already met, repeats spaced at least 15 cards apart
{
  const lib = JSON.parse(readFileSync(new URL('../build/library.json', import.meta.url)));
  const today = '2026-12-04', T0 = Date.parse(today + 'T12:00:00Z');
  const events = lib.phrases.slice(0, 40).map((p, k) => ({ t: T0 - 3 * 86400e3 + k, m: 'reel', ph: p.id, c: 'm' + k, r: 'shown' }));
  const metIds = new Set(lib.phrases.slice(0, 40).map(p => p.id));
  const recent = []; let bad = 0, tooSoon = 0;
  for(let n = 0; n < 120; n++){
    const { phrase } = choosePhraseAuto({ phrases: lib.phrases, states: computeStates(events, {}), today, recent, info: phraseDay(events, today), random: Math.random, autoNewEvery: 0 });
    if(!metIds.has(phrase.id)) bad++;
    const k = recent.lastIndexOf(phrase.id); if(k >= 0 && recent.length - k < 15) tooSoon++;
    recent.push(phrase.id); events.push({ t: T0 + n * 60e3, m: 'reel', ph: phrase.id, c: 'a' + n, r: 'shown', a: 1 });
  }
  eq(bad, 0, 'auto never brings in a new phrase');
  eq(tooSoon, 0, 'auto repeats are at least 15 cards apart');
  eq(new Set(recent).size, 40, 'auto works through the whole met set');
  // trickle: 1 in 10 → some new phrases; heard-only they stay "new" (not in firstDay)
  let fresh = 0; const r2 = [];
  for(let n = 0; n < 200; n++){
    const info = phraseDay(events, today);
    const { phrase } = choosePhraseAuto({ phrases: lib.phrases, states: computeStates(events, {}), today, recent: r2, info, random: Math.random, autoNewEvery: 10 });
    if(!metIds.has(phrase.id)) fresh++;
    r2.push(phrase.id); events.push({ t: T0 + (200 + n) * 60e3, m: 'reel', ph: phrase.id, c: 'b' + n, r: 'shown', a: 1 });
  }
  eq(fresh > 5 && fresh < 45, true, '1 in 10: a trickle of new phrases (' + fresh + ' of 200)');
  eq([...phraseDay(events, today).firstDay.keys()].every(id => metIds.has(id)), true, 'heard-only new phrases still count as new');
}
// a red word brings back a phrase that contains it
{
  const P = (id, items) => ({ id, tenses: ['pres'], status: 'ok', tokens: items.map(i => ({ items: [i] })) });
  const phrases = [P('a', ['w:1']), P('b', ['w:2']), P('d', ['w:9'])];
  eq(choosePhrase({ phrases, states: new Map(), today: '2026-11-16', recent: [], requeueItem: 'w:9', random: () => 0.5 }).phrase.id, 'd', 'requeue brings the red item back');
}

// Undo on one card doesn't wipe the same item's green from another card that day
{
  const e = (r, c, h) => ({ ...ev('2026-11-01', r, 'vp:er|pret|yo', h), c });
  eq(computeStates([e('g', 'A', 9), e('g', 'B', 10), e('x', 'B', 11)], {}).get('vp:er|pret|yo').rung, 1, 'green from card A survives undo on card B');
  eq(computeStates([e('g', 'A', 9), e('x', 'A', 11)], {}).get('vp:er|pret|yo').rung, 0, 'undo on the same card clears it');
  eq(computeStates([e('r', 'A', 9), e('g', 'B', 10)], {}).get('vp:er|pret|yo').rung, 0, 'red on one card still stands over green on another');
}

console.log(fail ? `${fail} failures` : 'All scheduler tests passed');
process.exit(fail ? 1 : 0);

