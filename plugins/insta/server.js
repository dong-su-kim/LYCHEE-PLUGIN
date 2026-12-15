// 인스타그램 형식(서버): 좋아요
// 글마다 저장소 값 l:<글 번호> = { by: { 멤버 번호: 누른 때 }, n: 글쓴이가 정한 좋아요 수(글자, 없으면 '') }
// 화면으로 가는 글에는 ext.insta = { by: [누른 멤버 번호], n } 로 붙여 보냅니다(좋아요가 없는 글은 붙이지 않음).

/** 글쓴이가 정하는 좋아요 수: 숫자(쉼표·소수점)와 천·만·억 또는 K·M·B. 예: 1234, 1,234, 1.2만, 3.4K */
export const COUNT_RE = /^[0-9][0-9.,]{0,11}(천|만|억|[KMBkmb])?$/;
const key = id => 'l:' + id;

function view(v) {
  const by = v && v.by && typeof v.by === 'object' ? Object.keys(v.by).map(Number).filter(n => Number.isInteger(n) && n > 0) : [];
  return { by, n: v && v.n ? String(v.n) : '' };
}
async function livePost(ctx, postId) {
  const p = await ctx.post(postId);
  if (!p || p.deleted) throw new Error('게시물을 찾을 수 없습니다.');
  return p;
}
async function save(ctx, p, rec) {
  if (!Object.keys(rec.by).length && !rec.n) await ctx.kv.del(key(p.id));
  else await ctx.kv.put(key(p.id), rec);
  await ctx.touchPost(p.id); // 다른 멤버 화면에도 바로
  return { id: p.id, ext: { insta: view(rec) } };
}

export default {
  api: {
    /** 하트 누르기·떼기. 돌려주는 것: { id, ext: { insta: { by, n } } } */
    async like(ctx, postId, on) {
      const p = await livePost(ctx, postId);
      const cur = (await ctx.kv.get(key(p.id))) || {};
      const by = Object.assign({}, cur.by);
      if (on) by[ctx.me.id] = by[ctx.me.id] || ctx.now();
      else delete by[ctx.me.id];
      return save(ctx, p, { by, n: cur.n || '' });
    },
    /** 보여 줄 좋아요 수 정하기(글쓴이만). 빈 값이면 실제로 누른 수를 보여 줌 */
    async setCount(ctx, postId, text) {
      const p = await livePost(ctx, postId);
      if (Number(p.userId) !== ctx.me.id) throw new Error('좋아요 수는 글쓴이만 정할 수 있습니다.');
      const n = String(text == null ? '' : text).replace(/\s+/g, '');
      if (n && (n.length > 14 || !COUNT_RE.test(n))) throw new Error('좋아요 수는 숫자로 적어 주세요. 예: 1234, 1.2만, 3.4K');
      const cur = (await ctx.kv.get(key(p.id))) || {};
      return save(ctx, p, { by: Object.assign({}, cur.by), n });
    },
  },
  /** 화면으로 가는 글에 좋아요를 붙입니다 */
  async decoratePosts(ctx, posts) {
    const got = await ctx.kv.getMany(posts.slice(0, 500).map(p => key(p.id)));
    posts.forEach(p => {
      const v = got[key(p.id)];
      if (v) ctx.setExt(p, view(v));
    });
  },
};
