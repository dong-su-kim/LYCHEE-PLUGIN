// 게임팩 제작 웹사이트 — pack.json을 화면에서 만들고, 엔진(gamepack/engine.js)으로 검사·시험하고, 플러그인 폴더로 내려받습니다.
// 서버가 없습니다. 작업은 이 브라우저(localStorage)에만 저장됩니다.
import * as E from '../gamepack/engine.js';
import { buildFiles, testEnv, walk } from '../gamepack/kit.js';
import { zip } from './zip.js';
import * as M from './model.js';

const $ = s => document.querySelector(s);
/** 요소 만들기. 글은 모두 textContent로 들어갑니다 */
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'on') Object.entries(v).forEach(([t, f]) => el.addEventListener(t, f));
    else if (k === 'cls') el.className = v;
    else if (k in el && !k.includes('-') && k !== 'list') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(3).filter(x => x != null && x !== false));
  return el;
}
const ICON = {
  up: 'M6 14l6-6 6 6', down: 'M6 10l6 6 6-6', copy: 'M9 9h10v11H9zM5 15V4h10', del: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13', x: 'M6 6l12 12M18 6L6 18',
  undo: 'M8 5L4 9l4 4M4 9h10a5 5 0 010 10h-3', redo: 'M16 5l4 4-4 4M20 9H10a5 5 0 000 10h3', again: 'M19 12a7 7 0 11-2-5M17 3v4h-4', plus: 'M12 5v14M5 12h14', minus: 'M5 12h14',
};
function ico(name, label, onclick, props) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(s.namespaceURI, 'path'); p.setAttribute('d', ICON[name]); s.append(p);
  return h('button', { type: 'button', cls: 'ico' + (name === 'del' ? ' danger' : ''), title: label, 'aria-label': label, on: { click: onclick }, ...props }, s);
}
const btn = (text, onclick, cls = 'btn', props) => h('button', { type: 'button', cls, on: { click: onclick }, ...props }, text);

// ───── 저장 ─────
const KEY = 'gpmaker:';
const store = {
  ok: true,
  get(k) { try { return JSON.parse(localStorage.getItem(KEY + k)); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(KEY + k, JSON.stringify(v)); return true; } catch (e) { if (this.ok) { this.ok = false; toast('이 브라우저에 저장할 수 없습니다. pack.json으로 내려받아 보관하세요.'); } return false; } },
  del(k) { try { localStorage.removeItem(KEY + k); } catch (e) { /* 저장소 없음 */ } },
};
let PARTS = null;   // 엔진·틀 파일 내용
let pack = null;    // 지금 고치는 게임팩
let clean = null;   // tidy(pack): 검사·시험·내려받기용
let report = { errors: [], warnings: [], stats: {} };
let key = '';       // 작업 이름표
const ui = { view: 'scenes', scene: '', zoom: 1 };
const past = [], future = [];
let mark = '', markAt = 0;

const list = () => (store.get('list') || []).filter(x => x && x.key);
function persist() {
  const l = list().filter(x => x.key !== key);
  l.unshift({ key, name: pack.name, scenes: Object.keys(pack.scenes).length, at: Date.now() });
  if (store.set('p:' + key, pack)) store.set('list', l);
  store.set('last', key);
}
function openPack(p, k) {
  pack = p; key = k || Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  past.length = future.length = 0; mark = '';
  ui.scene = pack.scenes[pack.start] ? pack.start : Object.keys(pack.scenes)[0] || '';
  persist(); refresh(); resetPlay(); render();
}
/** 고치기: name이 같으면(같은 칸에 이어 쓰면) 되돌리기 한 번으로 묶습니다 */
function change(fn, name = '') {
  const now = Date.now();
  if (!name || name !== mark || now - markAt > 1500) { past.push(JSON.stringify(pack)); if (past.length > 200) past.shift(); }
  mark = name; markAt = now; future.length = 0;
  fn();
  persist(); refresh(); drawTop(); drawTabs();
}
const redo = fn => { change(fn); render(); }; // 고치고 화면을 다시 그림
function step(from, to) {
  if (!from.length) return;
  to.push(JSON.stringify(pack));
  pack = JSON.parse(from.pop()); mark = '';
  if (!pack.scenes[ui.scene]) ui.scene = Object.keys(pack.scenes)[0] || '';
  persist(); refresh(); render();
}
const undo = () => step(past, future), again = () => step(future, past);
function refresh() { clean = M.tidy(pack); report = M.check(clean); }

let toastTimer = 0;
function toast(text, act, label = '되돌리기') {
  clearTimeout(toastTimer);
  $('#toast').replaceChildren(h('div', null, M.josa(text), act && btn(label, () => { $('#toast').replaceChildren(); act(); }, '')));
  toastTimer = setTimeout(() => $('#toast').replaceChildren(), 5000);
}

// ───── 틀 ─────
const VIEWS = [['info', '기본 정보'], ['vars', '값·규칙'], ['scenes', '장면'], ['map', '흐름도'], ['check', '검사'], ['play', '놀아 보기']];
function go(view, scene, choice) {
  ui.view = view;
  if (scene) ui.scene = scene;
  render(true);
  const el = choice != null && document.getElementById('c' + choice);
  if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); }
}
function drawTop() {
  $('#top').replaceChildren(
    h('button', { type: 'button', cls: 'name', title: '작업 목록', on: { click: projects } }, h('b', null, pack.name || '이름 없는 게임팩'), h('small', null, store.ok ? '게임팩 제작 · 작업 목록 열기' : '저장되지 않음')),
    ico('undo', '되돌리기', undo, { disabled: !past.length }), ico('redo', '다시 하기', again, { disabled: !future.length }),
    btn('내려받기', exportBox, 'btn main'));
}
function drawTabs() {
  const n = { scenes: Object.keys(pack.scenes).length, check: report.errors.length || report.warnings.length };
  $('#tabs').replaceChildren(...VIEWS.map(([id, name]) => h('button', { type: 'button', cls: id === 'play' ? 'only-narrow' : '', 'aria-current': ui.view === id ? 'page' : null, on: { click: () => go(id) } }, name, n[id] ? h('span', { cls: 'n' + (id === 'check' && report.errors.length ? ' bad' : '') }, n[id]) : null)));
  const tabs = $('#tabs'), cur = tabs.querySelector('[aria-current]');
  if (cur && tabs.scrollWidth > tabs.clientWidth) tabs.scrollLeft = cur.offsetLeft - tabs.clientWidth / 2;
}
const wideNow = () => matchMedia('(min-width: 1100px)').matches;
/** 화면 다시 그리기. 스크롤 자리와 누르던 단추를 되살립니다 */
function render(fresh) {
  const main = $('#main');
  const area = () => main.querySelector('.edit, .pan') || main;
  const items = () => [...main.querySelectorAll('button, input, select, textarea')];
  const top = area().scrollTop, left = area().scrollLeft, side = main.querySelector('.side ol'), sideTop = side ? side.scrollTop : 0;
  const all = items(), at = all.indexOf(document.activeElement), old = all[at];
  document.body.classList.toggle('v-play', ui.view === 'play');
  drawTop(); drawTabs();
  const view = ui.view === 'play' ? (wideNow() ? 'scenes' : '') : ui.view;
  main.replaceChildren(...(view ? [{ info, vars, scenes, map: mapView, check: checkView }[view]()] : []));
  const s2 = main.querySelector('.side ol');
  if (s2) { s2.scrollTop = sideTop; const c = s2.querySelector('[aria-current=true]'); if (c) c.scrollIntoView({ block: 'nearest' }); }
  if (fresh !== true) {
    area().scrollTop = top; area().scrollLeft = left;
    const el = items()[at];
    if (old && el && el.tagName === old.tagName && el.title === old.title) el.focus({ preventScroll: true });
  }
}

// ───── 칸 ─────
let uid = 0;
function field(label, el, { max, hint, cls = '' } = {}) {
  el.id ||= 'f' + (++uid);
  const n = max ? h('small') : null;
  const count = () => { if (n) { n.textContent = `${el.value.length}/${max}`; el.classList.toggle('over', el.value.length > max); } };
  if (max) { el.addEventListener('input', count); count(); }
  return h('label', { cls: 'f ' + cls, htmlFor: el.id }, h('span', null, label, n), el, hint && h('small', { cls: 'hint' }, hint));
}
/** o[k]에 이어진 글 칸 */
function input(o, k, { tag = 'input', num, after, ...props } = {}) {
  const name = 'i' + (++uid);
  return h(tag, { value: o[k] ?? '', ...(num ? { type: 'number', step: 1 } : { autocomplete: 'off' }), ...props, on: { input: e => {
    const raw = e.target.value;
    change(() => { if (num) { if (raw === '') delete o[k]; else o[k] = Math.trunc(Number(raw)); } else o[k] = raw; }, name);
    if (after) after();
  } } });
}
const select = (value, options, onchange, props) => h('select', { ...props, on: { change: e => onchange(e.target.value) } },
  options.map(([v, t]) => h('option', { value: v, selected: v === value }, t)));
const tick = (label, on, set) => h('label', { cls: 'tick' }, h('input', { type: 'checkbox', checked: on, on: { change: e => set(e.target.checked) } }), label);
const varName = v => v.label || v.id;
const varOptions = cur => { const o = pack.vars.map(v => [v.id, varName(v)]); if (cur && !o.some(x => x[0] === cur)) o.push([cur, `${cur} (없음)`]); return o; };
const sceneName = id => (pack.scenes[id] && pack.scenes[id].title) || id;
const needVars = () => { if (pack.vars.length) return false; toast('값이 없습니다. 값을 먼저 만듭니다.', () => go('vars'), '값 만들기'); return true; };

/** 장면 고르기. set(장면 id | '' | null) — null은 머묾 */
function scenePick(value, set, { stay, label = '갈 장면' } = {}) {
  const STAY = '\u0001', NEW = '\u0002';
  const opts = [['', '장면 고르기'], ...(stay ? [[STAY, '이 장면에 머묾']] : []), ...Object.keys(pack.scenes).map(id => [id, sceneName(id)]), [NEW, '＋ 새 장면']];
  if (value && !pack.scenes[value]) opts.splice(1, 0, [value, `${value} (없음)`]);
  const el = select(value == null ? STAY : value, opts, v => redo(() => {
    if (v !== NEW) { set(v === STAY ? null : v); return; }
    const id = addScene(); set(id); toast(`${sceneName(id)}을(를) 만들었습니다.`, () => go('scenes', id), '열기');
  }), { 'aria-label': label });
  return [el, value && pack.scenes[value] && value !== ui.scene ? btn('열기', () => go('scenes', value), 'link') : null];
}
function addScene() {
  const id = M.freeId(Object.keys(pack.scenes), 's');
  pack.scenes[id] = { title: '장면 ' + (Object.keys(pack.scenes).length + 1), text: '', choices: [newChoice()] };
  return id;
}
const newChoice = () => ({ label: '', go: '' });

/** 조건 칸: 값·비교·숫자로 고르거나 식으로 씁니다 */
function cond(o, k = 'if', { need, label = '조건' } = {}) {
  const box = h('div', { cls: 'sub' });
  let raw = false;
  const draw = () => {
    const src = o[k];
    const c = src ? M.simpleCond(src) : null;
    if (!src && !raw) {
      box.replaceChildren(h('div', { cls: 'tools' }, btn(`＋ ${label}`, () => { if (needVars()) return; change(() => { o[k] = `${pack.vars[0].id} >= 1`; }); draw(); }, 'add')));
      return;
    }
    const clear = () => { raw = false; change(() => { if (need) o[k] = ''; else delete o[k]; }); draw(); };
    if (raw || !c) {
      const err = h('p', { cls: 'err' });
      const test = () => { let m = ''; try { if (o[k]) E.parseExpr(o[k]); } catch (e) { m = e.message; } err.textContent = m; err.hidden = !m; };
      box.replaceChildren(h('b', null, label), h('div', { cls: 'row' }, input(o, k, { after: test, 'aria-label': label + ' 식' }), ico('x', label + ' 지우기', clear)), err,
        h('p', { cls: 'hint' }, '값 id: ' + (pack.vars.map(v => (v.label ? `${v.id}(${v.label})` : v.id)).join(', ') || '없음') + ' · && 그리고, || 또는'),
        h('div', { cls: 'tools' }, btn('골라 쓰기', () => { if (o[k] && !M.simpleCond(o[k])) { toast('이 식은 골라 쓰기로 바꿀 수 없습니다.'); return; } raw = false; draw(); }, 'link')));
      test();
      return;
    }
    const put = (name = '') => change(() => { o[k] = M.condText(c); }, name);
    box.replaceChildren(h('b', null, label), h('div', { cls: 'rows' }, c.rows.map((r, i) => h('div', { cls: 'row' },
      select(r.v, varOptions(r.v), v => { r.v = v; put(); }, { 'aria-label': '값' }),
      h('input', { type: 'number', cls: 'num', value: r.n, 'aria-label': '숫자', on: { input: e => { r.n = Math.trunc(Number(e.target.value)) || 0; put('n' + i + k); } } }),
      select(r.op, M.OPS, v => { r.op = v; put(); }, { cls: 'op', 'aria-label': '비교' }),
      ico('x', '조건 지우기', () => { if (c.rows.length === 1) { clear(); return; } c.rows.splice(i, 1); put(); draw(); })))),
    h('div', { cls: 'tools' }, c.rows.length > 1 && select(c.join, [['&&', '모두 맞을 때'], ['||', '하나라도 맞을 때']], v => { c.join = v; put(); }, { 'aria-label': '조건 묶기', style: 'width:auto' }),
      btn('＋ 조건 더하기', () => { c.rows.push({ v: pack.vars[0] ? pack.vars[0].id : c.rows[0].v, op: '>=', n: 1 }); put(); draw(); }, 'add'), btn('식으로 쓰기', () => { raw = true; draw(); }, 'link')));
  };
  draw();
  return box;
}

/** 값 바꾸기 칸 */
function setter(o, label = '값 바꾸기') {
  const box = h('div', { cls: 'sub' });
  const split = v => { const m = /^\s*([+\-=])\s*([^]*)$/.exec(String(v)); return typeof v === 'string' && m ? { op: m[1], x: m[2] } : { op: '=', x: String(v) }; };
  const draw = () => {
    const rows = Object.entries(o.set || {}).map(([id, v]) => ({ id, ...split(v) }));
    const put = (name = '') => change(() => { if (rows.length) o.set = Object.fromEntries(rows.map(r => [r.id, r.op + r.x])); else delete o.set; }, name);
    const free = pack.vars.filter(v => !rows.some(r => r.id === v.id));
    const add = btn(`＋ ${label}`, () => { if (needVars()) return; if (!free.length) { toast('모든 값을 이미 쓰고 있습니다.'); return; } rows.push({ id: free[0].id, op: '+', x: '1' }); put(); draw(); }, 'add');
    if (!rows.length) { box.replaceChildren(h('div', { cls: 'tools' }, add)); return; }
    box.replaceChildren(h('b', null, label), h('div', { cls: 'rows' }, rows.map(r => h('div', { cls: 'row' },
      select(r.id, varOptions(r.id).filter(([id]) => id === r.id || !rows.some(x => x.id === id)), v => { r.id = v; put(); draw(); }, { 'aria-label': '값' }),
      select(r.op, [['+', '더하기'], ['-', '빼기'], ['=', '정하기']], v => { r.op = v; put(); }, { cls: 'op', 'aria-label': '방법' }),
      h('input', { cls: 'num', value: r.x, autocomplete: 'off', title: '숫자, 주사위(1d4), 식(hp + 1)', 'aria-label': '숫자나 주사위', on: { input: e => { r.x = e.target.value; put('s' + r.id); } } }),
      ico('x', '값 바꾸기 지우기', () => { rows.splice(rows.indexOf(r), 1); put(); draw(); })))),
    h('div', { cls: 'tools' }, free.length > 0 && add, h('span', { cls: 'hint' }, '숫자, 주사위(1d4), 식을 씁니다.')));
  };
  draw();
  return box;
}

/** 글 칸: 조건이 붙은 글 여러 개 */
function texts(o, label, { optional } = {}) {
  const box = h('div', { cls: 'sub' });
  const draw = () => {
    const src = o.text;
    if (optional && src == null) { box.replaceChildren(h('div', { cls: 'tools' }, btn(`＋ ${label}`, () => { change(() => { o.text = ''; }); draw(); const t = box.querySelector('textarea'); if (t) t.focus(); }, 'add'))); return; }
    const blocks = (Array.isArray(src) ? src : [src ?? '']).map(b => (b && typeof b === 'object' ? { if: b.if, text: String(b.text ?? '') } : { text: String(b ?? '') }));
    if (!blocks.length) blocks.push({ text: '' });
    const count = h('small');
    const put = (name = '') => change(() => { sync(); }, name);
    const sync = () => {
      o.text = blocks.length === 1 && blocks[0].if === undefined ? blocks[0].text : blocks.map(b => (b.if === undefined ? b.text : { if: b.if, text: b.text }));
      const n = blocks.reduce((s, b) => s + b.text.length + 1, -1);
      count.textContent = `${n}/${E.LIM.text}`; count.className = n > E.LIM.text ? 'err' : '';
    };
    sync();
    const FILL = [['', '{ } 넣기'], ['{who}', '고른 사람'], ['{roll}', '판정의 합'], ['{turn}', '선택 횟수'], ['{tag}', '태그'], ...pack.vars.map(v => [`{${v.id}}`, '값: ' + varName(v)])];
    box.replaceChildren(h('b', { style: 'display:flex;justify-content:space-between' }, label, count), ...blocks.map((b, i) => {
      const area = h('textarea', { value: b.text, rows: 3, 'aria-label': label + (blocks.length > 1 ? ' ' + (i + 1) : ''), on: { input: e => { b.text = e.target.value; put('t' + i + label); } } });
      const fill = select('', FILL, v => { area.setRangeText(v, area.selectionStart, area.selectionEnd, 'end'); area.dispatchEvent(new Event('input')); fill.value = ''; area.focus(); }, { 'aria-label': '글에 채울 것 넣기' });
      // 조건 칸은 b.if를 고치므로, 고칠 때마다 원래 자리에도 씁니다
      const guard = { get if() { return b.if; }, set if(v) { b.if = v; sync(); }, };
      const c = cond(new Proxy(guard, { deleteProperty: () => { b.if = undefined; sync(); return true; } }), 'if', { label: '보일 조건' });
      return h('div', { cls: 'block' }, area, c, h('div', { cls: 'tools' }, fill,
        blocks.length > 1 && [ico('up', '글 위로', () => { blocks.splice(i - 1, 0, blocks.splice(i, 1)[0]); put(); draw(); }, { disabled: !i }), ico('del', '글 지우기', () => { blocks.splice(i, 1); put(); draw(); })],
        i === blocks.length - 1 && btn('＋ 글 더하기', () => { blocks.push({ text: '' }); put(); draw(); }, 'add'),
        optional && blocks.length === 1 && btn(`${label} 지우기`, () => { change(() => { delete o.text; }); draw(); }, 'link')));
    }));
  };
  draw();
  return box;
}

/** 결과 칸: 갈 장면·값 바꾸기·결과 글. 언제나 { go, set, text }로 두고 내보낼 때 줄입니다 */
function result(o, k, name, { same } = {}) {
  if (same && o[k] == null) return h('div', { cls: 'res' }, h('div', { cls: 'res-top' }, h('b', null, name), h('span', { cls: 'hint' }, same), btn('따로 정하기', () => redo(() => { o[k] = { go: '' }; }), 'add')));
  if (typeof o[k] === 'string' || o[k] == null) o[k] = { go: o[k] ?? '' };
  const r = o[k];
  return h('div', { cls: 'res' }, h('div', { cls: 'res-top' }, h('b', null, name), scenePick(r.go, v => { if (v === null) delete r.go; else r.go = v; }, { stay: true, label: name + ': 갈 장면' }),
    same && btn('지우기', () => redo(() => { delete o[k]; }), 'link')), setter(r), texts(r, '결과 글', { optional: true }));
}

// ───── 장면 ─────
function scenes() {
  const ids = Object.keys(pack.scenes);
  const bad = new Set(report.errors.map(e => e.go.scene).filter(Boolean));
  const add = () => redo(() => { ui.scene = addScene(); });
  let q = ui.q || '';
  const ol = h('ol');
  const drawList = () => ol.replaceChildren(...ids.filter(id => !q || (sceneName(id) + id).includes(q)).map(id => h('li', null, h('button', { type: 'button', 'aria-current': id === ui.scene ? 'true' : null, on: { click: () => go('scenes', id) } },
    h('span', null, sceneName(id)), id === pack.start && h('b', { cls: 'tag' }, '시작'), pack.scenes[id].end != null && h('b', { cls: 'tag' }, '결말'), bad.has(id) && h('b', { cls: 'tag bad', title: '오류가 있습니다' }, '!')))));
  drawList();
  return h('div', { cls: 'scenes' },
    h('div', { cls: 'side' }, h('div', { cls: 'top' }, btn('＋ 장면', add), ids.length > 10 && h('input', { type: 'search', value: q, 'aria-label': '장면 찾기', placeholder: '장면 찾기', on: { input: e => { q = ui.q = e.target.value.trim(); drawList(); } } })), ol),
    h('div', { cls: 'pick' }, select(ui.scene, ids.map(id => [id, sceneName(id) + (id === pack.start ? ' · 시작' : '') + (pack.scenes[id].end != null ? ' · 결말' : '') + (bad.has(id) ? ' · 오류' : '')]), v => go('scenes', v), { 'aria-label': '장면' }), btn('＋ 장면', add)),
    h('div', { cls: 'edit' }, pack.scenes[ui.scene] ? sceneEdit(ui.scene) : h('div', { cls: 'page' }, h('p', { cls: 'hint' }, '장면이 없습니다.'))));
}
const stash = new WeakMap(); // 종류를 바꿨다가 되돌아올 때 선택지를 되살림
function sceneEdit(id) {
  const s = pack.scenes[id];
  const ids = Object.keys(pack.scenes), at = ids.indexOf(id);
  const kind = s.end != null ? 'end' : s.next != null ? 'next' : 'choices';
  const move = d => redo(() => { ids.splice(at + d, 0, ids.splice(at, 1)[0]); pack.scenes = Object.fromEntries(ids.map(x => [x, pack.scenes[x]])); });
  const setKind = k => { if (k === kind) return; redo(() => {
    if (s.choices) stash.set(s, s.choices);
    delete s.end; delete s.next; delete s.choices;
    if (k === 'end') s.end = s.title || '결말'; else if (k === 'next') s.next = ''; else s.choices = stash.get(s) || [newChoice()];
  }); };
  const from = [...new Set(E.sceneMap(clean).filter(x => x.to.some(t => t.to === id)).map(x => x.id))];
  const byRule = pack.rules.some(r => r.go === id);
  const title = input(s, 'title');
  title.addEventListener('change', () => render());
  return h('div', { cls: 'page' },
    h('div', { cls: 'lead' }, h('h2', null, sceneName(id)), id !== pack.start && btn('첫 장면으로', () => redo(() => { pack.start = id; })),
      h('div', null, ico('up', '장면 위로', () => move(-1), { disabled: !at }), ico('down', '장면 아래로', () => move(1), { disabled: at === ids.length - 1 }),
        ico('copy', '장면 복제', () => redo(() => { const n = M.freeId(ids, 's'); const c = JSON.parse(JSON.stringify(s)); c.title = (c.title || id) + ' 사본'; pack.scenes[n] = c; ui.scene = n; })),
        ico('del', '장면 지우기', () => { redo(() => { M.removeScene(pack, id); ui.scene = ids[at + 1] || ids[at - 1] || ''; }); toast('장면을 지웠습니다.', undo); }))),
    h('div', { cls: 'card' },
      h('div', { cls: 'grid' }, field('제목', title, { max: E.LIM.title }), field('장면 id', idInput(id, E.SCENE_RE, x => x in pack.scenes, x => { M.renameScene(pack, id, x); ui.scene = x; }), { hint: '영문 소문자·숫자·_·-' })),
      texts(s, '글'), setter(s, '들어올 때 값 바꾸기'),
      (from.length || byRule || id === pack.start) ? h('div', { cls: 'sub' }, h('b', null, '들어오는 곳'), h('div', { cls: 'chips' }, id === pack.start && h('span', { cls: 'tag' }, '시작'), from.map(x => btn(sceneName(x), () => go('scenes', x), '')), byRule && btn('규칙', () => go('vars'), ''))) : h('p', { cls: 'hint' }, '이 장면으로 오는 길이 없습니다.')),
    h('div', { cls: 'lead' }, h('h3', null, '다음'), h('div', { cls: 'seg' }, [['choices', '선택지'], ['next', '바로 이어짐'], ['end', '결말']].map(([k, t]) => btn(t, () => setKind(k), '', { 'aria-pressed': String(k === kind) })))),
    kind === 'end' && h('div', { cls: 'card' }, field('결말 이름', input(s, 'end', { value: s.end === true ? '끝' : s.end }), { max: E.LIM.title })),
    kind === 'next' && h('div', { cls: 'card' }, h('div', { cls: 'sub' }, h('b', null, '이어질 장면'), h('div', { cls: 'row' }, scenePick(s.next, v => { s.next = v; })))),
    kind === 'choices' && [(s.choices || []).map((c, i) => choiceCard(s.choices, c, i)), (s.choices || []).length < E.LIM.choices && h('div', { cls: 'tools' }, btn('＋ 선택지', () => redo(() => { (s.choices ||= []).push(newChoice()); })))]);
}
function idInput(id, re, used, rename) {
  const el = h('input', { value: id, autocomplete: 'off', autocapitalize: 'none', spellcheck: false, on: { change: () => {
    const x = el.value.trim();
    if (x === id) return;
    if (!re.test(x)) toast(`id ‘${x}’은(는) 쓸 수 없습니다. 영문 소문자와 숫자를 씁니다.`);
    else if (used(x)) toast(`id ‘${x}’이(가) 이미 있습니다.`);
    else { redo(() => rename(x)); return; }
    el.value = id;
  } } });
  return el;
}
function choiceCard(all, c, i) {
  const kind = !c.check ? 'go' : c.check.bands ? 'bands' : 'check';
  const swap = d => redo(() => { all.splice(i + d, 0, all.splice(i, 1)[0]); });
  const obj = r => (typeof r === 'string' ? { go: r } : r || { go: '' });
  const setKind = k => { if (k === kind) return; redo(() => {
    const good = kind === 'go' ? c.go : kind === 'check' ? c.success : (({ go: g, set, text }) => ({ ...(g != null && { go: g }), ...(set && { set }), ...(text && { text }) }))(c.check.bands[0] || { go: '' });
    const keep = c.check ? { label: c.check.label, dice: c.check.dice } : {};
    ['go', 'check', 'critical', 'success', 'fail', 'fumble'].forEach(x => delete c[x]);
    if (k === 'go') c.go = obj(good);
    else if (k === 'check') { c.check = { ...keep, target: 50 }; c.success = obj(good); c.fail = { go: '' }; } else c.check = { ...keep, bands: [{ min: 50, label: '구간 1', ...obj(good) }, { label: '나머지', go: '' }] };
  }); };
  return h('section', { cls: 'choice', id: 'c' + i, 'aria-label': '선택지 ' + (i + 1) },
    h('div', { cls: 'head' }, h('i', null, i + 1), input(c, 'label', { maxLength: E.LIM.label, 'aria-label': '선택지 글', placeholder: '선택지 글' }),
      ico('up', '선택지 위로', () => swap(-1), { disabled: !i }), ico('down', '선택지 아래로', () => swap(1), { disabled: i === all.length - 1 }),
      ico('copy', '선택지 복제', () => redo(() => { all.splice(i + 1, 0, JSON.parse(JSON.stringify(c))); }), { disabled: all.length >= E.LIM.choices }),
      ico('del', '선택지 지우기', () => { redo(() => { all.splice(i, 1); }); toast('선택지를 지웠습니다.', undo); })),
    h('div', { cls: 'body' },
      h('div', { cls: 'tools' }, h('div', { cls: 'seg' }, [['go', '이동'], ['check', '판정'], ['bands', '구간 판정']].map(([k, t]) => btn(t, () => setKind(k), '', { 'aria-pressed': String(k === kind) }))),
        tick('한 번만 고르기', !!c.once, v => change(() => { c.once = v; }))),
      cond(c, 'if', { label: '보일 조건' }), setter(c, '고를 때 값 바꾸기'),
      kind === 'go' ? result(c, 'go', '결과') : checkEdit(c, kind)));
}
function checkEdit(c, kind) {
  const k = c.check;
  const bar = h('div', { cls: 'sub' });
  let timer = 0;
  const draw = () => {
    const o = M.odds(clean, { check: k });
    const color = (x, i) => (kind === 'bands' ? `color-mix(in srgb, #4a3f9c ${100 - i * 100 / (k.bands.length + 1)}%, #8a879c)` : { critical: '#1d6145', success: '#2c7a56', fail: '#b4233c', fumble: '#7d1527' }[x.kind]);
    const pct = x => (x.share < 0.01 ? '1% 미만' : Math.round(x.share * 100) + '%');
    bar.replaceChildren(...(o ? [h('b', null, '처음 값일 때 확률: ' + o.map(x => `${x.name} 약 ${pct(x)}`).join(' · ')), h('div', { cls: 'odds', 'aria-hidden': 'true' }, o.map((x, i) => h('i', { style: `width:${x.share * 100}%;background:${color(x, i)}` }, x.share > 0.12 ? x.name : '')))] : [h('p', { cls: 'err' }, '주사위나 목표값 식을 읽을 수 없습니다.')]));
  };
  const later = () => { clearTimeout(timer); timer = setTimeout(draw, 250); };
  const inp = (o, key, props) => input(o, key, { after: later, ...props });
  draw();
  const base = [field('판정 이름', inp(k, 'label', { maxLength: 12 })), field('주사위', inp(k, 'dice', { placeholder: pack.dice || '1d100' }), { hint: '예: 2d6 + bonus' })];
  if (kind === 'bands') return h('div', { cls: 'sub', style: 'gap:10px' }, h('div', { cls: 'grid s' }, base), bar,
    k.bands.map((b, i) => {
      const last = i === k.bands.length - 1;
      return h('div', { cls: 'res' }, h('div', { cls: 'grid s' }, last && b.min == null ? h('p', { cls: 'hint', style: 'align-self:center' }, '나머지 모두') : field('이 값 이상', inp(b, 'min', { num: true })), field('구간 이름', inp(b, 'label', { maxLength: 20 }))),
        h('div', { cls: 'res-top' }, scenePick(b.go, v => { if (v === null) delete b.go; else b.go = v; }, { stay: true, label: `구간 ${i + 1}: 갈 장면` }), !last && k.bands.length > 1 && btn('구간 지우기', () => redo(() => { k.bands.splice(i, 1); }), 'link')), setter(b), texts(b, '결과 글', { optional: true }));
    }),
    k.bands.length < E.LIM.bands && h('div', { cls: 'tools' }, btn('＋ 구간', () => redo(() => { const n = k.bands.length - 1; const min = n > 0 && k.bands[n - 1].min != null ? k.bands[n - 1].min - 1 : 1; k.bands.splice(Math.max(n, 0), 0, { min, label: `구간 ${n + 1}`, go: '' }); }), 'add'), h('span', { cls: 'hint' }, '위에서부터 처음 맞는 구간을 씁니다. 큰 값부터 둡니다.')));
  const over = k.rule === 'over';
  const target = inp(k, 'target');
  // 숫자만 쓴 목표값은 숫자로 둡니다
  target.addEventListener('input', () => { if (/^\d+$/.test(k.target)) { k.target = Number(k.target); persist(); refresh(); } });
  return h('div', { cls: 'sub', style: 'gap:10px' },
    h('div', { cls: 'grid s' }, base, field('성공 기준', select(over ? 'over' : 'under', [['under', '목표값 이하'], ['over', '목표값 이상']], v => redo(() => { k.rule = v; }))), field('목표값', target, { hint: '숫자나 식' }),
      field(`대성공 눈(${over ? '이상' : '이하'})`, inp(k, 'critical', { num: true })), field(`대실패 눈(${over ? '이하' : '이상'})`, inp(k, 'fumble', { num: true }))),
    bar, (k.critical != null || c.critical != null) && result(c, 'critical', '대성공', { same: '성공과 같음' }), result(c, 'success', '성공'), result(c, 'fail', '실패'), (k.fumble != null || c.fumble != null) && result(c, 'fumble', '대실패', { same: '실패와 같음' }),
    (k.critical == null && c.critical == null) || (k.fumble == null && c.fumble == null) ? h('div', { cls: 'tools' }, k.critical == null && c.critical == null && btn('＋ 대성공', () => redo(() => { k.critical = over ? 20 : 5; }), 'add'), k.fumble == null && c.fumble == null && btn('＋ 대실패', () => redo(() => { k.fumble = over ? 1 : 96; }), 'add')) : null);
}

// ───── 기본 정보 ─────
function info() {
  const f = (k, label, o = {}, p = {}) => field(label, input(pack, k, p), o);
  return h('div', { cls: 'page' }, h('h2', null, '기본 정보'),
    h('div', { cls: 'card grid' }, f('name', '이름', { max: 40 }), f('tag', '태그', { max: 6, hint: '명령 머리말입니다. [태그 시작], [태그 1]처럼 씁니다.' }),
      f('id', 'id', { max: 40, hint: '플러그인 폴더 이름입니다. gp-로 시작하는 영문 소문자·숫자·-를 씁니다. 설치한 뒤에는 바꾸지 않습니다.' }, { autocapitalize: 'none', spellcheck: false }), f('version', '버전', { max: 20, hint: '고쳐서 다시 올릴 때마다 올립니다.' }),
      f('author', '만든 사람', { max: 40 }), f('dice', '기본 주사위', { hint: '비워 두면 1d100입니다.' }, { placeholder: '1d100' }), f('players', '인원', { max: 20 }), f('time', '걸리는 시간', { max: 20 }),
      f('description', '설명', { max: 200, cls: 'wide', hint: '플러그인 목록에 보입니다.' }, { tag: 'textarea' }), f('intro', '소개', { max: 1500, cls: 'wide', hint: '게임 화면에 보입니다. 줄을 바꾸면 문단이 나뉩니다.' }, { tag: 'textarea' }), f('homepage', '설명 페이지 주소', { cls: 'wide', hint: 'https://로 시작합니다. 비워 둘 수 있습니다.' })));
}

// ───── 값·규칙 ─────
function vars() {
  const swap = (a, i, d) => redo(() => { a.splice(i + d, 0, a.splice(i, 1)[0]); });
  const label = v => { const el = input(v, 'label', { maxLength: 12, placeholder: v.id }); el.addEventListener('change', () => render()); return el; };
  // 값을 바꾸는 칸이 빈 turn을 만들지 않도록, 쓸 때만 붙입니다
  const turn = { get set() { return pack.turn && pack.turn.set; }, set set(x) { pack.turn = { set: x }; } };
  return h('div', { cls: 'page' },
    h('div', { cls: 'lead' }, h('h2', null, '값'), pack.vars.length < E.LIM.vars && btn('＋ 값', () => redo(() => { const id = M.freeId(pack.vars.map(v => v.id), 'v'); pack.vars.push({ id, label: '값 ' + (pack.vars.length + 1), start: 0, min: 0 }); }))),
    h('p', { cls: 'hint' }, '체력, 자원, 표시처럼 게임 중에 바뀌는 숫자입니다. 조건·판정·글에서 씁니다.'),
    pack.vars.map((v, i) => h('div', { cls: 'card' },
      h('div', { cls: 'grid s' }, field('이름', label(v)), field('id', idInput(v.id, /^(?!d\d+$)[a-z][a-z0-9_]{0,19}$/, x => ['who', 'roll', 'tag', 'turn'].includes(x) || pack.vars.some(y => y.id === x), x => M.renameVar(pack, v.id, x))),
        field('처음 값', input(v, 'start', { num: true })), field('최솟값', input(v, 'min', { num: true })), field('최댓값', input(v, 'max', { num: true }))),
      h('div', { cls: 'tools' }, tick('값 줄에 보이기', !!v.label && v.show !== false, on => redo(() => { v.show = on; if (on && !v.label) v.label = v.id.slice(0, 12); })), tick('최댓값 함께 보이기', v.showMax !== false, on => change(() => { v.showMax = on; })),
        h('span', { style: 'flex:1' }), ico('up', '값 위로', () => swap(pack.vars, i, -1), { disabled: !i }), ico('down', '값 아래로', () => swap(pack.vars, i, 1), { disabled: i === pack.vars.length - 1 }), ico('del', '값 지우기', () => { redo(() => { pack.vars.splice(i, 1); }); toast('값을 지웠습니다.', undo); })))),
    h('h2', null, '매 턴'), h('p', { cls: 'hint' }, '선택지를 고를 때마다 바꿀 값입니다.'),
    h('div', { cls: 'card' }, setter(new Proxy(turn, { deleteProperty: () => { delete pack.turn; return true; } }))),
    h('div', { cls: 'lead' }, h('h2', null, '규칙'), pack.rules.length < E.LIM.rules && btn('＋ 규칙', () => { if (needVars()) return; redo(() => { pack.rules.push({ if: `${pack.vars[0].id} <= 0`, go: '' }); }); })),
    h('p', { cls: 'hint' }, '값이 바뀔 때마다 위에서부터 확인하고, 처음 맞는 규칙의 장면으로 갑니다.'),
    pack.rules.map((r, i) => h('div', { cls: 'card' }, cond(r, 'if', { need: true }), h('div', { cls: 'row' }, scenePick(r.go, v => { r.go = v; }), ico('up', '규칙 위로', () => swap(pack.rules, i, -1), { disabled: !i }), ico('down', '규칙 아래로', () => swap(pack.rules, i, 1), { disabled: i === pack.rules.length - 1 }), ico('del', '규칙 지우기', () => { redo(() => { pack.rules.splice(i, 1); }); toast('규칙을 지웠습니다.', undo); })))));
}

// ───── 흐름도 ─────
function mapView() {
  const W = 160, H = 52, GX = 84, GY = 26, P = 24;
  const m = M.layout(clean);
  const top = m.ruled.length ? H + GY : 0;
  const pos = id => { const n = m.nodes.get(id); return { x: P + n.col * (W + GX), y: P + top + n.row * (H + GY) }; };
  const width = P * 2 + m.cols * (W + GX) - GX, height = P * 2 + top + m.rows * (H + GY);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'e'); svg.setAttribute('width', width); svg.setAttribute('height', height);
  const defs = document.createElementNS(svg.namespaceURI, 'defs');
  const mk = document.createElementNS(svg.namespaceURI, 'marker');
  Object.entries({ id: 'arrow', viewBox: '0 0 8 8', refX: 7, refY: 4, markerWidth: 7, markerHeight: 7, orient: 'auto' }).forEach(([k, v]) => mk.setAttribute(k, v));
  const tip = document.createElementNS(svg.namespaceURI, 'path'); tip.setAttribute('d', 'M0 0L8 4L0 8Z'); tip.style.cssText = 'fill:context-stroke;stroke:none;opacity:1';
  mk.append(tip); defs.append(mk); svg.append(defs);
  const line = (a, b, from, to, rule) => {
    const p = document.createElementNS(svg.namespaceURI, 'path');
    let d;
    if (b.x > a.x) { const x1 = a.x + W, y1 = a.y + H / 2, x2 = b.x - 2, y2 = b.y + H / 2, k = Math.max(36, (x2 - x1) / 2); d = `M${x1} ${y1}C${x1 + k} ${y1} ${x2 - k} ${y2} ${x2} ${y2}`; } else if (b.x === a.x) { const dn = b.y > a.y, y1 = a.y + (dn ? H : 0), y2 = b.y + (dn ? -2 : H + 2), far = Math.abs(y2 - y1) > GY * 2 ? 60 : 0; d = far ? `M${a.x} ${a.y + H / 2}C${a.x - far} ${a.y + H / 2} ${b.x - far} ${b.y + H / 2} ${b.x - 2} ${b.y + H / 2}` : `M${a.x + W / 2} ${y1}L${b.x + W / 2} ${y2}`; } else { const x1 = a.x + W * .3, x2 = b.x + W * .7, y1 = a.y + H, y2 = b.y + H + 2, low = Math.max(y1, y2) + 34; d = `M${x1} ${y1}C${x1} ${low} ${x2} ${low} ${x2} ${y2}`; }
    p.setAttribute('d', d); p.setAttribute('marker-end', 'url(#arrow)'); p.dataset.a = from; p.dataset.b = to;
    if (rule) p.setAttribute('class', 'rule');
    svg.append(p);
  };
  const seen = new Set();
  m.edges.forEach(e => { const k = e.from + ' ' + e.to; if (seen.has(k) || e.from === e.to) return; seen.add(k); line(pos(e.from), pos(e.to), e.from, e.to); });
  m.ruled.forEach(g => line({ x: P, y: P }, pos(g), ' rule', g, true));
  const bad = new Set(report.errors.map(e => e.go.scene));
  const box = h('div', { cls: 'in', style: `width:${width}px;height:${height}px;zoom:${ui.zoom}` }, svg);
  const hot = id => { box.classList.toggle('hov', !!id); svg.querySelectorAll('path[data-a]').forEach(p => p.classList.toggle('on', !!id && (p.dataset.a === id || p.dataset.b === id))); };
  const node = (id, x, y, cls, name, sub, click, tipText) => h('button', { type: 'button', cls: 'node ' + cls, style: `left:${x}px;top:${y}px`, title: tipText, on: { click, pointerenter: () => hot(id), pointerleave: () => hot(''), focus: () => hot(id), blur: () => hot('') } }, h('b', null, name), h('small', null, sub));
  if (m.ruled.length) box.append(node(' rule', P, P, '', '규칙', `${pack.rules.length}개`, () => go('vars'), '값·규칙 열기'));
  m.nodes.forEach((n, id) => {
    const s = clean.scenes[id], { x, y } = pos(id), out = m.edges.filter(e => e.from === id);
    const sub = s.end ? '결말: ' + (s.end === true ? '끝' : s.end) : s.next != null ? '바로 이어짐' : `선택지 ${(s.choices || []).length}개`;
    box.append(node(id, x, y, [id === pack.start && 'start', s.end && 'end', n.lost && 'lost', bad.has(id) && 'bad'].filter(Boolean).join(' '), sceneName(id), (id === pack.start ? '시작 · ' : '') + (n.lost ? '오는 길 없음 · ' : '') + sub, () => go('scenes', id), out.map(e => `${e.how} → ${sceneName(e.to)}`).join('\n')));
  });
  const zoom = d => { ui.zoom = Math.min(1.4, Math.max(.4, Math.round((ui.zoom + d) * 10) / 10)); box.style.zoom = ui.zoom; };
  return h('div', { cls: 'map' }, h('div', { cls: 'bar' }, h('h2', { style: 'flex:1' }, '흐름도'), btn('＋ 장면', () => { change(() => { ui.scene = addScene(); }); go('scenes', ui.scene); }), ico('minus', '작게', () => zoom(-.2)), ico('plus', '크게', () => zoom(.2)), h('p', { cls: 'hint', style: 'flex-basis:100%' }, '장면을 누르면 엽니다. 점선은 규칙으로 가는 길입니다.')), h('div', { cls: 'pan' }, box));
}

// ───── 검사 ─────
function checkView() {
  const s = report.stats;
  const rows = l => h('ul', { cls: 'list' }, l.map(e => h('li', null, h('button', { type: 'button', on: { click: () => go(e.go.view, e.go.scene, e.go.choice) } }, e.text))));
  const out = h('div', { cls: 'sub', style: 'gap:10px' });
  const run = times => {
    const w = walk(clean, times, n => Math.floor(Math.random() * n));
    const pct = n => (100 * n / times).toFixed(n && n < times / 100 ? 1 : 0) + '%';
    out.replaceChildren(h('div', { cls: 'bars' }, w.ends.map(([k, n]) => h('div', null, h('span', null, k), h('i', { style: `width:${100 * n / w.ends[0][1]}%` }), h('span', null, `${n}판 ${pct(n)}`)))),
      ...[w.long && `300번 골라도 끝나지 않은 판: ${w.long}판`, ...w.stuck.map(([id, n]) => `${sceneName(id)}에서 고를 것이 없어 멈춤: ${n}번`), w.never.length && '한 번도 들르지 않은 장면: ' + w.never.map(sceneName).join(', ')].filter(Boolean).map(t => h('p', null, t)));
  };
  return h('div', { cls: 'page' }, h('h2', null, '검사'),
    h('p', { cls: 'hint' }, `장면 ${s.scenes || 0}개 · 결말 ${s.endings || 0}개 · 값 ${s.vars || 0}개`),
    h('h3', null, `오류 ${report.errors.length}`), report.errors.length ? rows(report.errors) : h('p', { cls: 'hint' }, '오류가 없습니다.'),
    h('h3', null, `경고 ${report.warnings.length}`), report.warnings.length ? rows(report.warnings) : h('p', { cls: 'hint' }, '경고가 없습니다.'),
    h('div', { cls: 'lead' }, h('h3', { style: 'flex:1' }, '자동 시험'), btn('1000판 돌리기', () => run(1000), 'btn', { disabled: !!report.errors.length })),
    h('p', { cls: 'hint' }, '선택지를 아무렇게나 골라 끝까지 진행하고, 결말이 나온 비율과 막히는 장면을 보여 줍니다.'), out);
}

// ───── 놀아 보기 ─────
const game = { log: [], session: null, back: [], n: 0 };
const rng = n => Math.floor(Math.random() * n);
function resetPlay() { Object.assign(game, { log: [], session: null, back: [], n: 0 }); drawPlay(); }
function send(cmd, p = clean) {
  if (report.errors.length) { toast('오류를 고친 뒤 할 수 있습니다.', () => go('check'), '검사 열기'); return; }
  const before = JSON.stringify(game.session);
  try {
    const r = E.play(p, JSON.parse(before), cmd, testEnv(rng, ++game.n, '플레이어'));
    if (cmd.kind === 'restart') game.log = [];
    else if (game.log.length) game.back.push([before, game.log.length]);
    if (cmd.kind === 'restart') game.back = [];
    game.session = r.session; game.log.push(r.text);
  } catch (e) { toast('진행하지 못했습니다: ' + e.message); }
  drawPlay();
}
const startAt = id => { game.session = null; send({ kind: 'restart' }, { ...clean, start: id }); if (!wideNow()) go('play'); };
/** **굵게**만 살린 글 */
const bold = s => s.split(/\*\*(.+?)\*\*/g).map((t, i) => (i % 2 ? h('b', null, t) : t));
function drawPlay() {
  const s = game.session;
  const live = s && clean.scenes[s.scene] && !s.ended ? E.choiceView(clean, s) : [];
  const body = t => (live.length ? t.split('\n').filter(l => !l.startsWith(`[${clean.tag} `)).join('\n').replace(/\n{3,}/g, '\n\n') : t);
  const log = h('div', { cls: 'log' },
    game.log.length ? game.log.map((t, i) => h('div', { cls: 'msg' + (i < game.log.length - 1 ? ' old' : '') }, bold(i === game.log.length - 1 ? body(t) : t.split('\n').filter(l => !l.startsWith(`[${clean.tag} `)).join('\n').trim())))
      : [h('p', { cls: 'hint' }, '봇이 답할 글과 선택지를 그대로 보여 줍니다. 주사위도 실제로 굴립니다.'), btn('시작', () => send({ kind: 'restart' }), 'btn main')],
    live.length ? h('div', { cls: 'pcs' }, live.map(c => h('button', { type: 'button', on: { click: () => send({ kind: 'choose', n: c.n }) } }, h('i', null, c.n), h('span', null, c.label), c.check && h('b', { cls: 'tag' }, c.check)))) : null);
  const open = $('#play details')?.open;
  $('#play').replaceChildren(
    h('div', { cls: 'ph' }, h('h2', null, '놀아 보기'), ico('undo', '한 번 전으로', () => { const [b, n] = game.back.pop(); game.session = JSON.parse(b); game.log.length = n; drawPlay(); }, { disabled: !game.back.length }), ico('again', '처음부터', () => send({ kind: 'restart' })),
      btn('지금 장면부터', () => startAt(ui.scene), 'link', { title: '편집 중인 장면에서 처음 값으로 시작' })), log,
    ...(s && pack.vars.length ? [h('details', { open }, h('summary', null, '값 바꿔 보기'), h('div', { cls: 'grid s' }, pack.vars.map(v => field(varName(v), h('input', { type: 'number', value: s.vars[v.id] ?? 0, on: { change: e => { s.vars[v.id] = Math.trunc(Number(e.target.value)) || 0; drawPlay(); } } })))))] : []));
  const last = log.querySelector('.msg:last-of-type');
  if (last) log.scrollTop = last.offsetTop - log.offsetTop - 8;
}

// ───── 작업 목록·불러오기 ─────
function box(title, ...kids) {
  const d = h('dialog', { on: { close: () => d.remove(), click: e => { if (e.target === d) d.close(); } } }, h('div', { cls: 'in' }, h('div', { cls: 'lead' }, h('h2', null, title), ico('x', '닫기', () => d.close())), kids));
  document.body.append(d); d.showModal();
  return d;
}
const newPack = src => M.readPack(src);
function projects() {
  const rows = h('div');
  const pick = h('input', { type: 'file', accept: '.json,application/json', hidden: true, on: { change: () => { const f = pick.files[0]; pick.value = ''; if (f) readFile(f).then(ok => ok && d.close()); } } });
  const draw = () => rows.replaceChildren(...list().map(x => {
    const del = ico('del', '지우기', () => {
      const yes = btn('지우기', () => { store.del('p:' + x.key); store.set('list', list().filter(y => y.key !== x.key)); draw(); }, 'btn danger');
      del.replaceWith(yes); yes.focus(); yes.addEventListener('blur', draw);
    }, { disabled: x.key === key });
    return h('div', { cls: 'proj' }, h('button', { type: 'button', cls: 'open', on: { click: () => { const p = store.get('p:' + x.key); if (x.key !== key && p) openPack(M.readPack(JSON.stringify(p)), x.key); d.close(); } } }, h('b', null, x.name || '이름 없는 게임팩'), h('small', null, `${x.key === key ? '여는 중 · ' : ''}장면 ${x.scenes}개 · ${new Date(x.at).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' })}`)),
      ico('copy', '복제', () => { const p = store.get('p:' + x.key); if (p) { p.name = (p.name || '').slice(0, 37) + ' 사본'; openPack(M.readPack(JSON.stringify(p))); d.close(); } }), del);
  }));
  const d = box('작업 목록', h('div', { cls: 'tools' }, btn('새 게임팩', () => { openPack(newPack(PARTS.template)); go('info'); d.close(); }, 'btn main'), btn('예시 게임팩', () => { openPack(newPack(PARTS.example)); d.close(); }), btn('pack.json 불러오기', () => pick.click()), pick), rows,
    h('p', { cls: 'hint' }, '작업은 이 브라우저에만 저장됩니다. 다른 기기에서 이어 하려면 pack.json을 내려받아 불러옵니다.'));
  draw();
}
async function readFile(f) {
  try { openPack(M.readPack(await f.text())); toast(`${f.name}을(를) 불러왔습니다.`); return true; } catch (e) { toast(`불러오지 못했습니다. ${e.message}`); return false; }
}

// ───── 내려받기 ─────
let saver = null; // claude.ai 아티팩트 안에서는 이 창구로만 파일을 저장할 수 있습니다
if (window.claude && window.claude.use) window.claude.use('downloads').then(x => { saver = x; }).catch(() => {});
async function save(name, data) {
  if (saver) { try { await saver.save({ filename: name, data }); } catch (e) { if (e.code !== 'declined') toast('내려받지 못했습니다: ' + (e.message || e.code)); } return; }
  const a = h('a', { href: URL.createObjectURL(data), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
function exportBox() {
  const id = E.ID_RE.test(String(pack.id)) ? pack.id : 'gamepack';
  const json = JSON.stringify(clean, null, 2) + '\n';
  const bad = report.errors.length;
  const files = bad ? {} : { 'pack.json': json, ...buildFiles(clean, PARTS) };
  const repo = h('input', { value: store.get('repo') || '', placeholder: '계정/저장소', autocomplete: 'off', autocapitalize: 'none', spellcheck: false });
  const link = h('span');
  const drawLink = () => {
    const m = /^(?:https:\/\/github\.com\/)?([\w-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(repo.value.trim());
    if (m) store.set('repo', `${m[1]}/${m[2]}`);
    link.replaceChildren(m ? h('a', { href: `https://github.com/${m[1]}/${m[2]}/upload/main/plugins`, target: '_blank', rel: 'noopener' }, '올리기 화면 열기') : '');
  };
  repo.addEventListener('input', drawLink); drawLink();
  const d = box('내려받기',
    bad ? h('div', { cls: 'sub' }, h('p', { cls: 'err' }, `오류가 ${bad}개 있어 플러그인을 만들 수 없습니다.`), h('div', { cls: 'tools' }, btn('검사 열기', () => { d.close(); go('check'); }))) : null,
    h('div', { cls: 'tools' }, btn('플러그인 폴더(.zip)', () => save(`${id}-${String(clean.version).replace(/[^\w.-]/g, '')}.zip`, zip(Object.entries(files).map(([n, t]) => [`${id}/${n}`, t]))), 'btn main', { disabled: !!bad }), btn('pack.json', () => save(bad ? `${id}-pack.json` : 'pack.json', new Blob([json], { type: 'application/json' })))),
    h('p', { cls: 'hint' }, 'pack.json은 이 사이트에서 다시 불러올 수 있는 작업 파일입니다. 플러그인 폴더에도 들어 있습니다.'),
    h('h3', null, '리치에 설치하기'),
    h('ol', null, h('li', null, 'zip을 풀면 ', h('code', null, id), ' 폴더가 나옵니다.'),
      h('li', null, 'GitHub에서 리치를 설치한 저장소의 ', h('code', null, 'plugins'), ' 폴더에 이 폴더를 통째로 올립니다. 컴퓨터에서는 올리기 화면에 폴더를 끌어다 놓습니다.', h('div', { cls: 'row', style: 'margin:6px 0' }, h('label', { cls: 'f', style: 'flex:1' }, h('span', null, '리치 저장소'), repo), link)),
      h('li', null, '[Commit changes]를 누르면 사이트가 1~3분 뒤 다시 배포됩니다.'), h('li', null, '타래에서 자동봇을 부르고 ', h('code', null, `[${clean.tag} 시작]`), '을 씁니다.')),
    h('p', { cls: 'hint' }, '2026년 12월 16일 이후의 리치 GitHub판이 필요합니다. 고친 뒤 다시 올릴 때는 버전을 올립니다.'));
}

// ───── 시작 ─────
async function loadParts() {
  if (window.GP_PARTS) return window.GP_PARTS; // 파일 하나로 묶은 판(tools/maker-standalone.mjs)
  const get = async f => { const r = await fetch(new URL(f, import.meta.url)); if (!r.ok) throw new Error(`${f}: ${r.status}`); return r.text(); };
  const names = { engine: '../gamepack/engine.js', server: '../gamepack/server.tpl.js', client: '../gamepack/client.js', style: '../gamepack/style.css', template: '../gamepack/template/pack.json', example: '../plugins/gp-example/pack.json' };
  return Object.fromEntries(await Promise.all(Object.entries(names).map(async ([k, f]) => [k, await get(f)])));
}
document.addEventListener('keydown', e => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.target.matches('input, textarea, select')) return;
  const k = e.key.toLowerCase();
  if (k === 'z') { e.preventDefault(); if (e.shiftKey) again(); else undo(); } else if (k === 'y') { e.preventDefault(); again(); }
});
const files = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
document.addEventListener('dragover', e => { if (files(e)) { e.preventDefault(); document.body.classList.add('drop'); } });
document.addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('drop'); });
document.addEventListener('drop', e => { if (!files(e)) return; e.preventDefault(); document.body.classList.remove('drop'); if (e.dataTransfer.files[0]) readFile(e.dataTransfer.files[0]); });
matchMedia('(min-width: 1100px)').addEventListener('change', () => pack && render());

(async () => {
  try { PARTS = await loadParts(); } catch (e) { $('#main').replaceChildren(h('p', { cls: 'err', style: 'padding:20px' }, `엔진 파일을 불러오지 못했습니다(${e.message}). 새로 고쳐 주세요.`)); return; }
  const last = store.get('last'), saved = last && store.get('p:' + last);
  try { if (saved) { openPack(M.readPack(JSON.stringify(saved)), last); return; } } catch (e) { /* 읽을 수 없는 저장은 두고 새로 시작 */ }
  openPack(newPack(PARTS.template));
})();
