// Sleep mode: plays phrases you've already rated, Spanish then English, at a calmer pace, on a nearly black
// screen, until a timer runs out (fading the volume over the last minute). Nothing is recorded: no "seen",
// "skipped" or ratings, no new-phrase allowance used, nothing on the ladder.

const TIMERS = [15, 30, 45, 60, 0];          // minutes; 0 = until I stop it
const FADE_MS = 60_000;

export function startSleep({ phrases, events, states, settings, today, audioSrc, Player, toast, saveMinutes, onExit }){
  // Phrases you've rated at least once on the reel (green or red, any day).
  const rated = new Set(events.filter(e => e.ph && (!e.m || e.m === 'reel') && (e.r === 'g' || e.r === 'r')).map(e => e.ph));
  const pool = phrases.filter(p => rated.has(p.id) && p.status !== 'error');
  if(!pool.length){ toast('Sleep plays phrases you have already rated — rate a few first'); return; }

  // Order: due or recently-red words first-ish, shuffled; no repeats until the whole set has been played.
  const weekAgo = Date.now() - 7 * 864e5;
  const recentRed = new Set(events.filter(e => e.r === 'r' && e.t > weekAgo && e.i).map(e => e.i));
  const score = p => {
    let s = Math.random() * 3;
    for(const t of p.tokens) for(const i of t.items || []){
      const st = states.get(i);
      if(st?.rated && st.due && st.due <= today) s += 2;
      if(recentRed.has(i)) s += 1;
    }
    return s;
  };
  let queue = [], last = [];
  const refill = () => { queue = pool.filter(p => !last.includes(p.id)).map(p => [p, score(p)]).sort((a, b) => b[1] - a[1]).map(x => x[0]); if(!queue.length) queue = [...pool]; };

  const pace = { ...settings, muted: false, chime: false, pauseBetween: (settings.pauseBetween || 1.5) + 3, thinkTime: (settings.thinkTime || 1) + 1 };
  let minutes = settings.sleepMinutes ?? 30, endAt = 0, finished = false, current = null, started = false;
  let lock = null;
  const wake = async () => { try { lock = await navigator.wakeLock?.request('screen'); } catch(e){ lock = null; } };
  const unwake = () => { try { lock?.release(); } catch(e){} lock = null; };

  // Screen: nearly black, the current Spanish in very dim text, time left at the bottom; a tap shows the controls.
  const ov = document.createElement('div');
  ov.className = 'sleepov';
  ov.innerHTML = `<div class="sl-pick"><div class="sl-q">Sleep for how long?</div>
      <div class="sl-chips">${TIMERS.map(m => `<button data-start="${m}" class="${m === minutes ? 'on' : ''}">${m ? m + ' min' : 'No timer'}</button>`).join('')}</div>
      <button class="sl-cancel">Cancel</button></div>
    <div class="sl-phrase"></div><div class="sl-sub"></div>
    <div class="sl-ctl" hidden><div class="sl-chips">${TIMERS.map(m => `<button data-min="${m}">${m ? m + ' min' : 'No timer'}</button>`).join('')}</div>
      <button class="sl-stop">Stop sleep</button></div>
    <div class="sl-left"></div>`;
  document.body.appendChild(ov);
  const $ = s => ov.querySelector(s);
  const paint = () => {
    $('.sl-phrase').textContent = finished ? '' : (current?.es || '');
    $('.sl-sub').textContent = finished ? '' : (current?.en || '');
    const left = endAt ? Math.max(0, Math.ceil((endAt - Date.now()) / 60_000)) : null;
    $('.sl-left').textContent = !started ? '' : finished ? 'Goodnight · tap to close' : `Sleep · ${left === null ? 'no timer' : left + ' min left'} · tap for controls`;
    ov.querySelectorAll('[data-min]').forEach(b => b.classList.toggle('on', +b.dataset.min === minutes));
  };

  const player = new Player(() => {}, () => { if(!finished) playNext(); });
  function playNext(){
    if(!queue.length) refill();
    current = queue.shift(); last = [...last, current.id].slice(-5);
    player.load({ first: { src: audioSrc(current.id, 'es'), text: current.es, lang: 'es-CO' },
                  second: { src: audioSrc(current.id, 'en'), text: current.en, lang: 'en-GB' }, chime: false });
    paint();
    player.start(pace, 'first');
  }
  function finish(){
    finished = true; player.stop(); unwake(); clearInterval(tick); paint();
    $('.sl-ctl').hidden = true;
  }
  function close(){ finished = true; player.stop(); unwake(); clearInterval(tick); document.removeEventListener('visibilitychange', onVis); ov.remove(); onExit(); }
  const tick = setInterval(() => {
    if(finished || !started) return;
    if(endAt){
      const left = endAt - Date.now();
      player.setVolume(left < FADE_MS ? left / FADE_MS : 1);
      if(left <= 0) return finish();
    }
    paint();
  }, 1000);
  const onVis = () => { if(document.visibilityState === 'visible' && started && !finished) wake(); };
  document.addEventListener('visibilitychange', onVis);

  ov.addEventListener('click', e => {
    if(!started){                                       // the "how long?" chooser shown first
      const st = e.target.closest('[data-start]');
      if(st){ minutes = +st.dataset.start; saveMinutes(minutes); endAt = minutes ? Date.now() + minutes * 60_000 : 0;
              started = true; $('.sl-pick').remove(); wake(); refill(); playNext(); }
      else if(e.target.closest('.sl-cancel')) close();
      return;
    }
    if(finished) return close();
    const min = e.target.closest('[data-min]');
    if(min){ minutes = +min.dataset.min; endAt = minutes ? Date.now() + minutes * 60_000 : 0; player.setVolume(1); saveMinutes(minutes); paint(); return; }
    if(e.target.closest('.sl-stop')) return close();
    $('.sl-ctl').hidden = !$('.sl-ctl').hidden;
  });
  document.addEventListener('keydown', function esc(e){ if(e.key === 'Escape' && document.body.contains(ov)){ document.removeEventListener('keydown', esc); close(); } });

  paint();
}
