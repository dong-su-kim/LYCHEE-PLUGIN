// 북쪽 성문의 밤 — 리치 게임팩(서버)
// 이 파일은 `node tools/gamepack.mjs build`가 만든 것입니다. 직접 고치지 말고
// 시나리오는 pack.json을, 엔진과 틀은 저장소의 gamepack/ 폴더를 고친 뒤 다시 만드세요.
//
// 자동봇을 부른 글에서 [태그 시작] [태그 2] [태그 상태] [태그 다시] [태그 그만]을 받아
// 주사위를 굴리고 다음 장면을 봇 답글로 씁니다. 게임 상태는 타래마다 저장소의 s:<타래 첫 글 번호>에 둡니다.
// 2026년 12월 16일 이후의 리치가 필요합니다(자동봇 명령에 타래 정보가 함께 오는 판).

// ───── 게임팩 엔진 1.0.0 (gamepack/engine.js) ─────
export const ENGINE = 1;
export const ENGINE_VERSION = '1.0.0';
export const LIM = {
  scenes: 300, choices: 9, vars: 30, bands: 9, rules: 20,
  text: 2000, title: 30, label: 60, varLabel: 12, intro: 1500, desc: 200,
  reply: 2900, chain: 12, log: 40, dice: 50, faces: 1000, value: 999999,
};
export const VAR_RE = /^[a-z][a-z0-9_]{0,19}$/;
export const SCENE_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;
export const ID_RE = /^[a-z0-9](?:[a-z0-9-]{1,38})[a-z0-9]$/;
// 명령 머리말(태그): 띄어쓰기·괄호·숫자로 시작하지 않는 1~6자. [성문 시작] [성문 2]처럼 씁니다
export const TAG_RE = /^[^\s[\]{}()<>@#:0-9][^\s[\]{}()<>@#:]{0,5}$/u;
export const WORDS = { start: '시작', status: '상태', restart: '다시', stop: '그만' };
const SPECIAL = ['who', 'roll', 'tag', 'turn'];
const RESULT_KEYS = ['critical', 'success', 'fail', 'fumble'];
const RESULT_NAME = { critical: '대성공', success: '성공', fail: '실패', fumble: '대실패' };

// ───────────── 식: 조건(if)·목표값(target)·주사위(dice)·값 바꾸기(set) ─────────────
// 숫자, 값 이름(hp 또는 {hp}), 주사위(2d6, d20), + - * /(나눗셈은 내림), 괄호,
// 비교 >= <= > < == != (=도 ==), 그리고·또는 && ||, 아님 !
const TOKEN_RE = /\s+|(\d{0,3})[dD](\d{1,4})(?![a-z0-9_])|(\d{1,6})|\{([a-z][a-z0-9_]{0,19})\}|([a-z][a-z0-9_]{0,19})|(&&|\|\||>=|<=|==|!=|[<>=!+\-*/()])/y;
export class ExprError extends Error {}

export function tokenize(src) {
  const s = String(src == null ? '' : src);
  const out = [];
  TOKEN_RE.lastIndex = 0;
  while (TOKEN_RE.lastIndex < s.length) {
    const at = TOKEN_RE.lastIndex;
    const m = TOKEN_RE.exec(s);
    if (!m) throw new ExprError(`식 ‘${s}’의 ${at + 1}번째 글자(‘${s[at]}’)를 읽을 수 없습니다.`);
    if (m[2] !== undefined) out.push({ t: 'dice', n: m[1] === '' ? 1 : Number(m[1]), m: Number(m[2]) });
    else if (m[3] !== undefined) out.push({ t: 'num', v: Number(m[3]) });
    else if (m[4] !== undefined || m[5] !== undefined) out.push({ t: 'var', id: m[4] || m[5] });
    else if (m[6] !== undefined) out.push({ t: 'op', v: m[6] === '=' ? '==' : m[6] });
  }
  return out;
}

const CACHE = new Map();
/** 식을 나무 모양으로(틀리면 ExprError) */
export function parseExpr(src) {
  const key = String(src);
  if (CACHE.has(key)) return CACHE.get(key);
  const toks = tokenize(key);
  if (!toks.length) throw new ExprError('식이 비어 있습니다.');
  let i = 0;
  const peek = () => toks[i];
  const isOp = v => peek() && peek().t === 'op' && peek().v === v;
  const need = v => { if (!isOp(v)) throw new ExprError(`식 ‘${key}’에 ‘${v}’가 있어야 합니다.`); i++; };
  const or = () => { let a = and(); while (isOp('||')) { i++; a = { t: 'bin', op: '||', a, b: and() }; } return a; };
  const and = () => { let a = cmp(); while (isOp('&&')) { i++; a = { t: 'bin', op: '&&', a, b: cmp() }; } return a; };
  const cmp = () => {
    const a = sum();
    const p = peek();
    if (p && p.t === 'op' && ['>=', '<=', '>', '<', '==', '!='].includes(p.v)) { i++; return { t: 'bin', op: p.v, a, b: sum() }; }
    return a;
  };
  const sum = () => { let a = term(); while (isOp('+') || isOp('-')) { const op = toks[i++].v; a = { t: 'bin', op, a, b: term() }; } return a; };
  const term = () => { let a = unary(); while (isOp('*') || isOp('/')) { const op = toks[i++].v; a = { t: 'bin', op, a, b: unary() }; } return a; };
  const unary = () => {
    if (isOp('-')) { i++; return { t: 'neg', a: unary() }; }
    if (isOp('+')) { i++; return unary(); }
    if (isOp('!')) { i++; return { t: 'not', a: unary() }; }
    return atom();
  };
  const atom = () => {
    const p = peek();
    if (!p) throw new ExprError(`식 ‘${key}’이(가) 끝에서 끊겼습니다.`);
    if (p.t === 'num' || p.t === 'var') { i++; return p; }
    if (p.t === 'dice') {
      i++;
      if (p.n < 1 || p.n > LIM.dice || p.m < 2 || p.m > LIM.faces) throw new ExprError(`주사위 ${p.n}d${p.m}은(는) 굴릴 수 없습니다(1~${LIM.dice}개, 2~${LIM.faces}면).`);
      return p;
    }
    if (isOp('(')) { i++; const a = or(); need(')'); return a; }
    throw new ExprError(`식 ‘${key}’에서 ‘${p.v}’ 자리가 올바르지 않습니다.`);
  };
  const tree = or();
  if (i < toks.length) throw new ExprError(`식 ‘${key}’의 ‘${toks[i].v || toks[i].id || toks[i].n + 'd' + toks[i].m}’부터 읽을 수 없습니다.`);
  if (CACHE.size > 2000) CACHE.clear();
  CACHE.set(key, tree);
  return tree;
}
/** 식에 나오는 값 이름들, 주사위가 있는지 */
export function exprInfo(tree) {
  const vars = new Set();
  let dice = false;
  const walk = n => {
    if (!n) return;
    if (n.t === 'var') vars.add(n.id);
    else if (n.t === 'dice') dice = true;
    walk(n.a); walk(n.b);
  };
  walk(tree);
  return { vars, dice };
}
/**
 * 식 계산. 참·거짓은 1·0. rng(n)은 0~n-1의 정수.
 * trace를 주면 굴린 눈을 적습니다: { faces: [ { n, m, rolls } ], natural(눈의 합) }
 */
export function evalExpr(tree, vars, rng, trace) {
  const ev = n => {
    switch (n.t) {
      case 'num': return n.v;
      case 'var': return Number(vars && vars[n.id]) || 0;
      case 'dice': {
        if (!rng) throw new ExprError('주사위를 굴릴 수 없는 자리입니다.');
        const rolls = [];
        for (let k = 0; k < n.n; k++) rolls.push(rng(n.m) + 1);
        if (trace) { trace.faces.push({ n: n.n, m: n.m, rolls }); trace.natural += rolls.reduce((s, x) => s + x, 0); }
        return rolls.reduce((s, x) => s + x, 0);
      }
      case 'neg': return -ev(n.a);
      case 'not': return ev(n.a) ? 0 : 1;
      case 'bin': {
        if (n.op === '&&') return ev(n.a) && ev(n.b) ? 1 : 0;
        if (n.op === '||') return ev(n.a) || ev(n.b) ? 1 : 0;
        const a = ev(n.a), b = ev(n.b);
        switch (n.op) {
          case '+': return a + b;
          case '-': return a - b;
          case '*': return a * b;
          case '/': return b === 0 ? 0 : Math.floor(a / b);
          case '>=': return a >= b ? 1 : 0;
          case '<=': return a <= b ? 1 : 0;
          case '>': return a > b ? 1 : 0;
          case '<': return a < b ? 1 : 0;
          case '==': return a === b ? 1 : 0;
          case '!=': return a !== b ? 1 : 0;
        }
      }
    }
    return 0;
  };
  return ev(tree);
}
const PREC = { '||': 0, '&&': 0, '>=': 0, '<=': 0, '>': 0, '<': 0, '==': 0, '!=': 0, '+': 1, '-': 1, '*': 2, '/': 2 };
/** 주사위 식을 굴려 { total, natural(눈의 합), faces, shown } — shown: 37, 4+3 = 7, (4+3)+2 = 9 */
export function roll(src, vars, rng) {
  const tree = parseExpr(src);
  const trace = { faces: [], natural: 0 };
  const total = evalExpr(tree, vars, rng, trace);
  let k = 0;
  const show = (n, parent) => {
    switch (n.t) {
      case 'num': return String(n.v);
      case 'var': return String(Number(vars && vars[n.id]) || 0);
      case 'dice': { const f = trace.faces[k++] || { rolls: [] }; return f.rolls.length > 1 ? `(${f.rolls.join('+')})` : String(f.rolls[0]); }
      case 'neg': return '-' + show(n.a, 9);
      case 'not': return '!' + show(n.a, 9);
      default: { const s = `${show(n.a, PREC[n.op])}${n.op}${show(n.b, PREC[n.op] + 0.5)}`; return PREC[n.op] < parent ? `(${s})` : s; }
    }
  };
  let shown;
  if (tree.t === 'dice') shown = tree.n === 1 ? String(total) : `${trace.faces[0].rolls.join('+')} = ${total}`;
  else shown = `${show(tree, -1)} = ${total}`;
  return { total, natural: trace.natural, faces: trace.faces, shown };
}

// ───────────── 값 바꾸기(set) ─────────────
// { "hp": "-3" } 3 빼기, "+1d4" 굴려 더하기, "=5" 또는 5 정하기, "=hp+1" 식으로 정하기
export function parseSet(v) {
  if (typeof v === 'number') { if (!Number.isInteger(v)) throw new ExprError(`값 ${v}은(는) 정수가 아닙니다.`); return { op: '=', tree: { t: 'num', v } }; }
  const s = String(v == null ? '' : v).trim();
  const m = /^([+\-=])\s*(.+)$/.exec(s);
  if (!m) return { op: '=', tree: parseExpr(s) };
  return { op: m[1], tree: parseExpr(m[2]) };
}
function clampVar(pack, id, n) {
  const d = varDef(pack, id);
  let x = Math.trunc(Number(n) || 0);
  if (d && d.min != null && x < d.min) x = d.min;
  if (d && d.max != null && x > d.max) x = d.max;
  return Math.max(-LIM.value, Math.min(LIM.value, x));
}
const varDef = (pack, id) => (pack.vars || []).find(v => v.id === id);
/** 값 바꾸기를 적용하고, 바뀐 것을 [{ id, from, to }]로 */
export function applySet(pack, vars, set, rng) {
  const out = [];
  if (!set) return out;
  for (const id of Object.keys(set)) {
    const { op, tree } = parseSet(set[id]);
    const n = evalExpr(tree, vars, rng);
    const from = Number(vars[id]) || 0;
    const to = clampVar(pack, id, op === '+' ? from + n : op === '-' ? from - n : n);
    vars[id] = to;
    if (to !== from) out.push({ id, from, to });
  }
  return out;
}

// ───────────── 글 ─────────────
/** 장면 글: 글자 하나 또는 [글자 | { if, text }] 목록. {hp} {who} {roll} {tag} {turn}을 채웁니다 */
export function renderText(pack, text, session, extra) {
  const parts = Array.isArray(text) ? text : [text];
  const lines = [];
  parts.forEach(p => {
    if (p == null) return;
    if (typeof p === 'object') { if (p.if && !test(p.if, session.vars)) return; p = p.text; }
    if (p != null && String(p) !== '') lines.push(String(p));
  });
  return fill(pack, lines.join('\n'), session, extra);
}
function fill(pack, s, session, extra) {
  return String(s).replace(/\{([a-z][a-z0-9_]{0,19})\}/g, (all, id) => {
    if (id === 'who') return (extra && extra.who) || '';
    if (id === 'roll') return session.last && session.last.roll != null ? String(session.last.roll) : '';
    if (id === 'tag') return pack.tag;
    if (id === 'turn') return String(session.turn || 0);
    if (session.vars && Object.prototype.hasOwnProperty.call(session.vars, id)) return String(session.vars[id]);
    return all;
  });
}
const test = (expr, vars) => { try { return !!evalExpr(parseExpr(expr), vars, null); } catch (e) { return false; } };
/** 보이는 값: 체력 5/6 · 횃불 1 */
export function statusLine(pack, session) {
  const items = (pack.vars || []).filter(v => v.label && v.show !== false)
    .map(v => `${v.label} ${session.vars[v.id]}${v.max != null && v.showMax !== false ? '/' + v.max : ''}`);
  return items.length ? `〔${items.join(' · ')}〕` : '';
}

// ───────────── 진행 ─────────────
/** 명령: [태그 시작] [태그 상태] [태그 다시] [태그 그만] [태그 2]. 태그만 쓰면 상태(없으면 시작) */
export function commandPattern(tag) {
  const t = String(tag).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\[\\s*${t}\\s*(${WORDS.start}|${WORDS.status}|${WORDS.restart}|${WORDS.stop}|\\d{1,2})?\\s*\\]`, 'u');
}
export function parseCommand(m) {
  const w = m[1];
  if (!w) return { kind: 'auto' };
  if (/^\d+$/.test(w)) return { kind: 'choose', n: Number(w) };
  return { kind: Object.keys(WORDS).find(k => WORDS[k] === w) };
}
export function newSession(pack, env) {
  const vars = {};
  (pack.vars || []).forEach(v => { vars[v.id] = clampVar(pack, v.id, v.start || 0); });
  return {
    v: 1, pack: pack.id, ver: pack.version, au: env.au || 0, root: env.rootId || 0, by: env.uid || 0,
    start: env.now || 0, at: env.now || 0, turn: 0, scene: '', vars, offer: [], taken: [], ended: null,
    last: { post: env.postId || 0, roll: null }, players: env.uid ? [env.uid] : [], log: [],
  };
}
/** 지금 고를 수 있는 선택지(조건·한 번만을 따짐): [{ n, i, choice }] */
export function offers(pack, session) {
  const sc = pack.scenes[session.scene];
  if (!sc || session.ended || !Array.isArray(sc.choices)) return [];
  const out = [];
  sc.choices.forEach((c, i) => {
    if (c.if && !test(c.if, session.vars)) return;
    if (c.once && session.taken.indexOf(session.scene + ':' + i) >= 0) return;
    out.push({ n: out.length + 1, i, choice: c });
  });
  return out;
}
function choiceLines(pack, session) {
  const list = offers(pack, session);
  session.offer = list.map(o => o.i);
  return list.map(o => `[${pack.tag} ${o.n}] ${fill(pack, o.choice.label, session)}${o.choice.check && o.choice.check.label ? ` (${o.choice.check.label})` : ''}`);
}
/** 값이 바뀐 뒤 늘 보는 규칙: 처음 맞는 것의 장면(지금 장면이면 없음) */
function ruleTarget(pack, session) {
  if (session.ended) return '';
  for (const r of pack.rules || []) if (r && r.if && test(r.if, session.vars) && r.go !== session.scene) return r.go;
  return '';
}
/** 장면에 들어가기: 들어올 때 바꿀 값 → 규칙 → 결말·이어짐을 따라가며 글을 모읍니다 */
function enter(pack, session, sid, out, env) {
  for (let k = 0; k < LIM.chain && sid; k++) {
    const sc = pack.scenes[sid];
    if (!sc) { out.push(`(장면 ‘${sid}’이(가) 없습니다. 게임팩을 만든 사람에게 알려 주세요.)`); return; }
    session.scene = sid;
    if (env.onEnter) env.onEnter(sid); // 시험 놀이(play --walk)가 들른 장면을 셈
    applySet(pack, session.vars, sc.set, env.rng);
    out.push('');
    if (sc.title) out.push(`**${fill(pack, sc.title, session)}**`);
    const t = renderText(pack, sc.text, session, env);
    if (t) out.push(t);
    const r = ruleTarget(pack, session);
    if (r && !sc.end) { sid = r; continue; }
    if (sc.end) {
      session.ended = { title: String(sc.end === true ? '끝' : sc.end), scene: sid, at: env.now || 0 };
      out.push('', `— ${session.ended.title} —`, `다시 하려면 [${pack.tag} ${WORDS.restart}]`);
      return;
    }
    if (sc.next) { sid = sc.next; continue; }
    return;
  }
  if (sid) out.push('(장면이 너무 많이 이어져 여기서 멈춥니다.)');
}
function tail(pack, session, out) {
  if (!session.ended) {
    const lines = choiceLines(pack, session);
    if (lines.length) out.push('', ...lines);
    else out.push('', `더 고를 것이 없습니다. [${pack.tag} ${WORDS.restart}]로 처음부터 할 수 있습니다.`);
  } else session.offer = [];
  const st = statusLine(pack, session);
  if (st) out.push(st);
}
/** 판정 하나: { line, result(critical·success·fail·fumble 또는 구간 번호), target(결과) } */
function check(pack, session, c, env) {
  const ck = c.check;
  const dice = ck.dice || pack.dice || '1d100';
  const r = roll(dice, session.vars, env.rng);
  session.last.roll = r.total;
  const name = ck.label ? `${ck.label} ` : '';
  if (Array.isArray(ck.bands)) {
    const bi = ck.bands.findIndex(b => b.min == null || r.total >= b.min);
    const b = ck.bands[bi] || {};
    return { line: `${name}${diceShown(pack, dice)} → ${r.shown}${b.label ? ` → **${b.label}**` : ''}`, result: 'band' + bi, target: b };
  }
  const goal = evalExpr(parseExpr(String(ck.target)), session.vars, null);
  const over = ck.rule === 'over';
  const ok = over ? r.total >= goal : r.total <= goal;
  let res = ok ? 'success' : 'fail';
  if (ck.critical != null && (over ? r.natural >= ck.critical : r.natural <= ck.critical)) res = 'critical';
  else if (ck.fumble != null && (over ? r.natural <= ck.fumble : r.natural >= ck.fumble)) res = 'fumble';
  const target = c[res] != null ? c[res] : res === 'critical' ? c.success : res === 'fumble' ? c.fail : c[res];
  return { line: `${name}${diceShown(pack, dice)} → ${r.shown} (${goal} ${over ? '이상' : '이하'}) → **${RESULT_NAME[res]}**`, result: res, target };
}
const asResult = t => (t == null ? {} : typeof t === 'string' ? { go: t } : t);
/** 판정 줄에 보일 주사위 식: 값 이름 대신 보이는 이름(2d6 + trust → 2d6 + 신뢰). 이름이 없는 값은 '보정' */
function diceShown(pack, src) {
  return String(src).replace(/\{?([a-z][a-z0-9_]{0,19})\}?/g, (all, id) => {
    if (/^\d*d\d+$/i.test(id)) return all;
    const d = varDef(pack, id);
    return d ? (d.label || '보정') : all;
  }).replace(/\s+/g, ' ').trim();
}

/**
 * 명령 하나를 처리합니다.
 * env: { who(부른 사람 이름), uid, au, rootId, postId, now, rng(n) }
 * 돌려줌: { session(그만이면 null), text(봇 답글), changed(저장할지) }
 */
export function play(pack, session, cmd, env) {
  const tag = pack.tag;
  const out = [];
  if (cmd.kind === 'auto') cmd = { kind: session ? 'status' : 'start' };
  if (cmd.kind === 'start' || cmd.kind === 'restart') {
    if (cmd.kind === 'start' && session && !session.ended) return { session, changed: false, text: `이 타래에서는 이미 ‘${pack.name}’을(를) 하고 있습니다. 지금 장면은 [${tag} ${WORDS.status}], 처음부터는 [${tag} ${WORDS.restart}]입니다.` };
    const s = newSession(pack, env);
    if (session && cmd.kind === 'restart') { s.players = session.players.slice(); s.by = session.by; }
    out.push(`**${pack.name}** ${cmd.kind === 'restart' ? '처음부터' : '시작'}${env.who ? ' — ' + env.who : ''}`);
    s.log.push({ at: env.now || 0, uid: env.uid || 0, act: cmd.kind });
    enter(pack, s, pack.start, out, env);
    tail(pack, s, out);
    return { session: s, changed: true, text: out.join('\n').trim() };
  }
  if (!session) return { session: null, changed: false, text: `이 타래에서는 아직 ‘${pack.name}’을(를) 시작하지 않았습니다. [${tag} ${WORDS.start}]으로 시작합니다.` };
  if (cmd.kind === 'stop') return { session: null, changed: true, text: `‘${pack.name}’을(를) 그만두었습니다.` };
  if (!pack.scenes[session.scene]) return { session, changed: false, text: `게임팩이 바뀌어 지금 장면을 찾을 수 없습니다. [${tag} ${WORDS.restart}]로 처음부터 합니다.` };
  if (cmd.kind === 'status') {
    const sc = pack.scenes[session.scene];
    out.push(`**${pack.name}** · ${sc.title ? fill(pack, sc.title, session) : '지금 장면'}${session.turn ? ` (${session.turn}번째 선택 뒤)` : ''}`);
    if (session.ended) out.push(`— ${session.ended.title} — 다시 하려면 [${tag} ${WORDS.restart}]`);
    tail(pack, session, out);
    return { session, changed: false, text: out.join('\n').trim() };
  }
  // 고르기
  if (session.ended) return { session, changed: false, text: `‘${pack.name}’은(는) ‘${session.ended.title}’(으)로 끝났습니다. 다시 하려면 [${tag} ${WORDS.restart}]` };
  const list = offers(pack, session);
  // 화면에 보였던 번호(offer)를 따르되, 그 사이 조건이 바뀌었으면 지금 보이는 목록으로
  const shown = Array.isArray(session.offer) && session.offer.length ? session.offer : list.map(o => o.i);
  const ci = shown[cmd.n - 1];
  const o = list.find(x => x.i === ci);
  if (!o) return { session, changed: false, text: `${cmd.n}번은 지금 고를 수 없습니다. [${tag} ${WORDS.status}]로 고를 수 있는 것을 봅니다.` };
  const c = o.choice;
  if (env.uid && session.players.indexOf(env.uid) < 0) session.players.push(env.uid);
  session.turn++;
  session.at = env.now || session.at;
  session.last = { post: env.postId || 0, roll: null };
  if (c.once) session.taken.push(session.scene + ':' + o.i);
  out.push(`${env.who ? `**${env.who}** · ` : ''}${fill(pack, c.label, session)}`);
  const from = session.scene;
  applySet(pack, session.vars, c.set, env.rng);
  let res = asResult(c.go);
  let outcome = '';
  if (c.check) {
    const k = check(pack, session, c, env);
    out.push(k.line);
    res = asResult(k.target);
    outcome = k.result;
  }
  applySet(pack, session.vars, res.set, env.rng);
  if (res.text) out.push(renderText(pack, res.text, session, env));
  if (pack.turn && pack.turn.set) applySet(pack, session.vars, pack.turn.set, env.rng);
  const go = ruleTarget(pack, session) || res.go || '';
  session.log.push({ at: env.now || 0, uid: env.uid || 0, n: cmd.n, label: String(c.label).slice(0, 40), roll: session.last.roll, out: outcome, from, to: go || from });
  if (session.log.length > LIM.log) session.log.splice(0, session.log.length - LIM.log);
  if (go) enter(pack, session, go, out, env);
  else {
    // 장면을 옮기지 않는 결과: 같은 장면에서 다시 고릅니다
    const sc = pack.scenes[session.scene];
    if (sc && sc.title) out.push('', `**${fill(pack, sc.title, session)}**`);
  }
  tail(pack, session, out);
  return { session, changed: true, text: out.join('\n').trim() };
}

// ───────────── 판 검사 ─────────────
/** 게임팩 검사: { errors: [], warnings: [], stats } — 만들기(build) 전에 꼭 통과해야 합니다 */
export function lint(pack) {
  const errors = [], warnings = [];
  const E = s => errors.push(s), W = s => warnings.push(s);
  if (!pack || typeof pack !== 'object') return { errors: ['pack.json이 객체가 아닙니다.'], warnings, stats: {} };
  if (pack.gamepack !== ENGINE) E(`"gamepack": ${ENGINE}이 있어야 합니다(엔진 ${ENGINE}판 형식).`);
  if (!ID_RE.test(String(pack.id || ''))) E('id는 영문 소문자·숫자·-로 3~40자여야 합니다(처음과 끝은 -가 아님).');
  else if (!/^gp-/.test(pack.id)) W(`id ‘${pack.id}’ 앞에 gp-를 붙이면 플러그인 목록에서 게임팩인 것을 알아보기 쉽습니다.`);
  const str = (k, max, need) => {
    const v = pack[k];
    if (v == null || v === '') { if (need) E(`${k}이(가) 없습니다.`); return; }
    if (typeof v !== 'string') E(`${k}은(는) 글자여야 합니다.`);
    else if (v.length > max) E(`${k}은(는) ${max}자까지입니다(지금 ${v.length}자).`);
  };
  str('name', 40, true); str('version', 20, true); str('author', 40, true); str('description', LIM.desc, true);
  str('intro', LIM.intro); str('players', 20); str('time', 20);
  if (!TAG_RE.test(String(pack.tag || ''))) E('tag(명령 머리말)는 띄어쓰기·괄호·@·#·:가 없고 숫자로 시작하지 않는 1~6자여야 합니다. 예: "성문"');
  else if (Object.values(WORDS).includes(pack.tag) || ['선택', '판정', 'cc', 'CC'].includes(pack.tag)) E(`tag ‘${pack.tag}’은(는) 다른 명령과 겹칩니다.`);
  else if (/^\d*d\d/i.test(pack.tag)) E(`tag ‘${pack.tag}’은(는) 주사위 식처럼 보여 쓸 수 없습니다.`);
  const vars = Array.isArray(pack.vars) ? pack.vars : [];
  if (pack.vars != null && !Array.isArray(pack.vars)) E('vars는 목록([ ])이어야 합니다.');
  if (vars.length > LIM.vars) E(`vars(값)는 ${LIM.vars}개까지입니다.`);
  const known = new Set();
  vars.forEach((v, i) => {
    const at = `vars[${i}]`;
    if (!v || !VAR_RE.test(String(v.id || ''))) { E(`${at}: id는 영문 소문자로 시작하는 영문 소문자·숫자·_ 20자까지입니다.`); return; }
    if (known.has(v.id)) E(`값 ‘${v.id}’이(가) 두 번 있습니다.`);
    if (SPECIAL.includes(v.id)) E(`값 이름 ‘${v.id}’은(는) 글 채우기({${v.id}})에 이미 쓰여 쓸 수 없습니다.`);
    known.add(v.id);
    ['start', 'min', 'max'].forEach(k => { if (v[k] != null && (!Number.isInteger(v[k]) || Math.abs(v[k]) > LIM.value)) E(`값 ‘${v.id}’의 ${k}는 정수여야 합니다.`); });
    if (v.min != null && v.max != null && v.min > v.max) E(`값 ‘${v.id}’의 min이 max보다 큽니다.`);
    if (v.label != null && (typeof v.label !== 'string' || v.label.length > LIM.varLabel)) E(`값 ‘${v.id}’의 label은 ${LIM.varLabel}자까지입니다.`);
  });
  const scenes = pack.scenes && typeof pack.scenes === 'object' && !Array.isArray(pack.scenes) ? pack.scenes : null;
  if (!scenes) { E('scenes(장면)가 없습니다. { "장면이름": { … } } 모양으로 적습니다.'); return { errors, warnings, stats: {} }; }
  const ids = Object.keys(scenes);
  if (!ids.length) E('장면이 하나도 없습니다.');
  if (ids.length > LIM.scenes) E(`장면은 ${LIM.scenes}개까지입니다.`);
  ids.forEach(id => { if (!SCENE_RE.test(id)) E(`장면 이름 ‘${id}’은(는) 영문 소문자·숫자·_·- 40자까지여야 합니다.`); });
  if (!scenes[pack.start]) E(`start(첫 장면) ‘${pack.start}’이(가) scenes에 없습니다.`);
  // 식 검사
  const expr = (src, at, { dice = false } = {}) => {
    try {
      const info = exprInfo(parseExpr(src));
      info.vars.forEach(v => { if (!known.has(v)) E(`${at}: 값 ‘${v}’이(가) vars에 없습니다.`); });
      if (info.dice && !dice) E(`${at}: 조건·목표값에는 주사위를 쓸 수 없습니다.`);
      return info;
    } catch (e) { E(`${at}: ${e.message}`); return null; }
  };
  const setCheck = (set, at) => {
    if (set == null) return;
    if (typeof set !== 'object' || Array.isArray(set)) { E(`${at}.set은 { "값": "+1" } 모양이어야 합니다.`); return; }
    Object.keys(set).forEach(k => {
      if (!known.has(k)) E(`${at}.set: 값 ‘${k}’이(가) vars에 없습니다.`);
      try { const p = parseSet(set[k]); exprInfo(p.tree).vars.forEach(v => { if (!known.has(v)) E(`${at}.set.${k}: 값 ‘${v}’이(가) vars에 없습니다.`); }); } catch (e) { E(`${at}.set.${k}: ${e.message}`); }
    });
  };
  const fills = (s, at) => {
    String(s).replace(/\{([a-z][a-z0-9_]{0,19})\}/g, (all, id) => { if (!known.has(id) && !SPECIAL.includes(id)) W(`${at}: {${id}}은(는) 채울 값이 없어 그대로 보입니다.`); return all; });
  };
  const textCheck = (t, at, need) => {
    if (t == null || t === '') { if (need) E(`${at}: text가 없습니다.`); return 0; }
    const parts = Array.isArray(t) ? t : [t];
    let len = 0;
    parts.forEach((p, i) => {
      if (p && typeof p === 'object') {
        if (p.if) expr(p.if, `${at}.text[${i}].if`);
        if (typeof p.text !== 'string') E(`${at}.text[${i}]: { "if": …, "text": "…" }의 text가 없습니다.`);
        else { fills(p.text, at); len += p.text.length + 1; }
      } else if (typeof p === 'string') { fills(p, at); len += p.length + 1; } else E(`${at}.text는 글자나 글자 목록이어야 합니다.`);
    });
    if (len > LIM.text) E(`${at}: 글이 ${LIM.text}자를 넘습니다(${len}자). 장면을 나누세요.`);
    return len;
  };
  const edges = new Map(ids.map(id => [id, new Set()]));
  const target = (t, at, from, allowStay) => {
    if (t == null) { if (!allowStay) E(`${at}: 갈 장면이 없습니다.`); return; }
    const r = typeof t === 'string' ? { go: t } : t;
    if (typeof r !== 'object' || Array.isArray(r)) { E(`${at}: 장면 이름이나 { "go": …, "set": …, "text": … }여야 합니다.`); return; }
    if (r.go != null) { if (!scenes[r.go]) E(`${at}: 장면 ‘${r.go}’이(가) 없습니다.`); else edges.get(from) && edges.get(from).add(r.go); }
    else if (!allowStay) E(`${at}: go(갈 장면)가 없습니다.`);
    setCheck(r.set, at);
    if (r.text != null) textCheck(r.text, at);
  };
  let endings = 0;
  ids.forEach(id => {
    const sc = scenes[id];
    const at = `scenes.${id}`;
    if (!sc || typeof sc !== 'object') { E(`${at}: 장면은 { … }여야 합니다.`); return; }
    if (sc.title != null && (typeof sc.title !== 'string' || sc.title.length > LIM.title)) E(`${at}: title은 ${LIM.title}자까지입니다.`);
    const tlen = textCheck(sc.text, at, true);
    setCheck(sc.set, at);
    const ch = sc.choices;
    if (sc.end) {
      endings++;
      if (ch && ch.length) W(`${at}: 결말(end) 장면의 choices는 쓰이지 않습니다.`);
      if (typeof sc.end !== 'string' && sc.end !== true) E(`${at}: end는 결말 이름(글자)이나 true여야 합니다.`);
      else if (typeof sc.end === 'string' && sc.end.length > LIM.title) E(`${at}: 결말 이름은 ${LIM.title}자까지입니다.`);
      return;
    }
    if (sc.next != null) {
      if (!scenes[sc.next]) E(`${at}.next: 장면 ‘${sc.next}’이(가) 없습니다.`); else edges.get(id).add(sc.next);
      if (ch && ch.length) W(`${at}: next가 있으면 choices는 쓰이지 않습니다.`);
      return;
    }
    if (!Array.isArray(ch) || !ch.length) { E(`${at}: choices(선택지), next(이어질 장면), end(결말) 중 하나가 있어야 합니다.`); return; }
    if (ch.length > LIM.choices) E(`${at}: 선택지는 ${LIM.choices}개까지입니다.`);
    let free = 0, longest = 0;
    ch.forEach((c, i) => {
      const cat = `${at}.choices[${i}]`;
      if (!c || typeof c.label !== 'string' || !c.label.trim()) { E(`${cat}: label이 없습니다.`); return; }
      if (c.label.length > LIM.label) E(`${cat}: label은 ${LIM.label}자까지입니다.`);
      longest = Math.max(longest, c.label.length);
      fills(c.label, cat);
      if (c.if) expr(c.if, `${cat}.if`);
      if (!c.if && !c.once) free++;
      setCheck(c.set, cat);
      if (c.check) {
        const k = c.check;
        if (c.go != null) W(`${cat}: check가 있으면 go 대신 판정 결과(success·fail 등)로 갑니다.`);
        expr(k.dice || pack.dice || '1d100', `${cat}.check.dice`, { dice: true });
        if (k.label != null && String(k.label).length > 12) E(`${cat}.check.label은 12자까지입니다.`);
        if (Array.isArray(k.bands)) {
          if (!k.bands.length || k.bands.length > LIM.bands) E(`${cat}.check.bands는 1~${LIM.bands}개입니다.`);
          let prev = Infinity, fallback = false;
          k.bands.forEach((b, bi) => {
            const bat = `${cat}.check.bands[${bi}]`;
            if (fallback) W(`${bat}: 앞의 구간(min 없음)이 나머지를 모두 받아 이 구간은 쓰이지 않습니다.`);
            if (b.min == null) fallback = true;
            else if (!Number.isInteger(b.min)) E(`${bat}.min은 정수여야 합니다.`);
            else { if (b.min >= prev) W(`${bat}: 구간은 큰 min부터 적습니다(위에서부터 처음 맞는 구간을 씀).`); prev = b.min; }
            target(b, bat, id, true);
          });
          if (!fallback) E(`${cat}.check.bands: 마지막에 min이 없는 구간(나머지 모두)이 있어야 합니다.`);
        } else {
          if (k.target == null) E(`${cat}.check.target(목표값)이 없습니다.`);
          else expr(String(k.target), `${cat}.check.target`);
          if (k.rule != null && !['under', 'over'].includes(k.rule)) E(`${cat}.check.rule은 under(목표 이하 성공)나 over(목표 이상 성공)입니다.`);
          ['critical', 'fumble'].forEach(q => { if (k[q] != null && !Number.isInteger(k[q])) E(`${cat}.check.${q}는 정수(주사위 눈)여야 합니다.`); });
          if (c.success == null) E(`${cat}: success(성공했을 때)가 없습니다.`);
          if (c.fail == null) E(`${cat}: fail(실패했을 때)이 없습니다.`);
          RESULT_KEYS.forEach(q => { if (c[q] != null) target(c[q], `${cat}.${q}`, id, true); });
          if (c.critical != null && k.critical == null) W(`${cat}: critical 결과가 있지만 check.critical(대성공 눈)이 없어 쓰이지 않습니다.`);
          if (c.fumble != null && k.fumble == null) W(`${cat}: fumble 결과가 있지만 check.fumble(대실패 눈)이 없어 쓰이지 않습니다.`);
        }
      } else target(c.go, `${cat}.go`, id, c.go != null && typeof c.go === 'object'); // { text, set }만 있으면 이 장면에 머묾
    });
    if (!free) W(`${at}: 모든 선택지에 조건(if)이나 한 번만(once)이 있어, 고를 것이 없어질 수 있습니다. 조건 없는 선택지를 하나 두세요.`);
    // 봇 답글 길이(제목·글·선택지·값): 너무 길면 잘립니다
    const est = tlen + (sc.title || '').length + ch.length * (longest + pack.tag.length + 8) + 160;
    if (est > LIM.reply) E(`${at}: 봇 답글이 ${LIM.reply}자를 넘을 수 있습니다(약 ${est}자). 글을 줄이거나 장면을 나누세요.`);
    else if (est > 1500) W(`${at}: 봇 답글이 깁니다(약 ${est}자). 타래에서 읽기 편하게 장면을 나누는 것을 생각해 보세요.`);
  });
  const rules = Array.isArray(pack.rules) ? pack.rules : [];
  if (pack.rules != null && !Array.isArray(pack.rules)) E('rules는 목록이어야 합니다.');
  if (rules.length > LIM.rules) E(`rules는 ${LIM.rules}개까지입니다.`);
  rules.forEach((r, i) => {
    if (!r || !r.if) { E(`rules[${i}]: if가 없습니다.`); return; }
    expr(r.if, `rules[${i}].if`);
    if (!scenes[r.go]) E(`rules[${i}].go: 장면 ‘${r.go}’이(가) 없습니다.`);
  });
  if (pack.turn != null) { if (typeof pack.turn !== 'object') E('turn은 { "set": { … } } 모양입니다.'); else setCheck(pack.turn.set, 'turn'); }
  if (pack.dice != null) expr(pack.dice, 'dice', { dice: true });
  // 닿는 장면·결말
  const reach = new Set();
  const queue = scenes[pack.start] ? [pack.start] : [];
  rules.forEach(r => { if (scenes[r.go]) queue.push(r.go); }); // 규칙은 어디서든 갈 수 있음
  while (queue.length) {
    const s = queue.shift();
    if (reach.has(s)) continue;
    reach.add(s);
    (edges.get(s) || []).forEach(x => queue.push(x));
  }
  ids.filter(id => !reach.has(id)).forEach(id => W(`장면 ‘${id}’에는 어디서도 갈 수 없습니다.`));
  const reachEnd = ids.filter(id => reach.has(id) && scenes[id] && scenes[id].end).length;
  if (!endings) E('결말(end가 있는 장면)이 하나도 없습니다.');
  else if (!reachEnd) E('첫 장면에서 닿을 수 있는 결말이 없습니다.');
  // 결말에 닿지 못하고 맴도는 장면(나가는 길이 모두 결말에 닿지 않음)
  const canEnd = new Set(ids.filter(id => scenes[id] && scenes[id].end));
  let grew = true;
  while (grew) { grew = false; ids.forEach(id => { if (!canEnd.has(id) && [...(edges.get(id) || [])].some(x => canEnd.has(x))) { canEnd.add(id); grew = true; } }); }
  ids.filter(id => reach.has(id) && !canEnd.has(id)).forEach(id => W(`장면 ‘${id}’에서는 어떤 결말에도 닿을 수 없습니다(맴돌기).`));
  return { errors, warnings, stats: { scenes: ids.length, endings, reachable: reach.size, vars: vars.length } };
}

/** 글 아래 선택 단추용: [{ n, label, check(판정 이름) }] */
export function choiceView(pack, session) {
  return offers(pack, session).map(o => ({ n: o.n, label: fill(pack, o.choice.label, session), check: o.choice.check ? String(o.choice.check.label || '판정') : '' }));
}
/** 보이는 값: [{ label, value, max }] */
export function statusItems(pack, session) {
  return (pack.vars || []).filter(v => v.label && v.show !== false).map(v => ({ label: v.label, value: session.vars[v.id], max: v.max != null && v.showMax !== false ? v.max : null }));
}
/** 장면 제목(채움) */
export function sceneTitle(pack, session) {
  const sc = pack.scenes[session.scene];
  return sc && sc.title ? fill(pack, sc.title, session) : '';
}

/** 장면 지도(만든 사람용): [{ id, title, end, to: [{ to, how }] }] */
export function sceneMap(pack) {
  return Object.keys(pack.scenes || {}).map(id => {
    const sc = pack.scenes[id];
    const to = [];
    const add = (t, how) => { const r = typeof t === 'string' ? { go: t } : t || {}; if (r.go) to.push({ to: r.go, how }); };
    if (sc.next) add(sc.next, '이어짐');
    (sc.choices || []).forEach((c, i) => {
      const h = `${i + 1}. ${c.label}`;
      if (c.check && Array.isArray(c.check.bands)) c.check.bands.forEach(b => add(b, `${h} · ${b.label || (b.min != null ? b.min + ' 이상' : '나머지')}`));
      else if (c.check) RESULT_KEYS.forEach(k => { if (c[k] != null) add(c[k], `${h} · ${RESULT_NAME[k]}`); });
      else add(c.go, h);
    });
    return { id, title: sc.title || '', end: sc.end ? String(sc.end === true ? '끝' : sc.end) : '', to };
  });
}

/** 시험 놀이용으로 늘 같은 순서의 난수(씨앗 seed) */
export function seededRng(seed) {
  let a = (Number(seed) >>> 0) || 1;
  return n => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
}
// ───── 엔진 끝 ─────

export const PACK = {
  "$schema": "../../gamepack/pack.schema.json",
  "gamepack": 1,
  "id": "gp-north-gate",
  "name": "북쪽 성문의 밤",
  "version": "1.0.0",
  "author": "리치",
  "description": "게임팩 표준안. 눈보라 치는 밤, 닫힌 북쪽 성문을 넘어 새벽 전에 영주에게 봉인된 편지를 전합니다. 주사위 판정과 선택에 따라 결말 다섯 가지로 갈립니다.",
  "tag": "성문",
  "intro": "눈보라가 몰아치는 밤, 당신은 봉인된 편지를 품고 북쪽 성문 앞에 섰습니다. 편지는 새벽 종이 울리기 전에 영주의 손에 들어가야 합니다.\n성문은 닫혔고, 밤은 짧으며, 추위는 체력을 깎아 갑니다. 문을 두드릴지, 성벽을 오를지, 얼어붙은 배수로를 지날지는 타래의 두 사람이 고릅니다.\n선택 하나마다 밤이 한 칸씩 줄어듭니다. 체력이 다하거나 밤이 다 가기 전에 끝을 보세요.",
  "players": "1~2명",
  "time": "20~40분",
  "dice": "1d100",
  "vars": [
    {
      "id": "hp",
      "label": "체력",
      "start": 6,
      "min": 0,
      "max": 6
    },
    {
      "id": "night",
      "label": "남은 밤",
      "start": 12,
      "min": 0,
      "max": 12,
      "showMax": false
    },
    {
      "id": "torch",
      "label": "횃불",
      "start": 1,
      "min": 0,
      "max": 1,
      "showMax": false
    },
    {
      "id": "coin",
      "label": "은화",
      "start": 2,
      "min": 0,
      "showMax": false
    },
    {
      "id": "trust",
      "label": "신뢰",
      "start": 0,
      "min": -3,
      "max": 5,
      "showMax": false
    },
    {
      "id": "seal",
      "start": 1,
      "min": 0,
      "max": 1
    }
  ],
  "turn": {
    "set": {
      "night": "-1"
    }
  },
  "rules": [
    {
      "if": "hp <= 0",
      "go": "end_frozen"
    },
    {
      "if": "night <= 0",
      "go": "end_dawn"
    }
  ],
  "start": "gate",
  "scenes": {
    "gate": {
      "title": "닫힌 성문",
      "text": [
        "눈발이 옆으로 날린다. 북쪽 성문은 쇠빗장을 지른 채 입을 다물었고, 망루 꼭대기에서만 희미한 불빛이 흔들린다.",
        {
          "if": "torch == 0",
          "text": "횃불은 이미 꺼졌다. 성벽의 돌 틈이 어둠에 묻혀 보이지 않는다."
        },
        {
          "if": "torch >= 1",
          "text": "{who}의 손에 들린 횃불이 바람에 꺾이며 성벽의 돌 틈을 비춘다."
        }
      ],
      "choices": [
        {
          "label": "성문의 쪽창을 두드린다",
          "go": "knock"
        },
        {
          "label": "성벽의 돌 틈을 짚고 오른다",
          "check": {
            "label": "등반",
            "dice": "1d100",
            "target": "35 + torch * 15",
            "rule": "under",
            "critical": 5,
            "fumble": 96
          },
          "critical": {
            "go": "wall_top",
            "text": "발끝이 먼저 길을 안다. 숨소리 하나 흘리지 않고 성벽 위에 닿았다."
          },
          "success": "wall_top",
          "fail": {
            "set": {
              "hp": "-1"
            },
            "text": "얼음 낀 돌에서 손이 미끄러졌다. 눈더미에 등을 찧었다."
          },
          "fumble": "wall_fall"
        },
        {
          "label": "횃불을 크게 흔들어 망루에 신호한다",
          "if": "torch >= 1",
          "set": {
            "torch": "-1"
          },
          "go": "signal"
        },
        {
          "label": "성벽 아래 배수로를 살핀다",
          "once": true,
          "go": "drain"
        }
      ]
    },
    "knock": {
      "title": "쪽창",
      "text": [
        "쪽창이 덜컹 열리고, 털모자를 눌러쓴 경비병의 얼굴이 반쯤 드러난다. \"이 밤에 누구요.\"",
        {
          "if": "trust >= 1",
          "text": "경비병의 눈빛이 아까보다 조금 누그러져 있다."
        }
      ],
      "choices": [
        {
          "label": "영주께 전할 편지를 가진 전령이라고 밝힌다",
          "check": {
            "label": "설득",
            "dice": "2d6 + trust",
            "bands": [
              {
                "min": 10,
                "label": "완전한 성공",
                "go": "gate_open",
                "set": {
                  "trust": "+1"
                }
              },
              {
                "min": 7,
                "label": "부분 성공",
                "go": "toll"
              },
              {
                "label": "실패",
                "go": "gate",
                "set": {
                  "trust": "-1"
                },
                "text": "\"편지라면 아침에 가져오시오.\" 쪽창이 탁 닫혔다."
              }
            ]
          }
        },
        {
          "label": "말없이 은화 한 닢을 쪽창에 밀어 넣는다",
          "if": "coin >= 1",
          "set": {
            "coin": "-1",
            "trust": "+1"
          },
          "go": "gate_open"
        },
        {
          "label": "물러나 다른 길을 찾는다",
          "go": "gate"
        }
      ]
    },
    "toll": {
      "title": "밤 통행세",
      "text": "\"규칙은 규칙이오. 해가 진 뒤에 문을 열려면 은화 두 닢.\" 경비병이 장갑 낀 손바닥을 내민다.",
      "choices": [
        {
          "label": "은화 두 닢을 낸다",
          "if": "coin >= 2",
          "set": {
            "coin": "-2"
          },
          "go": "gate_open"
        },
        {
          "label": "가진 것을 모두 내밀며 사정한다",
          "if": "coin == 1",
          "set": {
            "coin": "=0",
            "trust": "+1"
          },
          "go": "gate_open"
        },
        {
          "label": "돈이 없다고 털어놓는다",
          "set": {
            "trust": "-1"
          },
          "go": {
            "go": "gate",
            "text": "\"그럼 아침까지 기다리시오.\" 쪽창이 닫혔다."
          }
        }
      ]
    },
    "signal": {
      "title": "불빛의 대답",
      "text": "횃불이 원을 그리자 망루의 불빛이 세 번 깜빡여 대답한다. 누군가 이 밤에 깨어 지켜보고 있다는 뜻이다. 마지막 불씨가 눈 속에 꺼졌다.",
      "set": {
        "trust": "+1"
      },
      "next": "knock"
    },
    "drain": {
      "title": "얼어붙은 배수로",
      "text": "성벽 밑동, 녹은 눈이 빠져나가는 배수로가 녹슨 쇠창살로 막혀 있다. 창살 한 줄이 헐거워 보인다.",
      "choices": [
        {
          "label": "헐거운 창살을 힘껏 비틀어 뽑는다",
          "check": {
            "label": "힘",
            "dice": "1d20",
            "target": 12,
            "rule": "over",
            "critical": 20,
            "fumble": 1
          },
          "critical": {
            "go": "drain_in",
            "text": "창살이 통째로 빠졌다. 소리도 거의 나지 않았다."
          },
          "success": "drain_in",
          "fail": {
            "set": {
              "hp": "-1"
            },
            "text": "창살은 꿈쩍도 하지 않는다. 언 쇠에 손바닥 살갗이 들러붙었다."
          },
          "fumble": {
            "go": "gate",
            "set": {
              "hp": "-2"
            },
            "text": "발이 미끄러져 얼음물에 허리까지 빠졌다. 간신히 기어 나왔다."
          }
        },
        {
          "label": "포기하고 성문 앞으로 돌아간다",
          "go": "gate"
        }
      ]
    },
    "drain_in": {
      "title": "배수로 안",
      "text": [
        "무릎으로 기어 들어간 배수로는 생각보다 길다. 머리 위로 성벽의 무게가 느껴진다.",
        {
          "if": "torch == 0",
          "text": "빛이 없어 손으로 벽을 더듬으며 나아간다. 품 안의 편지가 젖지 않게 몸을 웅크린다."
        }
      ],
      "choices": [
        {
          "label": "편지를 품에 단단히 안고 끝까지 기어간다",
          "check": {
            "label": "인내",
            "target": 60,
            "critical": 10,
            "fumble": 95
          },
          "critical": "drain_out",
          "success": "drain_out",
          "fail": {
            "go": "drain_out",
            "set": {
              "hp": "-1"
            },
            "text": "찬물이 소매로 스며들어 온몸이 떨린다."
          },
          "fumble": {
            "go": "drain_out",
            "set": {
              "hp": "-1",
              "seal": "=0"
            },
            "text": "물웅덩이에 엎어졌다. 편지의 봉인이 물에 번졌다."
          }
        }
      ]
    },
    "drain_out": {
      "title": "안뜰 뒤편",
      "text": "배수로 끝, 쇠살대를 밀어 올리자 마구간 뒤편의 눈 쌓인 안뜰이 나온다. 아무도 보지 못했다.",
      "next": "courtyard"
    },
    "wall_top": {
      "title": "성벽 위",
      "text": "성벽 위는 바람이 더 세다. 발아래로 잠든 안뜰이, 오른편으로 불 켜진 망루가 보인다.",
      "choices": [
        {
          "label": "그림자를 따라 안뜰로 내려간다",
          "check": {
            "label": "은신",
            "target": 50,
            "critical": 5,
            "fumble": 96
          },
          "success": "courtyard",
          "fail": "caught",
          "fumble": {
            "go": "caught",
            "set": {
              "hp": "-1"
            },
            "text": "디딘 돌이 빠지며 굴러떨어졌다."
          }
        },
        {
          "label": "망루로 다가가 말을 건다",
          "go": "watch"
        }
      ]
    },
    "wall_fall": {
      "title": "추락",
      "text": "돌 틈에서 발이 빠졌다. 세상이 한 바퀴 돌고, 깊은 눈더미가 몸을 받아 냈다. 숨이 멎을 듯 아프다.",
      "set": {
        "hp": "-1d3"
      },
      "next": "gate"
    },
    "watch": {
      "title": "망루의 노병",
      "text": [
        "망루 안에는 수염이 하얗게 언 노병이 화로를 끼고 앉아 있다. \"성벽으로 오는 손님은 오랜만이군.\"",
        {
          "if": "trust >= 1",
          "text": "\"아까 불빛으로 신호한 게 자넨가.\" 노병이 웃는다."
        }
      ],
      "choices": [
        {
          "label": "편지와 사정을 솔직하게 털어놓는다",
          "if": "trust >= 1",
          "set": {
            "trust": "+1"
          },
          "go": "gate_open"
        },
        {
          "label": "순찰 나온 기사라고 둘러댄다",
          "check": {
            "label": "속임",
            "dice": "2d6",
            "bands": [
              {
                "min": 9,
                "label": "속아 넘어감",
                "go": "courtyard"
              },
              {
                "label": "들킴",
                "go": "caught"
              }
            ]
          }
        },
        {
          "label": "화로에 손을 녹이며 이야기를 듣는다",
          "once": true,
          "set": {
            "hp": "+1",
            "trust": "+1"
          },
          "go": {
            "text": "노병은 영주가 동이 트면 남쪽 영지로 떠난다고 일러 준다."
          }
        }
      ]
    },
    "gate_open": {
      "title": "열린 문",
      "text": "쇠빗장이 끼익 소리를 내며 물러난다. 문틈으로 안뜰의 따뜻한 불빛이 새어 나온다.",
      "next": "courtyard"
    },
    "courtyard": {
      "title": "안뜰",
      "text": [
        "안뜰의 모닥불이 사그라들고 있다. 그 너머로 영주관의 높은 창 하나에만 불이 켜져 있다.",
        {
          "if": "trust >= 2",
          "text": "지나가던 경비병이 고개를 끄덕여 영주관 쪽을 가리킨다."
        },
        {
          "if": "night <= 3",
          "text": "동쪽 하늘이 벌써 잿빛으로 묽어진다."
        }
      ],
      "choices": [
        {
          "label": "영주관으로 곧장 달려간다",
          "go": "keep"
        },
        {
          "label": "모닥불 곁에서 잠시 몸을 녹인다",
          "once": true,
          "set": {
            "hp": "+2"
          },
          "go": {
            "text": "언 손가락에 감각이 돌아온다. 체력 {hp}."
          }
        }
      ]
    },
    "caught": {
      "title": "붙잡힘",
      "text": "등 뒤에서 창끝이 옷깃을 건드린다. \"거기 서라. 성벽을 넘어온 자는 첩자로 다스린다.\"",
      "choices": [
        {
          "label": "봉인된 편지를 보여 주며 사정한다",
          "check": {
            "label": "설득",
            "dice": "2d6 + trust + seal",
            "bands": [
              {
                "min": 8,
                "label": "믿어 줌",
                "go": "escort"
              },
              {
                "label": "믿지 않음",
                "go": "end_cell"
              }
            ]
          }
        },
        {
          "label": "경비병을 밀치고 영주관으로 내달린다",
          "check": {
            "label": "달리기",
            "target": 40,
            "critical": 5,
            "fumble": 96
          },
          "success": "keep",
          "fail": {
            "go": "end_cell",
            "set": {
              "hp": "-1"
            }
          }
        }
      ]
    },
    "escort": {
      "title": "호위",
      "text": "경비병이 봉인을 확인하고 창을 거둔다. \"영주관까지 모시겠소. 서두르시오.\"",
      "set": {
        "trust": "+1"
      },
      "next": "keep"
    },
    "keep": {
      "title": "영주관 앞",
      "text": [
        "영주관의 문지기가 길을 막아선다. 계단 위 창 너머로 여행 채비를 하는 그림자들이 오간다.",
        {
          "if": "seal == 0",
          "text": "번진 봉인을 본 문지기가 눈살을 찌푸린다."
        }
      ],
      "choices": [
        {
          "label": "새벽 종 전에 편지를 전한다",
          "if": "night >= 3 && seal == 1",
          "go": "end_good"
        },
        {
          "label": "번진 봉인이지만 편지를 내민다",
          "if": "seal == 0",
          "go": "end_late"
        },
        {
          "label": "숨이 턱까지 차오른 채 편지를 내민다",
          "if": "night < 3 && seal == 1",
          "go": "end_late"
        },
        {
          "label": "숨을 고르며 문지기에게 사정을 설명한다",
          "set": {
            "trust": "+1"
          },
          "go": {
            "text": "문지기가 머뭇거리며 안쪽에 사람을 보냈다."
          }
        }
      ]
    },
    "end_good": {
      "title": "새벽의 전령",
      "text": "영주는 봉인을 뜯고 편지를 단숨에 읽는다. \"아직 늦지 않았다.\" 떠날 채비를 하던 행렬이 멈추고, 새벽 종이 울리기 전 영주관에 다시 불이 켜진다.",
      "end": "좋은 결말"
    },
    "end_late": {
      "title": "늦은 전언",
      "text": "편지는 영주의 손에 닿았다. 그러나 행렬은 이미 남쪽 길로 떠난 뒤였고, 영주는 말없이 편지를 접어 품에 넣는다.",
      "end": "아쉬운 결말"
    },
    "end_dawn": {
      "title": "열린 아침",
      "text": "새벽 종이 울리고 북쪽 성문이 저절로 열린다. 사람들은 아무 일 없었다는 듯 오가고, 품 안의 편지만 무겁다.",
      "end": "시간 초과"
    },
    "end_frozen": {
      "title": "얼어붙은 밤",
      "text": "손끝의 감각이 사라지고, 눈송이가 속눈썹에 쌓인다. 마지막으로 본 것은 망루의 희미한 불빛이었다.",
      "end": "쓰러짐"
    },
    "end_cell": {
      "title": "감옥의 밤",
      "text": "차가운 감방 문이 닫힌다. 편지는 압수되었고, 창살 너머로 새벽 종소리가 멀리 들린다.",
      "end": "붙잡힌 결말"
    }
  }
};
const KEY = root => 's:' + root;
const CMD = commandPattern(PACK.tag);
const NEED_UPDATE = `‘${PACK.name}’을(를) 하려면 리치를 최신 판으로 업데이트해야 합니다. 사이트를 관리하는 멤버에게 리치의 [업데이트 받기]를 부탁해 주세요.`;
const posInt = x => { const n = Number(x); if (!Number.isInteger(n) || n <= 0) throw new Error('타래 번호가 올바르지 않습니다.'); return n; };
const CMD_ALL = new RegExp(CMD.source, 'gu');
// 타래 첫 줄(봇 부르기·게임 명령은 빼고)
const line1 = s => String(s || '').replace(CMD_ALL, '').replace(/(^|\s)@[A-Za-z0-9_]+(?=\s|$)/g, '$1').replace(/\*\*|__/g, '')
  .split('\n').map(x => x.trim()).find(Boolean) || '';
/** 그 구분에서의 이름(ctx.persona는 비동기) */
const nameOf = async (ctx, uid, au) => { try { const p = typeof ctx.persona === 'function' ? await ctx.persona(uid, au || 0) : null; return p ? p.displayName : ''; } catch (e) { return ''; } };

/** 진행 중인 게임 요약(게임 화면용) */
async function summary(ctx, root, s, post) {
  const players = (await Promise.all((s.players || []).slice(0, 8).map(uid => nameOf(ctx, uid, s.au)))).filter(Boolean);
  return {
    root, au: s.au || 0, turn: s.turn || 0, start: s.start || 0, at: s.at || 0,
    scene: sceneTitle(PACK, s), ended: s.ended ? s.ended.title : '',
    stats: statusItems(PACK, s), players,
    excerpt: (post.cw ? '[CW] ' + post.cw : line1(post.content) || '타래').slice(0, 60),
  };
}

export default {
  botCommands: [{
    pattern: CMD,
    run(m, { randInt, state }) {
      if (!state) return '';
      if (!state.root) return NEED_UPDATE;
      const r = play(PACK, state.session, parseCommand(m), { who: state.who, uid: state.uid, au: state.au, rootId: state.root, postId: state.postId, now: state.now, rng: randInt });
      if (r.changed) { state.session = r.session; state.changed = true; }
      return r.text;
    },
  }],
  // 이 게임팩의 명령이 있는 글이면 그 타래의 게임을 읽어 둡니다
  async botPrepare(ctx, info) {
    if (!CMD.test(String(info.text || ''))) return null;
    if (!info.rootId) return { root: 0 };
    const s = await ctx.kv.get(KEY(info.rootId));
    return {
      root: info.rootId, postId: info.postId || 0, au: info.au || 0, uid: info.userId, who: await nameOf(ctx, info.userId, info.au),
      now: ctx.now(), session: s && s.pack === PACK.id ? s : null, prevBot: s && s.bot ? s.bot : 0, changed: false,
    };
  },
  async botCommit(ctx, state) {
    if (!state || !state.changed || !state.root) return;
    if (state.session) await ctx.kv.put(KEY(state.root), state.session);
    else await ctx.kv.del(KEY(state.root));
    if (state.prevBot) await ctx.touchPost(state.prevBot); // 앞 장면 글 아래의 선택 단추를 거둠
    ctx.touch();
  },
  // 타래의 지금 장면 글(가장 최근에 장면을 답한 봇 글)에 선택지를 붙입니다
  async decoratePosts(ctx, posts) {
    const bots = posts.filter(p => p && !p.deleted && p.replyToId && p.rootId && !ctx.isMember(p.userId));
    if (!bots.length) return;
    const got = await ctx.kv.getMany([...new Set(bots.map(p => KEY(p.rootId)))]);
    for (const p of bots) {
      const s = got[KEY(p.rootId)];
      if (!s || s.pack !== PACK.id || !s.last || s.last.post !== p.replyToId) continue;
      ctx.setExt(p, { cur: 1, scene: sceneTitle(PACK, s), ended: s.ended ? s.ended.title : '', choices: choiceView(PACK, s) });
      if (s.bot !== p.id) { s.bot = p.id; await ctx.kv.put(KEY(p.rootId), s); } // 다음 장면 때 이 글의 단추를 거두려고 기억
    }
  },
  api: {
    /** 게임팩 소개 */
    info() {
      const ends = Object.keys(PACK.scenes).map(k => PACK.scenes[k]).filter(sc => sc.end).map(sc => String(sc.end === true ? '끝' : sc.end));
      return {
        id: PACK.id, name: PACK.name, tag: PACK.tag, version: PACK.version, author: PACK.author, description: PACK.description,
        intro: PACK.intro || '', players: PACK.players || '', time: PACK.time || '', engine: ENGINE_VERSION,
        scenes: Object.keys(PACK.scenes).length, endings: [...new Set(ends)].length,
        vars: (PACK.vars || []).filter(v => v.label && v.show !== false).map(v => ({ label: v.label, start: v.start || 0, max: v.max != null ? v.max : null })),
      };
    },
    /** 이 사이트에서 진행 중이거나 끝난 게임(내가 볼 수 있는 타래만) */
    async sessions(ctx) {
      const keys = (await ctx.kv.list('s:')).slice(0, 300);
      const got = await ctx.kv.getMany(keys);
      const out = [];
      for (const k of keys) {
        const s = got[k];
        if (!s || s.pack !== PACK.id) continue;
        const post = await ctx.post(Number(k.slice(2)));
        if (!post || post.deleted) continue;
        out.push(await summary(ctx, Number(k.slice(2)), s, post));
      }
      return out.sort((a, b) => b.at - a.at).slice(0, 100);
    },
    /** 그만두기(멤버 누구나) */
    async stop(ctx, root) {
      root = posInt(root);
      const post = await ctx.post(root);
      if (!post) throw new Error('타래를 찾을 수 없습니다.');
      const s = await ctx.kv.get(KEY(root));
      if (!s) return false;
      await ctx.kv.del(KEY(root));
      if (s.bot) await ctx.touchPost(s.bot);
      ctx.touch();
      return true;
    },
    /** 만든 사람용: 장면 지도와 검사 결과(줄거리가 보입니다) */
    map() {
      const l = lint(PACK);
      return { scenes: sceneMap(PACK), start: PACK.start, warnings: l.warnings, errors: l.errors };
    },
  },
};
