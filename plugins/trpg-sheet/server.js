// TRPG 시트(서버)
// 멤버가 구분마다 캐릭터 시트를 둡니다: 저장소 값 s:<구분>:<멤버 번호> = { items: [{ k: 이름, v: 값, max: 최대(없으면 없음) }], palette: 채팅 팔레트(줄마다 명령), at }
// 시트는 멤버 모두가 볼 수 있고, 고치는 것은 자기 시트만입니다.
//
// 자동봇(@봇을 부른 글)에서:
//   [1d100<={근력}]  [2d6+{근력}/2]  [1d20+{민첩}>=15]   변수({이름})를 넣어 굴리고, 비교가 있으면 성공·실패
//   [CC<={근력}]  [CC(1)<={근력}]  [CC(-1)<=50]         크툴루의 부름 7판: 보너스(+)·페널티(-) 주사위, 대성공·극단적·어려운·보통 성공·실패·대실패
//   [{HP}]  [{HP} {MP}]                                 지금 값 보기
//   :HP-3  :SAN-1d6  :MP+2  :행운=50                   값 바꾸기(띄어쓰기나 줄 앞에서)
// 글을 쓴 사람의 그 구분 시트를 쓰고, 그 구분에 시트가 없으면 기본 구분 시트를 씁니다.

export const LIM = { items: 100, value: 99999, palette: 4000, lines: 100, lineLen: 200, expr: 100, dice: 100, faces: 10000, totalDice: 200 };
// 이름: 띄어쓰기와 계산 기호를 뺀 1~20자(변수로 부를 수 있도록)
export const NAME_RE = /^[^\s{}[\]()<>=+\-*/:：,，!·]{1,20}$/u;
const key = (au, uid) => `s:${au}:${uid}`;
const nf = n => Number(n).toLocaleString('ko-KR');
const lc = s => String(s).toLowerCase();

/** 화면이 보낸 시트 정리(틀리면 오류) */
export function cleanSheet(d) {
  if (!d || typeof d !== 'object') throw new Error('시트 내용이 올바르지 않습니다.');
  const list = Array.isArray(d.items) ? d.items : [];
  if (list.length > LIM.items) throw new Error(`스탯은 ${LIM.items}개까지 적을 수 있습니다.`);
  const seen = new Set();
  const int = (x, what, name) => {
    const n = Number(x);
    if (!Number.isInteger(n) || Math.abs(n) > LIM.value) throw new Error(`‘${name}’의 ${what}은(는) -${nf(LIM.value)}~${nf(LIM.value)} 사이의 정수로 적어 주세요.`);
    return n;
  };
  const items = list.map(it => {
    const k = String((it && it.k) || '').trim();
    if (!NAME_RE.test(k)) throw new Error(`스탯 이름 ‘${k.slice(0, 20)}’은(는) 쓸 수 없습니다. 띄어쓰기와 { } [ ] ( ) < > = + - * / : , 없이 20자까지 적어 주세요.`);
    if (/^\d/.test(k) || /^\d*d\d/i.test(k) || /^cc/i.test(k)) throw new Error(`스탯 이름 ‘${k}’은(는) 숫자·주사위(2d6)·CC로 시작할 수 없습니다.`);
    if (seen.has(lc(k))) throw new Error(`스탯 이름 ‘${k}’이(가) 두 번 있습니다.`);
    seen.add(lc(k));
    const out = { k, v: int(it.v, '값', k) };
    if (it.max != null && it.max !== '') out.max = int(it.max, '최대', k);
    return out;
  });
  const lines = String(d.palette == null ? '' : d.palette).replace(/\r/g, '').split('\n').map(s => s.replace(/\s+$/, '')).filter(s => s.trim());
  if (lines.length > LIM.lines) throw new Error(`채팅 팔레트는 ${LIM.lines}줄까지 적을 수 있습니다.`);
  if (lines.some(s => s.length > LIM.lineLen)) throw new Error(`채팅 팔레트 한 줄은 ${LIM.lineLen}자까지입니다.`);
  const palette = lines.join('\n');
  if (palette.length > LIM.palette) throw new Error(`채팅 팔레트는 ${nf(LIM.palette)}자까지입니다.`);
  return { items, palette };
}
const viewSheet = s => (s ? { items: Array.isArray(s.items) ? s.items : [], palette: String(s.palette || ''), at: Number(s.at) || 0 } : null);

// ───── 계산 ─────
// 식: 숫자, 주사위(2d6, d20), 변수({근력} 또는 근력), + - * /(나눗셈은 내림), 괄호. 비교: <= >= < > = !=
const CMP = { '<=': (a, b) => a <= b, '>=': (a, b) => a >= b, '<': (a, b) => a < b, '>': (a, b) => a > b, '=': (a, b) => a === b, '!=': (a, b) => a !== b };
const CMP_SHOW = { '<=': '≤', '>=': '≥', '<': '<', '>': '>', '=': '=', '!=': '≠' };
class CalcError extends Error {}

function tokenize(src) {
  const out = [];
  const re = /\s+|(\d{0,4})[dD](\d{1,6})(?![\p{L}\p{N}_])|(\d{1,7})|\{([^{}]{1,20})\}|(<=|>=|!=|<>|==|[<>=])|([+\-*/()])|([^\s{}[\]()<>=+\-*/!,]{1,20})/uy;
  let m;
  re.lastIndex = 0;
  while (re.lastIndex < src.length) {
    const at = re.lastIndex;
    m = re.exec(src);
    if (!m || m.index !== at) throw new CalcError('읽을 수 없는 식입니다');
    if (m[2] !== undefined) out.push({ t: 'dice', n: m[1] ? Number(m[1]) : 1, f: Number(m[2]), raw: m[0] });
    else if (m[3] !== undefined) out.push({ t: 'num', v: Number(m[3]) });
    else if (m[4] !== undefined) out.push({ t: 'var', name: m[4].trim(), brace: true });
    else if (m[5] !== undefined) out.push({ t: 'cmp', op: m[5] === '<>' ? '!=' : m[5] === '==' ? '=' : m[5] });
    else if (m[6] !== undefined) out.push({ t: 'op', op: m[6] });
    else if (m[7] !== undefined) out.push({ t: 'var', name: m[7], brace: false });
  }
  return out;
}

/**
 * 식 계산. vars: Map(소문자 이름 → { k, v, max }) 또는 null(시트 없음). rand(n): 0 ≤ 결과 < n
 * 돌려주는 것: { v, shown(변수를 '이름(값)'으로), detail(주사위 눈), dice(주사위가 있었는지), vars(쓴 변수 이름) }
 */
export function calc(src, vars, rand) {
  const toks = tokenize(src);
  let i = 0, diceUsed = 0;
  const used = [];
  const peek = () => toks[i];
  const take = () => toks[i++];
  function primary() {
    const t = take();
    if (!t) throw new CalcError('식이 끝나지 않았습니다');
    if (t.t === 'num') return { v: t.v, shown: String(t.v), detail: String(t.v), dice: false };
    if (t.t === 'dice') {
      if (t.n < 1 || t.n > LIM.dice) throw new CalcError(`주사위는 한 번에 1~${LIM.dice}개까지 굴릴 수 있습니다`);
      if (t.f < 2 || t.f > LIM.faces) throw new CalcError(`주사위 면 수는 2~${nf(LIM.faces)}입니다`);
      diceUsed += t.n;
      if (diceUsed > LIM.totalDice) throw new CalcError(`주사위는 모두 ${LIM.totalDice}개까지입니다`);
      const rolls = Array.from({ length: t.n }, () => rand(t.f) + 1);
      const sum = rolls.reduce((a, b) => a + b, 0);
      const label = `${t.n}d${t.f}`;
      const detail = t.n === 1 ? String(sum) : t.n > 20 ? `[합 ${sum}]` : `(${rolls.join(' + ')})`;
      return { v: sum, shown: label, detail, dice: true };
    }
    if (t.t === 'var') {
      if (!vars) throw new CalcError(`‘${t.name}’을(를) 쓰려면 TRPG 시트가 있어야 합니다(기타 기능 → TRPG 시트)`);
      const it = vars.get(lc(t.name));
      if (!it) throw new CalcError(`시트에 ‘${t.name}’ 항목이 없습니다`);
      used.push(it.k);
      return { v: it.v, shown: `${it.k}(${it.v})`, detail: String(it.v), dice: false };
    }
    if (t.t === 'op' && t.op === '(') {
      const e = add();
      const c = take();
      if (!c || c.t !== 'op' || c.op !== ')') throw new CalcError('괄호가 닫히지 않았습니다');
      return { v: e.v, shown: `(${e.shown})`, detail: `(${e.detail})`, dice: e.dice };
    }
    if (t.t === 'op' && t.op === '-') {
      const e = primary();
      return { v: -e.v, shown: `-${e.shown}`, detail: `-${e.detail}`, dice: e.dice };
    }
    throw new CalcError('읽을 수 없는 식입니다');
  }
  function mul() {
    let a = primary();
    while (peek() && peek().t === 'op' && (peek().op === '*' || peek().op === '/')) {
      const op = take().op;
      const b = primary();
      if (op === '/' && b.v === 0) throw new CalcError('0으로 나눌 수 없습니다');
      a = { v: op === '*' ? a.v * b.v : Math.floor(a.v / b.v), shown: `${a.shown}${op}${b.shown}`, detail: `${a.detail} ${op === '*' ? '×' : '÷'} ${b.detail}`, dice: a.dice || b.dice };
    }
    return a;
  }
  function add() {
    let a = mul();
    while (peek() && peek().t === 'op' && (peek().op === '+' || peek().op === '-')) {
      const op = take().op;
      const b = mul();
      a = { v: op === '+' ? a.v + b.v : a.v - b.v, shown: `${a.shown}${op}${b.shown}`, detail: `${a.detail} ${op} ${b.detail}`, dice: a.dice || b.dice };
    }
    if (Math.abs(a.v) > 1e9) throw new CalcError('값이 너무 큽니다');
    return a;
  }
  const left = add();
  let cmp = null;
  if (peek() && peek().t === 'cmp') {
    const op = take().op;
    const right = add();
    cmp = { op, right, ok: CMP[op](left.v, right.v) };
  }
  if (i < toks.length) throw new CalcError('읽을 수 없는 식입니다');
  return { left, cmp, used, dice: left.dice || !!(cmp && cmp.right.dice) };
}

/** 크툴루의 부름 7판 판정: bonus > 0 보너스 주사위, < 0 페널티 주사위 */
export function coc7(target, bonus, rand) {
  const u = rand(10);
  const tens = Array.from({ length: 1 + Math.abs(bonus) }, () => rand(10));
  const vals = tens.map(t => (t * 10 + u) || 100);
  const v = bonus > 0 ? Math.min(...vals) : bonus < 0 ? Math.max(...vals) : vals[0];
  let res;
  if (v === 1) res = '대성공';
  else if (v === 100 || (target < 50 && v >= 96)) res = '대실패';
  else if (v <= Math.floor(target / 5)) res = '극단적 성공';
  else if (v <= Math.floor(target / 2)) res = '어려운 성공';
  else if (v <= target) res = '보통 성공';
  else res = '실패';
  return { v, vals, res };
}

/** 시트 항목 찾기용 */
function varMap(sheet) {
  if (!sheet) return null;
  const m = new Map();
  (sheet.items || []).forEach(it => m.set(lc(it.k), it));
  return m;
}
const valueText = it => (it.max != null ? `${nf(it.v)}/${nf(it.max)}` : nf(it.v));

/** [ ] 안의 명령. 이 플러그인이 맡지 않는 것이면 '' */
export function bracket(body, st, rand) {
  const src = String(body).trim();
  if (!src || src.length > LIM.expr) return '';
  const vars = st && st.sheet ? (st.map || (st.map = varMap(st.sheet))) : null;
  // 값 보기: [{HP}] [{HP} {MP}]
  if (/^(\{[^{}]{1,20}\}[\s,/·]*){1,10}$/u.test(src)) {
    const names = Array.from(src.matchAll(/\{([^{}]{1,20})\}/gu), m => m[1].trim());
    if (!vars) return `${names.map(n => `{${n}}`).join(' ')} → TRPG 시트가 없습니다(기타 기능 → TRPG 시트)`;
    return names.map(n => { const it = vars.get(lc(n)); return it ? `${it.k} ${valueText(it)}` : `${n}: 시트에 없는 항목`; }).join(' · ');
  }
  // 크툴루의 부름 7판
  const cc = /^CC(?:\(\s*([+-]?\d)\s*\))?\s*<=\s*(.+)$/i.exec(src);
  if (cc) {
    const bonus = cc[1] ? Number(cc[1]) : 0;
    const head = `CC${cc[1] ? `(${bonus > 0 ? '+' : ''}${bonus})` : ''}`;
    if (Math.abs(bonus) > 3) return `${head} → 보너스·페널티 주사위는 3개까지입니다`;
    let t;
    try { t = calc(cc[2], vars, rand); } catch (e) { if (e instanceof CalcError) return `${src} → ${e.message}`; throw e; }
    if (t.cmp) return `${src} → 읽을 수 없는 식입니다`;
    const target = t.left.v;
    const r = coc7(target, bonus, rand);
    const tensTxt = bonus ? ` [${r.vals.join(', ')}]` : '';
    const targetTxt = t.left.dice ? `${t.left.shown}=${target}` : t.left.shown;
    return `${head}<=${targetTxt} → ${r.v}${tensTxt} → **${r.res}**`;
  }
  // 식: 주사위·변수·비교가 하나라도 있어야 이 플러그인 몫(그냥 [회상] 같은 글은 건드리지 않음)
  const mine = /\{|<|>|!=|=|\d{0,4}[dD]\d/.test(src);
  let r;
  try { r = calc(src, vars, rand); } catch (e) {
    if (!(e instanceof CalcError)) throw e;
    return mine ? `${src} → ${e.message}` : '';
  }
  if (!r.dice && !r.cmp && !r.used.length) return ''; // 숫자만
  if (!mine && !r.cmp && !r.dice) return ''; // 중괄호 없이 이름만 쓴 [근력]은 글로 둠(값 보기는 [{근력}])
  const L = r.left;
  const leftTxt = L.detail === String(L.v) ? `${nf(L.v)}` : `${L.detail} = ${nf(L.v)}`;
  if (!r.cmp) return `${L.shown} → ${L.detail === String(L.v) ? '' : L.detail + ' = '}**${nf(L.v)}**`;
  const R = r.cmp.right;
  const shown = `${L.shown}${r.cmp.op}${R.shown}`;
  const rightTxt = R.dice ? ` ${CMP_SHOW[r.cmp.op]} ${R.detail === String(R.v) ? nf(R.v) : `${R.detail} = ${nf(R.v)}`}` : '';
  return `${shown} → ${leftTxt}${rightTxt} → **${r.cmp.ok ? '성공' : '실패'}**`;
}

/** :이름±값 */
export function change(name, op, amount, st, rand) {
  if (!st || !st.sheet) return '';
  const vars = st.map || (st.map = varMap(st.sheet));
  const it = vars.get(lc(name));
  if (!it) return `:${name} → 시트에 ‘${name}’ 항목이 없습니다`;
  let n, how;
  const d = /^(\d{1,3})[dD](\d{1,5})(?:([+-])(\d{1,5}))?$/.exec(amount);
  if (d) {
    const cnt = Number(d[1]), f = Number(d[2]);
    if (cnt < 1 || cnt > LIM.dice || f < 2 || f > LIM.faces) return `:${name}${op}${amount} → 주사위는 1~${LIM.dice}개, 면 수는 2~${nf(LIM.faces)}입니다`;
    const rolls = Array.from({ length: cnt }, () => rand(f) + 1);
    const mod = d[3] ? (d[3] === '-' ? -1 : 1) * Number(d[4]) : 0;
    n = rolls.reduce((a, b) => a + b, 0) + mod;
    how = `${amount}: ${cnt === 1 && !mod ? n : `${rolls.join(' + ')}${mod ? ` ${d[3]} ${d[4]}` : ''} = ${n}`}`;
  } else {
    n = Number(amount);
    how = '';
  }
  const before = it.v;
  let after = op === '+' ? before + n : op === '-' ? before - n : n;
  after = Math.max(-LIM.value, Math.min(LIM.value, after));
  it.v = after;
  st.changed = true;
  const fmt = v => (it.max != null ? `${nf(v)}/${nf(it.max)}` : nf(v));
  const delta = op === '=' ? '' : ` (${op}${how ? how : nf(n)})`;
  return `${it.k} ${fmt(before)} → **${fmt(after)}**${delta}`;
}

// [ ] 명령, 또는 줄 앞·띄어쓰기 뒤의 :이름±값
export const BOT_RE = /\[([^[\]\n]{1,100})\]|(?<=^|[\s(])[:：]([^\s{}[\]()<>=+\-*/:：,，!·]{1,20})\s*([+\-=])\s*(\d{1,3}[dD]\d{1,5}(?:[+-]\d{1,5})?|\d{1,6})(?![\p{L}\p{N}_])/gu;

async function auArg(ctx, au) {
  au = Number(au) || 0;
  if (!(await ctx.auOk(au))) throw new Error('없는 구분입니다.');
  return au;
}

export default {
  api: {
    /** 그 구분의 멤버 시트 모두: { au, sheets: [{ uid, sheet }] }(시트가 없으면 sheet: null) */
    async list(ctx, au) {
      au = await auArg(ctx, au);
      const uids = (ctx.users || []).map(u => Number(u.id));
      const got = await ctx.kv.getMany(uids.map(uid => key(au, uid)));
      return { au, sheets: uids.map(uid => ({ uid, sheet: viewSheet(got[key(au, uid)]) })) };
    },
    /** 글쓰기 칸 팔레트용 내 시트(그 구분에 없으면 기본 구분 시트, from: 실제 구분) */
    async mine(ctx, au) {
      au = await auArg(ctx, au);
      let s = await ctx.kv.get(key(au, ctx.me.id));
      let from = au;
      if (!s && au) { s = await ctx.kv.get(key(0, ctx.me.id)); from = 0; }
      return { au, from: s ? from : au, sheet: viewSheet(s) };
    },
    /** 내 시트 저장 */
    async save(ctx, au, data) {
      au = await auArg(ctx, au);
      const clean = cleanSheet(data);
      const rec = Object.assign(clean, { at: ctx.now() });
      await ctx.kv.put(key(au, ctx.me.id), rec);
      await ctx.touch();
      return viewSheet(rec);
    },
    /** 내 시트 지우기 */
    async remove(ctx, au) {
      au = await auArg(ctx, au);
      await ctx.kv.del(key(au, ctx.me.id));
      await ctx.touch();
      return true;
    },
  },
  // 자동봇: 글을 쓴 사람의 그 구분 시트(없으면 기본 구분 시트)를 읽어 둠
  async botPrepare(ctx, info) {
    const uid = Number(info.userId), au = Number(info.au) || 0;
    let k = key(au, uid);
    let sheet = await ctx.kv.get(k);
    if (!sheet && au) { k = key(0, uid); sheet = await ctx.kv.get(k); }
    return { key: k, sheet: sheet && Array.isArray(sheet.items) ? sheet : null, changed: false };
  },
  botCommands: [{
    pattern: BOT_RE,
    run(m, tools) {
      const st = tools && tools.state;
      const rand = tools.randInt;
      if (m[1] !== undefined) return bracket(m[1], st, rand);
      return change(m[2], m[3], m[4], st, rand);
    },
  }],
  // :HP-3 등으로 바뀐 값을 저장
  async botCommit(ctx, st) {
    if (!st || !st.changed || !st.sheet) return;
    await ctx.kv.put(st.key, Object.assign({}, st.sheet, { at: ctx.now() }));
    await ctx.touch();
  },
};
