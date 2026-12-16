// 리치 게임팩 엔진(1판) — 주사위 판정과 그 결과에 따른 장면 진행
//
// 이 파일은 두 곳에서 쓰입니다.
//  1) tools/gamepack.mjs가 불러 판 검사(check)와 시험 놀이(play)에 씁니다.
//  2) 게임팩을 만들 때(build) 이 내용이 그대로 게임팩의 server.js에 들어갑니다.
// 그래서 다른 파일을 불러오지(import) 않고, Node와 Cloudflare Workers 어디서나 도는 함수만 씁니다.
// 엔진을 고치면 ENGINE_VERSION을 올리고 `node tools/gamepack.mjs build --all`로 모든 게임팩을 다시 만듭니다.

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
