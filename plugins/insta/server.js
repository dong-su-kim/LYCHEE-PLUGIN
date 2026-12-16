// 인스타그램 형식(서버): 좋아요·노래
// 글마다 저장소 값 l:<글 번호> = { by: { 멤버 번호: 누른 때 }, n: 글쓴이가 정한 좋아요 수(글자, 없으면 ''),
//   music: { yt: 유튜브 영상 id, title, artist, start: 시작 초, len: 길이 초 }(글쓴이가 넣은 노래, 없으면 없음) }
// 화면으로 가는 글에는 ext.insta = { by: [누른 멤버 번호], n, music } 로 붙여 보냅니다(아무것도 없는 글은 붙이지 않음).

/** 글쓴이가 정하는 좋아요 수: 숫자(쉼표·소수점)와 천·만·억 또는 K·M·B. 예: 1234, 1,234, 1.2만, 3.4K */
export const COUNT_RE = /^[0-9][0-9.,]{0,11}(천|만|억|[KMBkmb])?$/;
const key = id => 'l:' + id;
const YT_ID = /^[A-Za-z0-9_-]{11}$/;
export const MUSIC_LEN = { min: 5, max: 90, def: 30 };

/** 유튜브 주소(또는 영상 id)에서 { yt, start }. 시작 시각은 ?t=90, ?t=1m30s, &start=90 */
export function parseYoutube(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (YT_ID.test(s)) return { yt: s, start: 0 };
  let u;
  try { u = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s); } catch (e) { return null; }
  const host = u.hostname.replace(/^(www|m|music)\./, '');
  let yt = '';
  if (host === 'youtu.be') yt = u.pathname.slice(1, 12);
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const m = /^\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{11})/.exec(u.pathname);
    yt = m ? m[1] : (u.searchParams.get('v') || '');
  }
  if (!YT_ID.test(yt)) return null;
  const t = u.searchParams.get('t') || u.searchParams.get('start') || '';
  const tm = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(t);
  const start = tm ? (Number(tm[1] || 0) * 3600 + Number(tm[2] || 0) * 60 + Number(tm[3] || 0)) : 0;
  return { yt, start: Math.min(start, 36000) };
}
/** 화면이 보낸 노래 정리. 틀리면 오류 */
export function cleanMusic(m) {
  if (!m || typeof m !== 'object') throw new Error('노래 정보가 올바르지 않습니다.');
  const v = parseYoutube(m.url != null ? m.url : m.yt);
  if (!v) throw new Error('유튜브 영상 주소를 확인해 주세요(youtube.com 또는 youtu.be 주소).');
  const line = (x, n) => String(x == null ? '' : x).replace(/[\r\n\t]+/g, ' ').trim().slice(0, n);
  const title = line(m.title, 60), artist = line(m.artist, 60);
  if (!title) throw new Error('곡명을 입력해 주세요.');
  const start = m.start != null && m.start !== '' ? Math.floor(Number(m.start)) : v.start;
  if (!Number.isFinite(start) || start < 0 || start > 36000) throw new Error('시작 시각은 0초부터 10시간 안쪽으로 적어 주세요.');
  const len = m.len != null && m.len !== '' ? Math.floor(Number(m.len)) : MUSIC_LEN.def;
  if (!Number.isFinite(len) || len < MUSIC_LEN.min || len > MUSIC_LEN.max) throw new Error(`길이는 ${MUSIC_LEN.min}~${MUSIC_LEN.max}초로 정해 주세요.`);
  return { yt: v.yt, title, artist, start, len };
}

function view(v) {
  const by = v && v.by && typeof v.by === 'object' ? Object.keys(v.by).map(Number).filter(n => Number.isInteger(n) && n > 0) : [];
  const out = { by, n: v && v.n ? String(v.n) : '' };
  if (v && v.music && YT_ID.test(String(v.music.yt || ''))) out.music = v.music;
  return out;
}
async function livePost(ctx, postId) {
  const p = await ctx.post(postId);
  if (!p || p.deleted) throw new Error('게시물을 찾을 수 없습니다.');
  return p;
}
async function save(ctx, p, rec) {
  if (!Object.keys(rec.by).length && !rec.n && !rec.music) await ctx.kv.del(key(p.id));
  else await ctx.kv.put(key(p.id), rec);
  await ctx.touchPost(p.id); // 다른 멤버 화면에도 바로
  return { id: p.id, ext: { insta: view(rec) } };
}

/** 부른 사람이 쓴 글인지(내가 NPC로 쓴 글 포함, 예전 리치는 글쓴이 번호로) */
const mine = (ctx, p) => (typeof ctx.isMine === 'function' ? ctx.isMine(p) : Number(p.userId) === ctx.me.id);

export default {
  api: {
    /** 하트 누르기·떼기. 돌려주는 것: { id, ext: { insta: { by, n } } } */
    async like(ctx, postId, on) {
      const p = await livePost(ctx, postId);
      const cur = (await ctx.kv.get(key(p.id))) || {};
      const by = Object.assign({}, cur.by);
      if (on) by[ctx.me.id] = by[ctx.me.id] || ctx.now();
      else delete by[ctx.me.id];
      return save(ctx, p, Object.assign({}, cur, { by, n: cur.n || '' }));
    },
    /** 보여 줄 좋아요 수 정하기(글쓴이만). 빈 값이면 실제로 누른 수를 보여 줌 */
    async setCount(ctx, postId, text) {
      const p = await livePost(ctx, postId);
      if (!mine(ctx, p)) throw new Error('좋아요 수는 글쓴이만 정할 수 있습니다.');
      const n = String(text == null ? '' : text).replace(/\s+/g, '');
      if (n && (n.length > 14 || !COUNT_RE.test(n))) throw new Error('좋아요 수는 숫자로 적어 주세요. 예: 1234, 1.2만, 3.4K');
      const cur = (await ctx.kv.get(key(p.id))) || {};
      return save(ctx, p, Object.assign({}, cur, { by: Object.assign({}, cur.by), n }));
    },
    /** 노래 넣기·바꾸기·빼기(글쓴이만, 첫 글만). music: { url, title, artist, start, len } 또는 null(빼기) */
    async setMusic(ctx, postId, music) {
      const p = await livePost(ctx, postId);
      if (!mine(ctx, p)) throw new Error('노래는 글쓴이만 넣을 수 있습니다.');
      if (p.replyToId) throw new Error('노래는 게시물(타래의 첫 글)에만 넣을 수 있습니다.');
      const cur = (await ctx.kv.get(key(p.id))) || {};
      const rec = Object.assign({}, cur, { by: Object.assign({}, cur.by), n: cur.n || '' });
      if (music) rec.music = cleanMusic(music);
      else delete rec.music;
      return save(ctx, p, rec);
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
