// 간단 프로필 플러그인(서버)
// 구분마다 사람마다 한 장(p:<구분>:u:<사람 번호>, 본인만 고침)과 별도 페이지(p:<구분>:x:<번호>, NPC 등, 누구나 고침).
// 값은 글처럼 암호화해 저장됩니다.
const MAX_PAGES = 100;
const MAX_ROWS = 30;
const MAX_TEXT = 10000;
const ID_RE = /^[a-z0-9]{4,20}$/;

/** 이미지·소개 글·표(항목/내용) */
export function cleanCard(ctx, x) {
  x = x && typeof x === 'object' ? x : {};
  const rows = (Array.isArray(x.rows) ? x.rows : []).map(r => ({ k: ctx.line(r && r.k, 20), v: ctx.line(r && r.v, 200) }))
    .filter(r => r.k || r.v);
  if (rows.length > MAX_ROWS) throw new Error(`표는 ${MAX_ROWS}줄까지 넣을 수 있습니다.`);
  if (rows.some(r => !r.k)) throw new Error('표의 항목 이름을 입력해 주세요.');
  return { image: ctx.imageUrl(x.image), text: ctx.text(x.text, MAX_TEXT), rows };
}
const memberKey = (au, uid) => 'p:' + au + ':u:' + uid;
const pageKey = (au, id) => 'p:' + au + ':x:' + id;

export default {
  api: {
    /** 그 구분의 멤버 카드와 별도 페이지. 목록에는 소개 글의 첫 부분만 보이므로 200자까지만 보냄 */
    async list(ctx, au) {
      au = await ctx.auArg(au);
      const mKeys = ctx.users.map(u => memberKey(au, u.id));
      const pKeys = await ctx.kv.list('p:' + au + ':x:');
      const got = await ctx.kv.getMany(mKeys.concat(pKeys));
      for (const k of Object.keys(got)) if (got[k] && got[k].text) got[k].text = got[k].text.slice(0, 200);
      const members = {};
      ctx.users.forEach(u => { const c = got[memberKey(au, u.id)]; if (c) members[u.id] = c; });
      return { members, pages: pKeys.map(k => got[k]).filter(Boolean).sort((a, b) => (a.at || 0) - (b.at || 0)) };
    },
    /** 멤버 한 사람의 카드(없으면 null) */
    async get(ctx, au, uid) {
      au = await ctx.auArg(au);
      if (!ctx.isMember(uid)) throw new Error('없는 멤버입니다.');
      return (await ctx.kv.get(memberKey(au, Number(uid)))) || null;
    },
    /** 내 카드 저장(본인 것만). 다 비우면 지움 */
    async saveMine(ctx, au, card) {
      au = await ctx.auArg(au);
      const clean = cleanCard(ctx, card);
      const key = memberKey(au, ctx.me.id);
      if (!clean.image && !clean.text && !clean.rows.length) { await ctx.kv.del(key); await ctx.touch(); return null; }
      const out = Object.assign(clean, { uid: ctx.me.id, editedAt: ctx.now() });
      await ctx.kv.put(key, out);
      await ctx.touch();
      return out;
    },
    async getPage(ctx, au, id) {
      au = await ctx.auArg(au);
      id = String(id || '');
      const p = ID_RE.test(id) ? await ctx.kv.get(pageKey(au, id)) : null;
      if (!p) throw new Error('삭제된 페이지입니다.');
      return p;
    },
    /** 별도 페이지 만들기(page.id 없음) 또는 고치기. 두 사람 모두 */
    async savePage(ctx, au, page) {
      au = await ctx.auArg(au);
      const title = ctx.line(page && page.title, 40);
      if (!title) throw new Error('페이지 이름을 입력해 주세요.');
      const clean = cleanCard(ctx, page);
      let id = String((page && page.id) || '');
      let old = null;
      if (id) {
        if (!ID_RE.test(id) || !(old = await ctx.kv.get(pageKey(au, id)))) throw new Error('삭제된 페이지입니다.');
      } else {
        if ((await ctx.kv.list('p:' + au + ':x:')).length >= MAX_PAGES) throw new Error(`별도 페이지는 구분마다 ${MAX_PAGES}개까지 만들 수 있습니다.`);
        id = ctx.newId();
      }
      const out = Object.assign({ id, title, by: old ? old.by : ctx.me.id, at: old ? old.at : ctx.now() }, clean, { editedBy: ctx.me.id, editedAt: ctx.now() });
      await ctx.kv.put(pageKey(au, id), out);
      await ctx.touch();
      return out;
    },
    async removePage(ctx, au, id) {
      au = await ctx.auArg(au);
      id = String(id || '');
      if (!ID_RE.test(id)) throw new Error('삭제된 페이지입니다.');
      await ctx.kv.del(pageKey(au, id));
      await ctx.touch();
      return true;
    },
  },
};
