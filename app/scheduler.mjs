// Scheduling: the ladder, the event log and choosing the next phrase.
// Pure functions (no DOM, no storage) so they can be tested in Node.
//
// Event shape: { t: timestamp ms, d: device, m: 'reel', ph: phrase id, c: card instance,
//                i: item id (absent for 'shown'), r: 'g' | 'r' | 'x' | 'shown' }
//   g = knew it (green), r = didn't know (red), x = rating cleared / undone, shown = card was played

export const DEFAULT_LADDER = { firstInterval: 1, factor: 2, maxInterval: 180, redDrop: 2 };

export function dayKey(ts = Date.now()){
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function addDays(key, n){
  const [y, m, d] = key.split('-').map(Number);
  return dayKey(new Date(y, m - 1, d + n, 12).getTime());
}

function hash(s){
  let h = 2166136261;
  for(const c of s){ h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;  // mix the bits
  return (h >>> 0) / 4294967296;
}

/** Days until next showing for a rung (rung 0 = still learning: tomorrow). */
export function intervalFor(rung, ladder = DEFAULT_LADDER, seed = ''){
  if(rung <= 0) return 1;
  let days = Math.min(ladder.maxInterval, ladder.firstInterval * Math.pow(ladder.factor, rung - 1));
  if(days >= 4) days *= 1 + (hash(seed) - 0.5) * 0.24;          // ±12% so items don't clump
  return Math.max(1, Math.round(days));
}

/** All items a phrase carries (tokens + constructions). */
export function phraseItems(ph){
  const s = new Set();
  for(const t of ph.tokens) for(const i of t.items || []) s.add(i);
  for(const c of ph.constructions || []) s.add(c.item);
  return [...s];
}

/**
 * Replay the event log into per-item state:
 *   { rung, due (dayKey), rated, firstSeen (dayKey) }
 * Rules (plan): one verdict per item per day; red stands over green; 'x' clears the day's verdict.
 * Green promotes one rung, but only if the item was due (or never rated). Red drops N rungs.
 */
export function computeStates(events, phrasesById, ladder = DEFAULT_LADDER){
  const verdicts = new Map();          // item -> Map(day -> 'g'|'r')
  const firstSeen = new Map();
  const sorted = [...events].sort((a, b) => a.t - b.t);
  for(const e of sorted){
    const day = dayKey(e.t);
    if(e.r === 'shown'){
      const ph = phrasesById[e.ph];
      if(ph) for(const i of phraseItems(ph)) if(!firstSeen.has(i)) firstSeen.set(i, day);
      continue;
    }
    if(!e.i) continue;
    // Per item and day, keep each card's verdict separately, so undoing a tap on one card
    // ('x' with that card's id) never wipes a rating made on another card the same day.
    if(!verdicts.has(e.i)) verdicts.set(e.i, new Map());
    const days = verdicts.get(e.i);
    if(!days.has(day)) days.set(day, new Map());
    const cards = days.get(day), card = e.c || '';
    if(e.r === 'x'){ if(e.c) cards.delete(card); else cards.clear(); }
    else if(e.r === 'r') cards.set(card, 'r');
    else if(e.r === 'g'){ if(cards.get(card) !== 'r') cards.set(card, 'g'); }
    if(!firstSeen.has(e.i)) firstSeen.set(e.i, day);
  }
  const states = new Map();
  for(const [item, days] of verdicts){
    const m = new Map();               // day -> 'g' | 'r' (red on any card stands over green)
    for(const [day, cards] of days){
      const vs = [...cards.values()];
      if(vs.includes('r')) m.set(day, 'r'); else if(vs.includes('g')) m.set(day, 'g');
    }
    let rung = 0, due = null, rated = false;
    for(const day of [...m.keys()].sort()){
      const v = m.get(day);
      if(v === 'g'){
        if(due === null || day >= due){ rung += 1; due = addDays(day, intervalFor(rung, ladder, item + day)); rated = true; }
      } else if(v === 'r'){
        rung = Math.max(0, rung - ladder.redDrop);
        due = addDays(day, intervalFor(rung, ladder, item + day)); rated = true;
      }
    }
    states.set(item, { rung, due, rated, firstSeen: firstSeen.get(item) });
  }
  for(const [item, day] of firstSeen) if(!states.has(item)) states.set(item, { rung: 0, due: null, rated: false, firstSeen: day });
  return states;
}

/** Today's verdict for an item (for showing red/green on a card again). */
export function todaysVerdict(events, item, today = dayKey()){
  const cards = new Map();
  for(const e of events){
    if(e.i !== item || dayKey(e.t) !== today) continue;
    const card = e.c || '';
    if(e.r === 'x'){ if(e.c) cards.delete(card); else cards.clear(); }
    else if(e.r === 'r') cards.set(card, 'r');
    else if(e.r === 'g' && cards.get(card) !== 'r') cards.set(card, 'g');
  }
  const vs = [...cards.values()];
  return vs.includes('r') ? 'r' : vs.includes('g') ? 'g' : null;
}

/** Theme of the day: weighted random from the tense sliders, stable for the whole day. */
export function pickTheme(day, weights, availableTenses){
  const options = availableTenses.filter(t => (weights[t] ?? 0) > 0);
  if(!options.length) return availableTenses[0] || 'pres';
  const total = options.reduce((s, t) => s + weights[t], 0);
  let x = hash('theme' + day) * total;
  for(const t of options){ x -= weights[t]; if(x <= 0) return t; }
  return options[options.length - 1];
}

/**
 * What happened to each phrase, from the reel's own records.
 * Returns { firstDay: Map ph -> first day it was shown, today: Map ph -> { skipped, red, done } }
 *   skipped: its latest card today was shown in Manual mode with nothing tapped ("not sure — show me again later")
 *   red:     something on it was marked red today
 *   done:    a card of it today had taps, or was played through in Auto mode ("heard"), and it wasn't skipped since
 */
export function phraseDay(events, today = dayKey()){
  const firstDay = new Map(), cards = new Map();
  for(const e of events){
    if(!e.ph || (e.m && e.m !== 'reel')) continue;
    const day = dayKey(e.t);
    const heardOnly = e.r === 'shown' && e.a;                 // heard in Auto without a tap: still "new" for Manual
    if(!heardOnly && (!firstDay.has(e.ph) || day < firstDay.get(e.ph))) firstDay.set(e.ph, day);
    if(day !== today || !e.c) continue;
    const c = cards.get(e.c) || { ph: e.ph, t: e.t, tapped: false, red: false, auto: false };
    if(e.r === 'g' || e.r === 'r') c.tapped = true;
    if(e.r === 'shown' && e.a) c.auto = true;          // played through in Auto mode = "heard", not "skipped"
    if(e.r === 'r') c.red = true;
    cards.set(e.c, c);
  }
  const todayMap = new Map();
  for(const c of [...cards.values()].sort((a, b) => a.t - b.t)){
    const d = todayMap.get(c.ph) || { skipped: false, red: false, done: false };
    d.skipped = !c.tapped && !c.auto; if(c.tapped || c.auto) d.done = true; if(c.red) d.red = true;
    todayMap.set(c.ph, d);
  }
  return { firstDay, today: todayMap };
}

/**
 * Choose the next phrase.
 *  ctx: { phrases, states, today, recent: [phrase ids shown this session, newest last], info: phraseDay(...),
 *         newPhraseCap (new phrases per day), tenseWeights, requeueItem (item to bring back after a red, or null), random }
 * Order: a red word's comeback -> a skipped card again (15–20 cards later) -> due words / new phrases
 *        (new ones up to the daily number) -> other known phrases not yet seen today -> more new phrases
 *        -> only if nothing else is left, a phrase already finished today.
 */
export const SKIP_GAP = 15;
export function choosePhrase(ctx){
  const { phrases, states, today, recent, requeueItem } = ctx;
  const rnd = ctx.random || Math.random;
  const info = ctx.info || { firstDay: new Map(), today: new Map() };
  const weightOf = p => p.tenses.length && ctx.tenseWeights ? Math.max(...p.tenses.map(t => ctx.tenseWeights[t] ?? 1)) : 1;
  const usable = phrases.filter(p => p.status !== 'error' && weightOf(p) > 0);
  const lastIdx = id => { const k = recent.lastIndexOf(id); return k < 0 ? Infinity : recent.length - 1 - k; };   // cards ago
  if(requeueItem){
    const carriers = usable.filter(p => phraseItems(p).includes(requeueItem));
    const fresh = carriers.filter(p => p.id !== recent[recent.length - 1]);
    const pool = fresh.length ? fresh : carriers;
    if(pool.length) return { phrase: pool[Math.floor(rnd() * pool.length)], slot: 'requeue' };
  }
  const notRecent = usable.filter(p => lastIdx(p.id) >= SKIP_GAP);
  const base = notRecent.length ? notRecent : usable;
  const bonus = p => (weightOf(p) - 1) * 2.5 + rnd() * 1.5;          // tense sliders + a little variety

  // 1. skipped earlier today ("not sure"): back again once it's 15–20 cards ago
  const skipped = base.filter(p => info.today.get(p.id)?.skipped && lastIdx(p.id) >= SKIP_GAP + Math.floor(hash(p.id + today) * 6));
  if(skipped.length) return { phrase: skipped.sort((a, b) => lastIdx(b.id) - lastIdx(a.id))[0], slot: 'skipped' };

  const td = p => info.today.get(p.id);
  const isNew = p => !info.firstDay.has(p.id);
  const doneToday = p => td(p)?.done && !td(p)?.red;
  let newToday = 0; for(const d of info.firstDay.values()) if(d === today) newToday++;
  let dueTotal = 0; for(const s of states.values()) if(s.rated && s.due && s.due <= today) dueTotal++;
  const newAllowed = newToday < (ctx.newPhraseCap ?? 10) && dueTotal < 40;

  const dueScore = p => { let n = 0; for(const i of phraseItems(p)){ const s = states.get(i); if(s?.rated && s.due && s.due <= today) n += 3; else if(s && !s.rated) n += 1; } return n; };
  const review = base.filter(p => !isNew(p) && !doneToday(p) && !td(p)?.skipped);
  const due = review.map(p => [p, dueScore(p) + (td(p)?.red ? 2 : 0)]).filter(([, sc]) => sc > 0);
  const fresh = base.filter(isNew);
  const best = (arr, f) => arr.reduce((b, p) => { const sc = f(p); return sc > b[1] ? [p, sc] : b; }, [null, -Infinity])[0];
  const newPick = () => best(fresh, p => bonus(p) - 0.4 * phraseItems(p).filter(i => !states.get(i)).length);

  // 2. new phrases come in through the day (about 1 card in 4) up to the daily number; sooner if nothing is due
  if(newAllowed && fresh.length && (!due.length || rnd() < 0.25)) return { phrase: newPick(), slot: 'new' };
  // 3. phrases with due (or never-rated) words
  if(due.length) return { phrase: best(due.map(d => d[0]), p => dueScore(p) + (td(p)?.red ? 2 : 0) + bonus(p)), slot: 'due' };
  // 4. other known phrases not seen today, then 5. more new phrases (past the daily number)
  if(review.length) return { phrase: best(review, bonus), slot: 'review' };
  if(fresh.length) return { phrase: newPick(), slot: 'new' };
  // 6. nothing else left: the least recently shown phrase
  return { phrase: best(base, p => Math.min(lastIdx(p.id), 1000) + rnd()), slot: 'again' };
}

/**
 * Auto mode (background listening): mostly phrases you've already met, plus an optional trickle of new ones (ctx.autoNewEvery).
 * Favours phrases met recently (still getting their repetitions), with due or recently-red words;
 * repeats on the same day are fine (repetition helps listening), but never within SKIP_GAP cards,
 * and phrases already heard a lot today are gently held back so a session spreads its repeats.
 * Falls back to the normal choice only if nothing has been met yet.
 */
export function choosePhraseAuto(ctx){
  const { phrases, states, today, recent, requeueItem, events = [] } = ctx;
  const rnd = ctx.random || Math.random;
  const info = ctx.info || phraseDay(events, today);
  const weightOf = p => p.tenses.length && ctx.tenseWeights ? Math.max(...p.tenses.map(t => ctx.tenseWeights[t] ?? 1)) : 1;
  const met = phrases.filter(p => p.status !== 'error' && weightOf(p) > 0 && info.firstDay.has(p.id));
  if(!met.length) return choosePhrase(ctx);
  if(requeueItem){
    const carriers = met.filter(p => phraseItems(p).includes(requeueItem) && p.id !== recent[recent.length - 1]);
    if(carriers.length) return { phrase: carriers[Math.floor(rnd() * carriers.length)], slot: 'requeue' };
  }
  const lastIdx = id => { const k = recent.lastIndexOf(id); return k < 0 ? Infinity : recent.length - 1 - k; };
  // A small trickle of new phrases (setting: 1 in 10 / 20 / 50 cards, or none). Heard-only, they stay "new" for Manual.
  const every = ctx.autoNewEvery ?? 50;
  if(every > 0 && rnd() < 1 / every){
    const fresh = phrases.filter(p => p.status !== 'error' && weightOf(p) > 0 && !info.firstDay.has(p.id) && !info.today.has(p.id) && lastIdx(p.id) >= SKIP_GAP);
    if(fresh.length){
      const pick = fresh.reduce((b, p) => { const sc = rnd() * 1.5 + (weightOf(p) - 1) * 2.5 - 0.4 * phraseItems(p).filter(i => !states.get(i)).length; return sc > b[1] ? [p, sc] : b; }, [null, -Infinity])[0];
      return { phrase: pick, slot: 'auto-new' };
    }
  }
  const spaced = met.filter(p => lastIdx(p.id) >= SKIP_GAP);
  const pool = spaced.length ? spaced : met;
  const heardToday = new Map(); for(const id of recent) heardToday.set(id, (heardToday.get(id) || 0) + 1);
  const twoWeeksAgo = addDays(today, -14);
  const score = p => {
    let sc = rnd() * 2 + (weightOf(p) - 1) * 2.5;
    if(info.firstDay.get(p.id) >= twoWeeksAgo) sc += 2;                 // recently met: needs its repetitions
    if(info.today.get(p.id)?.red) sc += 2;
    for(const i of phraseItems(p)){ const s = states.get(i); if(s?.rated && s.due && s.due <= today) sc += 1.5; else if(s && !s.rated) sc += 0.5; }
    sc -= 1.5 * (heardToday.get(p.id) || 0);                              // spread the repeats
    return sc;
  };
  return { phrase: pool.reduce((b, p) => { const sc = score(p); return sc > b[1] ? [p, sc] : b; }, [null, -Infinity])[0], slot: 'auto' };
}

/** Items first seen today (for the daily new-item cap). */
export function newItemsToday(states, today){
  let n = 0;
  for(const s of states.values()) if(s.firstSeen === today) n++;
  return n;
}
