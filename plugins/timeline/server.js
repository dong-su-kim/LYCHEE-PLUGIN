// 연표 플러그인(서버)
// 구분마다 기본 수식어(t:<구분>:cfg)와 사건(t:<구분>:e:<번호>)을 둡니다.
// 타래 첫 글에 장소·날짜(연도)를 넣으면 리치가 그 타래를 사건으로 알려 주고(threads), 고치면 그 글의 장소·날짜가 바뀝니다.
// 사건의 장소: 직접 적은 것(place)이 먼저이고, 비어 있으면 관련 글이 든 타래의 장소(postPlace)를 씁니다. 장소 보기 플러그인의 지도에도 올라갑니다(placed).
// 사건 하나가 저장소 값 하나라서 두 사람이 동시에 다른 사건을 고쳐도 서로 덮어쓰지 않습니다. 값은 글처럼 암호화해 저장됩니다.
const MAX = 500;
const ID_RE = /^[a-z0-9]{4,20}$/;
const YEAR_MAX = 999999;

/** 사건 검사 */
export function cleanEntry(ctx, x) {
  x = x && typeof x === 'object' ? x : {};
  const title = ctx.line(x.title, 60);
  if (!title) throw new Error('사건 제목을 입력해 주세요.');
  const year = x.year === '' || x.year == null ? NaN : Number(x.year);
  if (!Number.isInteger(year) || Math.abs(year) > YEAR_MAX) throw new Error('연도는 숫자로 입력해 주세요.');
  const month = Number(x.month) || 0;
  if (!Number.isInteger(month) || month < 0 || month > 12) throw new Error('월을 확인해 주세요.');
  const day = Number(x.day) || 0;
  if (!Number.isInteger(day) || day < 0 || day > 31) throw new Error('일을 확인해 주세요.');
  if (day && !month) throw new Error('일을 적으려면 월도 골라 주세요.');
  const postId = Number(x.postId) || 0;
  if (!Number.isInteger(postId) || postId < 0 || postId > 999999999) throw new Error('관련 글 번호를 확인해 주세요.');
  const members = Array.from(new Set((Array.isArray(x.members) ? x.members : []).map(Number).filter(id => ctx.isMember(id)))).sort((a, b) => a - b);
  return { era: ctx.line(x.era, 12), year, month, day, title, place: ctx.line(x.place, 40), subtitle: ctx.line(x.subtitle, 80), content: ctx.text(x.content, 3000), members, postId };
}
const pre = au => 't:' + au + ':e:';
const OLD_LOOKUPS = 20;
/** 장소를 적지 않은 사건에 관련 글이 든 타래의 장소(postPlace)를 붙입니다. 볼 수 없는 타래(남의 DM)의 장소는 붙지 않음 */
async function withPostPlace(ctx, entries) {
  const need = entries.filter(e => e.postId && !e.place);
  if (!need.length) return entries;
  const byRoot = new Map((await ctx.threadEvents('all', { places: true })).map(t => [Number(t.postId), t.place]));
  if (!byRoot.size) return entries;
  let left = OLD_LOOKUPS;
  for (const e of need) {
    let root = e.rootId || e.postId;
    // 1.2.0 전에 저장한 사건에는 rootId가 없음: 관련 글이 답글일 수 있으므로 찾아봄(질의가 너무 많아지지 않게 몇 개만)
    if (!e.rootId && !byRoot.has(root) && left > 0) { left--; root = await rootOf(ctx, e.postId); }
    if (byRoot.has(root)) e.postPlace = ctx.line(byRoot.get(root), 40);
  }
  return entries;
}
async function rootOf(ctx, postId) {
  const p = postId ? await ctx.post(postId) : null;
  return p ? Number(p.rootId) || postId : postId;
}

export default {
  api: {
    /** 그 구분의 기본 수식어와 사건(정렬은 화면에서). threads: 장소·날짜를 넣은 타래 첫 글(리치가 알려 줌, 참여자 기준) */
    async list(ctx, au) {
      au = await ctx.auArg(au);
      const keys = await ctx.kv.list(pre(au));
      const got = await ctx.kv.getMany(keys.concat('t:' + au + ':cfg'));
      const cfg = got['t:' + au + ':cfg'] || {};
      const threads = await ctx.threadEvents(au);
      return { era: cfg.era || '', entries: await withPostPlace(ctx, keys.map(k => got[k]).filter(Boolean)), threads };
    },
    /** 장소 보기용: 그 구분(또는 'all')에서 장소가 있는 사건 [{ id, au, title, place, era, year, month, day, members, at }]. 타래 사건은 장소 보기가 직접 읽으므로 빼고 */
    async placed(ctx, au) {
      const ids = au === 'all' ? [0].concat((await ctx.aus()).map(a => Number(a.id))) : [await ctx.auArg(au)];
      const keys = (await ctx.kv.list(au === 'all' ? 't:' : 't:' + ids[0] + ':')).filter(k => ids.includes(Number(k.split(':')[1])));
      const got = await ctx.kv.getMany(keys);
      const auOf = new Map();
      const entries = keys.filter(k => k.split(':')[2] === 'e' && got[k]).map(k => { auOf.set(got[k], Number(k.split(':')[1])); return got[k]; });
      return (await withPostPlace(ctx, entries)).filter(e => e.place || e.postPlace).map(e => {
        const a = auOf.get(e);
        return { id: e.id, au: a, title: e.title, place: e.place || e.postPlace, era: e.era || (got['t:' + a + ':cfg'] || {}).era || '', year: e.year, month: e.month || 0, day: e.day || 0, members: e.members || [], at: e.at || 0 };
      });
    },
    /** 연표에서 타래 첫 글의 장소·날짜를 바꾼 뒤: 보고 있던 연표와 지도를 다시 그리게 */
    async touched(ctx) { await ctx.touch(); return true; },
    /** 구분의 기본 수식어(예: 제국력). 빈 값이면 수식어 없음 */
    async saveEra(ctx, au, era) {
      au = await ctx.auArg(au);
      const v = ctx.line(era, 12);
      await ctx.kv.put('t:' + au + ':cfg', { era: v });
      await ctx.touch();
      return { era: v };
    },
    /** 새 사건(entry.id 없음) 또는 고치기 */
    async save(ctx, au, entry) {
      au = await ctx.auArg(au);
      const clean = cleanEntry(ctx, entry);
      let id = String((entry && entry.id) || '');
      let old = null;
      if (id) {
        if (!ID_RE.test(id) || !(old = await ctx.kv.get(pre(au) + id))) throw new Error('삭제된 사건입니다.');
      } else {
        if ((await ctx.kv.list(pre(au))).length >= MAX) throw new Error(`사건은 구분마다 ${MAX}개까지 만들 수 있습니다.`);
        id = ctx.newId();
      }
      if (clean.postId) clean.rootId = await rootOf(ctx, clean.postId);
      const out = Object.assign({ id, by: old ? old.by : ctx.me.id, at: old ? old.at : ctx.now() }, clean, { editedBy: ctx.me.id, editedAt: ctx.now() });
      await ctx.kv.put(pre(au) + id, out);
      await ctx.touch();
      return (await withPostPlace(ctx, [out]))[0];
    },
    async remove(ctx, au, id) {
      au = await ctx.auArg(au);
      id = String(id || '');
      if (!ID_RE.test(id)) throw new Error('삭제된 사건입니다.');
      await ctx.kv.del(pre(au) + id);
      await ctx.touch();
      return true;
    },
  },
};
