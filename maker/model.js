// 게임팩(pack.json)을 다루는 함수 — 화면과 떨어져 있어 Node에서도 시험할 수 있습니다.
import * as E from '../gamepack/engine.js';

export const RESULTS = [['critical', '대성공'], ['success', '성공'], ['fail', '실패'], ['fumble', '대실패']];
const isObj = x => !!x && typeof x === 'object' && !Array.isArray(x);
const blank = x => x == null || x === '' || (Array.isArray(x) && !x.length) || (isObj(x) && !Object.keys(x).length);

// ───── 읽기 ─────
/** 파일에서 읽은 것을 화면이 다룰 수 있는 모양으로. 게임팩이 아니면 Error */
export function readPack(text) {
  let p;
  try { p = JSON.parse(text); } catch (e) { throw new Error('JSON 형식이 아닙니다: ' + e.message); }
  if (!isObj(p) || !isObj(p.scenes) || p.gamepack !== E.ENGINE) throw new Error('게임팩(pack.json) 파일이 아닙니다.');
  p.vars = (Array.isArray(p.vars) ? p.vars : []).filter(isObj);
  p.rules = (Array.isArray(p.rules) ? p.rules : []).filter(isObj);
  Object.keys(p.scenes).forEach(id => {
    const s = p.scenes[id];
    if (!isObj(s)) { p.scenes[id] = { text: '' }; return; }
    if (s.choices != null) s.choices = (Array.isArray(s.choices) ? s.choices : []).filter(isObj);
    (s.choices || []).forEach(c => {
      if (c.check != null && !isObj(c.check)) delete c.check;
      if (c.check && c.check.bands != null) c.check.bands = (Array.isArray(c.check.bands) ? c.check.bands : []).filter(isObj);
    });
  });
  return p;
}

// ───── 내보내기 ─────
const ORDER = ['$schema', 'gamepack', 'id', 'name', 'version', 'author', 'description', 'homepage', 'tag', 'intro', 'players', 'time', 'dice', 'vars', 'turn', 'rules', 'start', 'scenes'];
const drop = (o, keys) => { keys.forEach(k => { if (blank(o[k])) delete o[k]; }); return o; };
const tidyText = t => {
  if (!Array.isArray(t)) return t;
  const list = t.map(x => (isObj(x) && !x.if ? x.text : x)).filter(x => !blank(isObj(x) ? x.text : x));
  return list.length === 1 && typeof list[0] === 'string' ? list[0] : list.length ? list : '';
};
const tidyResult = r => {
  if (!isObj(r)) return r;
  r.text = tidyText(r.text);
  // go가 ''이면 '고르지 않음'이라 남겨 둡니다(검사에서 오류로 보입니다)
  drop(r, ['set', 'text']);
  return Object.keys(r).length === 1 && r.go != null ? r.go : r;
};
/** 빈 칸을 빼고 순서를 맞춘 사본. 검사·시험·내려받기는 모두 이것으로 합니다 */
export function tidy(src) {
  const p = JSON.parse(JSON.stringify(src));
  drop(p, ['homepage', 'intro', 'players', 'time', 'dice', 'vars', 'rules']);
  if (p.turn && blank(p.turn.set)) delete p.turn;
  (p.vars || []).forEach(v => { drop(v, ['label', 'start', 'min', 'max']); if (v.show === true) delete v.show; if (v.showMax === true) delete v.showMax; });
  Object.values(p.scenes).forEach(s => {
    s.text = tidyText(s.text);
    drop(s, ['title', 'set', 'next', 'end', 'choices'].filter(k => k !== 'next' || s.next !== ''));
    (s.choices || []).forEach(c => {
      drop(c, ['if', 'set']);
      if (!c.once) delete c.once;
      ['go', ...RESULTS.map(r => r[0])].forEach(k => { if (c[k] != null) c[k] = tidyResult(c[k]); });
      if (c.check) {
        drop(c.check, ['label', 'dice', 'target', 'critical', 'fumble']);
        (c.check.bands || []).forEach(b => { b.text = tidyText(b.text); drop(b, ['label', 'set', 'text', 'min']); });
      }
    });
  });
  const out = { $schema: '../../gamepack/pack.schema.json' };
  [...ORDER, ...Object.keys(p)].forEach(k => { if (p[k] !== undefined && !(k in out)) out[k] = p[k]; });
  return out;
}

// ───── 이름 바꾸기 ─────
/** 식·글·값 이름·갈 장면이 나오는 모든 자리에 함수를 적용합니다(그 자리에서 고침) */
export function mapPack(p, { expr = x => x, text = x => x, key = x => x, go = x => x }) {
  const at = (o, k, f) => { if (o && typeof o[k] === 'string') o[k] = f(o[k]); };
  const set = o => {
    if (!o || !isObj(o.set)) return;
    o.set = Object.fromEntries(Object.entries(o.set).map(([k, v]) => [key(k), typeof v === 'string' ? expr(v) : v]));
  };
  const texts = o => {
    if (!o) return;
    if (Array.isArray(o.text)) o.text = o.text.map(x => { if (typeof x === 'string') return text(x); if (isObj(x)) { at(x, 'if', expr); at(x, 'text', text); } return x; });
    else at(o, 'text', text);
  };
  const result = (o, k) => { if (typeof o[k] === 'string') o[k] = go(o[k]); else if (isObj(o[k])) { at(o[k], 'go', go); set(o[k]); texts(o[k]); } };
  at(p, 'dice', expr); at(p, 'start', go); set(p.turn);
  (p.vars || []).forEach(v => at(v, 'id', key));
  (p.rules || []).forEach(r => { at(r, 'if', expr); at(r, 'go', go); });
  Object.values(p.scenes).forEach(s => {
    at(s, 'title', text); at(s, 'next', go); texts(s); set(s);
    (s.choices || []).forEach(c => {
      at(c, 'label', text); at(c, 'if', expr); set(c);
      ['go', ...RESULTS.map(r => r[0])].forEach(k => result(c, k));
      if (c.check) {
        at(c.check, 'dice', expr); at(c.check, 'target', expr);
        (c.check.bands || []).forEach(b => { at(b, 'go', go); set(b); texts(b); });
      }
    });
  });
  return p;
}
export function renameVar(p, from, to) {
  const inExpr = new RegExp(`(?<![a-z0-9_])${from}(?![a-z0-9_])`, 'g');
  return mapPack(p, { expr: s => s.replace(inExpr, to), text: s => s.split(`{${from}}`).join(`{${to}}`), key: k => (k === from ? to : k) });
}
export function renameScene(p, from, to) {
  p.scenes = Object.fromEntries(Object.entries(p.scenes).map(([k, v]) => [k === from ? to : k, v]));
  return mapPack(p, { go: g => (g === from ? to : g) });
}
/** 장면을 지우고, 그 장면으로 가던 자리는 '고르지 않음'으로 */
export function removeScene(p, id) {
  delete p.scenes[id];
  mapPack(p, { go: g => (g === id ? '' : g) });
  if (!p.start) p.start = Object.keys(p.scenes)[0] || '';
  return p;
}
export const freeId = (used, head) => { let n = 1; while (used.includes(head + n)) n++; return head + n; };

// ───── 조건: 고르는 꼴 ↔ 식 ─────
export const OPS = [['>=', '이상'], ['<=', '이하'], ['>', '초과'], ['<', '미만'], ['==', '같음'], ['!=', '다름']];
/** 'hp >= 1 && item == 0' → { join: '&&', rows: [{ v, op, n }] }. 이 꼴이 아니면 null */
export function simpleCond(src) {
  let tree;
  try { tree = E.parseExpr(src); } catch (e) { return null; }
  const num = t => (t.t === 'num' ? t.v : t.t === 'neg' && t.a.t === 'num' ? -t.a.v : null);
  const join = tree.op === '||' ? '||' : '&&';
  const rows = [];
  const walk = t => {
    if (t.t === 'bin' && t.op === join) return walk(t.a) && walk(t.b);
    if (t.t !== 'bin' || t.a.t !== 'var' || !OPS.some(o => o[0] === t.op) || num(t.b) == null) return false;
    rows.push({ v: t.a.id, op: t.op, n: num(t.b) });
    return true;
  };
  return walk(tree) ? { join, rows } : null;
}
export const condText = c => c.rows.map(r => `${r.v} ${r.op} ${r.n}`).join(` ${c.join} `);

// ───── 판정 확률 ─────
/** 처음 값으로 판정을 여러 번 굴려 본 비율: [{ name, kind, share }]. 굴릴 수 없으면 null */
export function odds(pack, choice, times = 3000) {
  const ck = choice.check;
  try {
    const mini = { ...pack, rules: [], turn: null, start: 'x', scenes: { x: { text: '', choices: [{ label: 'x', check: ck }] } } };
    const rng = E.seededRng(11);
    const n = {};
    let s = E.play(mini, null, { kind: 'start' }, { rng }).session;
    if (!ck.bands) E.parseExpr(String(ck.target));
    for (let i = 0; i < times; i++) {
      s = E.play(mini, s, { kind: 'choose', n: 1 }, { rng }).session;
      const out = s.log[s.log.length - 1].out;
      n[out] = (n[out] || 0) + 1;
    }
    const names = ck.bands ? ck.bands.map((b, i) => ['band' + i, b.label || (b.min != null ? b.min + ' 이상' : '나머지')]) : RESULTS;
    return names.filter(([k]) => n[k]).map(([kind, name]) => ({ kind, name, share: n[kind] / times }));
  } catch (e) { return null; }
}

// ───── 검사 결과를 화면 말로 ─────
const KEYS = { name: '이름', version: '버전', author: '만든 사람', description: '설명', intro: '소개', players: '인원', time: '걸리는 시간', tag: '태그', dice: '기본 주사위' };
/** 받침에 맞는 조사로: 이름이(가) → 이름이 */
export const josa = s => s.replace(/([가-힣0-9])([’”]?)(이\(가\)|은\(는\)|을\(를\)|\(으\)로)/g, (_, ch, q, j) => {
  const t = /\d/.test(ch) ? [21, 8, 0, 16, 0, 0, 1, 8, 8, 0][ch] : (ch.charCodeAt(0) - 0xAC00) % 28;
  return ch + q + ({ '이(가)': ['가', '이'], '은(는)': ['는', '은'], '을(를)': ['를', '을'], '(으)로': ['로', '으로'] })[j][t && !(j === '(으)로' && t === 8) ? 1 : 0];
});
/** { errors, warnings, stats }: 항목마다 { text, go: { view, scene, choice } } */
export function check(pack) {
  let l;
  try { l = E.lint(pack); } catch (e) { l = { errors: ['검사할 수 없는 내용이 있습니다: ' + e.message], warnings: [], stats: {} }; }
  const title = id => (pack.scenes[id] && pack.scenes[id].title) || id;
  const label = id => { const v = (pack.vars || []).find(x => x.id === id); return (v && v.label) || id; };
  const say = m => {
    const sc = /^scenes\.([a-z0-9_-]+)(?:\.choices\[(\d+)\])?/.exec(m) || /^장면 ‘([^’]+)’/.exec(m);
    const go = sc && pack.scenes[sc[1]] ? { view: 'scenes', scene: sc[1], choice: sc[2] == null ? null : Number(sc[2]) }
      : /^(vars|rules|turn|값)/.test(m) ? { view: 'vars' } : { view: 'info' };
    const text = josa(m
      .replace(/\bcheck\.(?:critical|fumble)\((.+?)\)/g, '$1')
      .replace(/장면 ‘’이\(가\) (없습니다|scenes에 없습니다)/, '갈 장면을 고르지 않았습니다')
      .replace(/^scenes\.([a-z0-9_-]+)/, (_, id) => title(id))
      .replace(/장면 ‘([^’]*)’/g, (_, id) => `장면 ‘${title(id)}’`)
      .replace(/값 ‘([^’]*)’/g, (_, id) => `값 ‘${label(id)}’`)
      .replace(/\.choices\[(\d+)\]/g, (_, i) => ` › 선택지 ${+i + 1}`)
      .replace(/\.check\.bands\[(\d+)\]/g, (_, i) => ` › 구간 ${+i + 1}`)
      .replace(/^(vars|rules)\[(\d+)\]/, (_, k, i) => `${k === 'vars' ? '값' : '규칙'} ${+i + 1}`)
      .replace(/\.text\[(\d+)\]/g, (_, i) => ` › 글 ${+i + 1}`)
      .replace(/\.set\.([a-z0-9_]+)/g, (_, id) => ` › 값 바꾸기 ${label(id)}`)
      .replace(/^turn/, '매 턴').replace(/\.set\b/g, ' › 값 바꾸기')
      .replace(/\.if\b/g, ' › 조건').replace(/\.go\b/g, ' › 이동').replace(/\.next\b/g, ' › 이어질 장면')
      .replace(/\.check\.label/g, ' › 판정 이름').replace(/\.check\.dice/g, ' › 주사위').replace(/\.check\.target(\(목표값\))?/g, ' › 목표값')
      .replace(/\.check\.bands/g, ' › 구간 판정').replace(/\.min은/g, '의 최솟값은')
      .replace(/(?:\.check)?\.(critical|success|fail|fumble)\b/g, (_, k) => ' › ' + RESULTS.find(r => r[0] === k)[1])
      .replace(/\b(?:success|fail)\((.+?)했을 때\)[가이]/g, '$1 결과가')
      .replace(/\b[a-z]+\(([가-힣][^)]*)\)/g, '$1')
      .replace(/\b(critical|fumble) 결과/g, (_, k) => RESULTS.find(r => r[0] === k)[1] + ' 결과')
      .replace(/(마지막에) min이 없는 구간/, '$1 최솟값이 없는 구간')
      .replace(/: choices는/, ': 선택지는').replace(/의 choices는/, '의 선택지는').replace(/결말\(?end\)?/g, '결말')
      .replace(/: next가 있으면 choices는/, ': 이어질 장면이 있으면 선택지는').replace(/조건\(if\)/g, '조건').replace(/한 번만\(once\)/g, '한 번만')
      .replace(/: label이 없습니다/, ': 선택지 글이 없습니다').replace(/: text가 없습니다/, ': 글이 없습니다').replace(/: label은/, ': 선택지 글은').replace(/: title은/, ': 제목은')
      .replace(/(의) label은/, '$1 이름은').replace(/의 (start|min|max)는/, (_, k) => `의 ${{ start: '처음 값', min: '최솟값', max: '최댓값' }[k]}은`).replace('의 min이 max보다', '의 최솟값이 최댓값보다')
      .replace('이(가) vars에 없습니다', '이(가) 값 목록에 없습니다')
      .replace(/^([a-z]+)(?=[은이]\()/, (_, k) => KEYS[k] || k).replace(/^tag /, '태그 ').replace(/^명령 머리말는/, '태그(명령 머리말)는').replace('이(가) scenes에 없습니다', '이(가) 없습니다').replace('한 번만이 있어', '‘한 번만 고르기’가 있어'));
    return { text, go };
  };
  // 글이 빈 선택지는 엔진 검사가 세지 않아 '고를 것이 없어질 수 있다'는 경고가 함께 나옵니다. 오류만 보입니다
  const unnamed = new Set(l.errors.map(m => (/^(scenes\.[a-z0-9_-]+)\.choices\[\d+\]: label이 없/.exec(m) || [])[1]).filter(Boolean));
  const warnings = l.warnings.filter(m => !(/모든 선택지에/.test(m) && unnamed.has(m.split(':')[0])));
  return { errors: l.errors.map(say), warnings: warnings.map(say), stats: l.stats };
}

// ───── 흐름도 자리 ─────
/** 첫 장면에서 몇 번 만에 닿는지로 열을 나눕니다: { nodes: Map(id → { col, row, lost }), edges: [{ from, to, how, rule }], cols, rows } */
export function layout(pack) {
  const map = E.sceneMap(pack);
  const ids = map.map(s => s.id);
  const edges = [];
  map.forEach(s => s.to.forEach(t => { if (pack.scenes[t.to]) edges.push({ from: s.id, to: t.to, how: t.how }); }));
  const col = new Map();
  const spread = (id, c0) => {
    const q = [[id, c0]];
    while (q.length) {
      const [x, c] = q.shift();
      if (!pack.scenes[x] || col.has(x)) continue;
      col.set(x, c);
      edges.filter(e => e.from === x).forEach(e => q.push([e.to, c + 1]));
    }
  };
  spread(pack.start, 0);
  const ruled = (pack.rules || []).map(r => r.go).filter(g => pack.scenes[g]);
  ruled.forEach(g => spread(g, 1));
  const lost = ids.filter(id => !col.has(id));
  lost.forEach(id => spread(id, 0));
  // 같은 열에서는 앞 열 장면들의 평균 자리 순서로
  const nodes = new Map();
  const byCol = [];
  ids.forEach(id => (byCol[col.get(id)] ||= []).push(id));
  let rows = 1;
  byCol.forEach((list, c) => {
    const rank = id => {
      const from = edges.filter(e => e.to === id && nodes.has(e.from) && nodes.get(e.from).col < c).map(e => nodes.get(e.from).row);
      return from.length ? from.reduce((a, b) => a + b, 0) / from.length : 1e3 + list.indexOf(id);
    };
    const key = new Map(list.map(id => [id, rank(id)]));
    list.sort((a, b) => key.get(a) - key.get(b)).forEach((id, row) => nodes.set(id, { col: c, row, lost: lost.includes(id) }));
    rows = Math.max(rows, list.length);
  });
  return { nodes, edges, ruled: [...new Set(ruled)], cols: byCol.length, rows };
}
