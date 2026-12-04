// "Regular endings" ready-reckoner: -ar / -er / -ir side by side for every tense the app uses.
// Endings view merges cells where groups share an ending; Full words view shows hablo / como / vivo…;
// "Test me" hides every ending behind a ? to tap. Nothing here is recorded or scored.
import { conjugate, TENSES, PERSONS } from '../engine/conjugate.mjs';
import { ic } from './icons.mjs';

const GROUPS = [['hablar', 'habl'], ['comer', 'com'], ['vivir', 'viv']];
const LABEL = { pres: 'now', pret: 'did', impf: 'used to', fut: 'will', cond: 'would', subj: 'que…' };
const WHO = { yo: 'yo', tu: 'tú', usted: 'él/ella/usted', nosotros: 'nosotros', ellos: 'ellos/ustedes' };
const WHOLE = new Set(['fut', 'cond']);                      // ending goes on the whole infinitive
const PEOPLE = PERSONS.filter(p => p !== 'vos');

const ending = (inf, stem, t, p) => { const f = conjugate(inf, t, p); return WHOLE.has(t) ? f.slice(inf.length) : f.slice(stem.length); };

let view = 'end', testing = false, revealed = new Set();

function tableHTML(tenses){
  let h = `<table class="rt"><colgroup><col class="c0"><col><col><col></colgroup><tr class="hdr"><th></th>${
    GROUPS.map(([v]) => `<th>-${v.slice(-2)}<small>${v}</small></th>`).join('')}</tr>`;
  for(const t of tenses){
    h += `<tr class="tt" id="rg-${t}"><th colspan="4">${LABEL[t]}${WHOLE.has(t) ? ' <span class="note">· added to the whole infinitive</span>' : ''}</th></tr>`;
    for(const p of PEOPLE){
      const cells = GROUPS.map(([v, st]) => ({ v, st, e: ending(v, st, t, p) }));
      h += `<tr><th>${WHO[p]}</th>`;
      for(let k = 0; k < 3;){
        let span = 1;
        if(view === 'end' && !testing) while(k + span < 3 && cells[k + span].e === cells[k].e) span++;
        const { v, st, e } = cells[k], id = `${t}|${p}|${k}`;
        const inner = view === 'end' ? `<span class="en">-${e}</span>`
          : `<span class="st">${WHOLE.has(t) ? v : st}</span><span class="en">${e}</span>`;
        const cell = testing && !revealed.has(id) ? `<button class="hid" data-rv="${id}" aria-label="Show">?</button>` : inner;
        h += `<td colspan="${span}" class="${span > 1 ? 'sh' : ''}">${cell}</td>`;
        k += span;
      }
      h += '</tr>';
    }
  }
  return h + '</table>';
}

function bodyHTML(){
  return `<div class="rg-ctl"><div class="seg sm"><button data-view="end" class="${view === 'end' ? 'on' : ''}">Endings</button><button data-view="full" class="${view === 'full' ? 'on' : ''}">Full words</button></div>
    <button class="rg-test${testing ? ' on' : ''}" id="rg_test">${ic('check')} ${testing ? 'Testing · Show all' : 'Test me'}</button></div>
    <div class="rg-jump">${TENSES.map(t => `<button data-jump="${t}">${LABEL[t]}</button>`).join('')}</div>
    ${view === 'end' && !testing ? '<p class="fn"><span class="shk"></span> one box across two or three columns = the same ending for those groups</p>' : ''}
    <div class="rg-two"><div>${tableHTML(TENSES.slice(0, 3))}</div><div>${tableHTML(TENSES.slice(3))}</div></div>`;
}

/** Open the ready-reckoner in the app's sheet. openSheet(html) is the app's sheet opener. */
export function openRegular(openSheet){
  revealed = new Set(); testing = false;
  openSheet(`<div class="head"><h3>Regular endings</h3><button class="ib" data-close aria-label="Close">${ic('x')}</button></div><div id="rg">${bodyHTML()}</div>`);
  document.getElementById('sh').classList.add('wide');      // on a big screen it opens wider than the app column
  wire();
}
function rerender(){ const el = document.getElementById('rg'); if(!el) return; el.innerHTML = bodyHTML(); wire(); }
function wire(){
  const el = document.getElementById('rg'); if(!el) return;
  el.querySelectorAll('[data-view]').forEach(b => b.onclick = () => { view = b.dataset.view; rerender(); });
  el.querySelector('#rg_test').onclick = () => { testing = !testing; revealed = new Set(); rerender(); };
  el.querySelectorAll('[data-rv]').forEach(b => b.onclick = () => { revealed.add(b.dataset.rv); rerender(); });
  el.querySelectorAll('[data-jump]').forEach(b => b.onclick = () => document.getElementById('rg-' + b.dataset.jump)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
}
