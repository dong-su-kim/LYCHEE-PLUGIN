// TRPG 기록 플러그인(서버)
// 코코포리아·Roll20 로그는 화면(client.js)이 읽어 한 기록으로 묶고, 압축해 30KB 조각으로 나눠 보냅니다.
// 서버는 기록 정보(m:<번호>)와 조각(p:<번호>:<0000>)을 플러그인 저장소에 둡니다. 값은 글처럼 암호화해 저장됩니다.
// 기록은 멤버 모두가 보고 고칠 수 있고, 지우기는 올린 사람만 합니다.
export const MAX_LOGS = 300;      // 사이트 전체 기록 수
export const MAX_PARTS = 400;     // 기록 하나의 조각 수(약 12MB)
export const PART_LEN = 30000;    // 조각 하나의 글자 수(저장소 값 하나가 32KB까지)
export const PUT_MAX = 8;         // 한 번에 보내는 조각 수(요청 하나의 데이터베이스 호출을 적게)
export const GET_MAX = 20;        // 한 번에 받는 조각 수
export const DEL_MAX = 10;        // 한 번에 지우는 조각 수
const SOURCES = ['ccfolia', 'roll20'];
const ID_RE = /^[a-z0-9]{6,20}$/;
const HEX_RE = /^#[0-9a-f]{6}$/i;
const B64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
const DAY = 86400000;

const line = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
const text = (v, max) => String(v == null ? '' : v).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ').trim().slice(0, max);
const int = (v, lo, hi) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo; };
const metaKey = id => 'm:' + id;
const partKey = (id, i) => 'p:' + id + ':' + String(i).padStart(4, '0');
function idArg(id) {
  id = String(id || '');
  if (!ID_RE.test(id)) throw new Error('삭제된 기록입니다.');
  return id;
}

/** 화면이 보낸 기록 정보를 다듬습니다(글자 수·형식). 구분은 따로 확인 */
export function cleanMeta(x) {
  x = x && typeof x === 'object' ? x : {};
  const title = line(x.title, 100);
  if (!title) throw new Error('기록 제목을 입력해 주세요.');
  const source = SOURCES.includes(x.source) ? x.source : '';
  if (!source) throw new Error('코코포리아나 Roll20 기록만 올릴 수 있습니다.');
  const tabs = (Array.isArray(x.tabs) ? x.tabs : []).slice(0, 30)
    .map(t => Array.isArray(t) ? [line(t[0], 40), int(t[1], 0, 1e7)] : null).filter(Boolean);
  const speakers = (Array.isArray(x.speakers) ? x.speakers : []).slice(0, 30)
    .map(s => Array.isArray(s) ? [line(s[0], 60), HEX_RE.test(String(s[1] || '')) ? String(s[1]).toLowerCase() : '', int(s[2], 0, 1e7)] : null)
    .filter(s => s && s[0]);
  const from = int(x.from, 0, 4102444800000), to = int(x.to, 0, 4102444800000);
  return {
    title, memo: text(x.memo, 1000), source, file: line(x.file, 120),
    n: int(x.n, 0, 1e7), rolls: int(x.rolls, 0, 1e7), tabs, speakers,
    from, to: Math.max(from, to),
    parts: int(x.parts, 1, MAX_PARTS), size: int(x.size, 0, MAX_PARTS * PART_LEN), z: x.z ? 1 : 0,
  };
}
/** 정보 수정에서 바꿀 수 있는 것 */
export function cleanEdit(x) {
  x = x && typeof x === 'object' ? x : {};
  const title = line(x.title, 100);
  if (!title) throw new Error('기록 제목을 입력해 주세요.');
  return { title, memo: text(x.memo, 1000) };
}
async function auArg(ctx, au) {
  au = Number(au);
  if (!Number.isInteger(au) || !(await ctx.auOk(au))) throw new Error('없는 구분입니다.');
  return au;
}
async function liveMeta(ctx, id) {
  const m = await ctx.kv.get(metaKey(id));
  if (!m || m.state !== 'ok') throw new Error('삭제된 기록입니다.');
  return m;
}
/** 조각을 최대 n개 지웁니다. 남은 조각 수를 돌려줍니다 */
async function dropParts(ctx, id, n) {
  const keys = await ctx.kv.list('p:' + id + ':');
  const now = keys.slice(0, n);
  for (const k of now) await ctx.kv.del(k);
  return keys.length - now.length;
}

export default {
  api: {
    /** 기록 목록(최근에 올린 것부터). 조각은 보내지 않습니다 */
    async list(ctx) {
      const keys = await ctx.kv.list('m:');
      const got = await ctx.kv.getMany(keys);
      const items = keys.map(k => got[k]).filter(m => m && m.state === 'ok').sort((a, b) => (b.at || 0) - (a.at || 0));
      return { items, max: MAX_LOGS };
    },
    /** 올리기 시작: 정보를 먼저 두고(목록에는 아직 안 보임) 번호를 돌려줍니다 */
    async start(ctx, meta, au) {
      const clean = cleanMeta(meta);
      au = await auArg(ctx, au);
      const keys = await ctx.kv.list('m:');
      if (keys.length >= MAX_LOGS) throw new Error(`기록은 ${MAX_LOGS}개까지 올릴 수 있습니다. 다른 기록을 지운 뒤 다시 시도해 주세요.`);
      const id = ctx.now().toString(36) + ctx.randInt(46656).toString(36).padStart(3, '0');
      await ctx.kv.put(metaKey(id), Object.assign({ id, au, by: ctx.me.id, at: ctx.now(), state: 'up' }, clean));
      return { id, put: PUT_MAX, len: PART_LEN };
    },
    /** 조각 보내기(from번째부터). 올린 사람만, 올리는 중인 기록만 */
    async put(ctx, id, from, parts) {
      id = idArg(id);
      const m = await ctx.kv.get(metaKey(id));
      if (!m || m.state !== 'up' || m.by !== ctx.me.id) throw new Error('올리던 기록을 찾을 수 없습니다. 처음부터 다시 올려 주세요.');
      from = Number(from);
      if (!Array.isArray(parts) || !parts.length || parts.length > PUT_MAX || !Number.isInteger(from) || from < 0 || from + parts.length > m.parts) {
        throw new Error('기록 조각이 맞지 않습니다. 처음부터 다시 올려 주세요.');
      }
      for (const p of parts) {
        if (typeof p !== 'string' || !p.length || p.length > PART_LEN || (m.z && !B64_RE.test(p))) throw new Error('기록 조각이 맞지 않습니다. 처음부터 다시 올려 주세요.');
      }
      for (let i = 0; i < parts.length; i++) await ctx.kv.put(partKey(id, from + i), parts[i]);
      return { next: from + parts.length };
    },
    /** 올리기 끝: 조각이 다 왔는지 보고 목록에 올립니다 */
    async finish(ctx, id) {
      id = idArg(id);
      const m = await ctx.kv.get(metaKey(id));
      if (!m || m.state !== 'up' || m.by !== ctx.me.id) throw new Error('올리던 기록을 찾을 수 없습니다. 처음부터 다시 올려 주세요.');
      const have = (await ctx.kv.list('p:' + id + ':')).length;
      if (have !== m.parts) throw new Error('기록 조각이 모두 오지 않았습니다. 처음부터 다시 올려 주세요.');
      m.state = 'ok';
      await ctx.kv.put(metaKey(id), m);
      await ctx.touch();
      return m;
    },
    /** 기록 정보 하나 */
    async get(ctx, id) { return liveMeta(ctx, idArg(id)); },
    /** 조각 받기(from번째부터 count개) */
    async parts(ctx, id, from, count) {
      id = idArg(id);
      const m = await liveMeta(ctx, id);
      from = int(from, 0, m.parts);
      count = int(count, 1, GET_MAX);
      const keys = [];
      for (let i = from; i < Math.min(m.parts, from + count); i++) keys.push(partKey(id, i));
      const got = await ctx.kv.getMany(keys);
      const parts = keys.map(k => got[k]);
      if (parts.some(p => typeof p !== 'string')) throw new Error('기록 일부를 읽지 못했습니다.');
      return { from, parts };
    },
    /** 제목·메모·구분 바꾸기(멤버 누구나) */
    async edit(ctx, id, form, au) {
      id = idArg(id);
      const m = await liveMeta(ctx, id);
      Object.assign(m, cleanEdit(form), { au: await auArg(ctx, au), editedBy: ctx.me.id, editedAt: ctx.now() });
      await ctx.kv.put(metaKey(id), m);
      await ctx.touch();
      return m;
    },
    /**
     * 지우기(올린 사람만). 목록에서는 바로 빠지고, 조각은 DEL_MAX개씩 지웁니다.
     * 돌려준 left가 0이 될 때까지 다시 부릅니다(중간에 멈춰도 하루 한 번 정리가 마저 지움)
     */
    async remove(ctx, id) {
      id = idArg(id);
      const m = await ctx.kv.get(metaKey(id));
      if (!m) return { left: 0 };
      if (m.by !== ctx.me.id) throw new Error('기록은 올린 사람만 지울 수 있습니다.');
      if (m.state !== 'del') {
        m.state = 'del';
        m.deletedAt = ctx.now();
        await ctx.kv.put(metaKey(id), m);
        await ctx.touch();
      }
      const left = await dropParts(ctx, id, DEL_MAX);
      if (!left) await ctx.kv.del(metaKey(id));
      return { left };
    },
  },
  /** 하루 한 번: 지우다 만 기록, 하루가 지나도 끝나지 않은 올리기를 정리 */
  async daily(ctx) {
    const keys = await ctx.kv.list('m:');
    const got = await ctx.kv.getMany(keys);
    let budget = 40;
    for (const k of keys) {
      const m = got[k];
      if (!m || budget <= 0) continue;
      const stale = m.state === 'del' || (m.state === 'up' && ctx.now() - (m.at || 0) > DAY);
      if (!stale) continue;
      const left = await dropParts(ctx, m.id, Math.min(DEL_MAX, budget));
      budget -= DEL_MAX;
      if (!left) await ctx.kv.del(k);
    }
  },
};
