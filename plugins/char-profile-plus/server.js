// 프로필 확장판 플러그인(서버)
// 간단 프로필의 소개 페이지에 붙는 칸: 테마곡, 제목 붙은 글 칸, 스테이터스.
// 저장: e:<구분>:u:<사람 번호>(멤버 소개, 본인만 고침), e:<구분>:x:<페이지 id>(별도 페이지, 누구나 고침). 값은 글처럼 암호화해 저장됩니다.
const MAX_SECTIONS = 10;
const MAX_STATS = 10;
const PAGE_RE = /^[a-z0-9]{4,20}$/;
const YT_RE = /^[A-Za-z0-9_-]{11}$/;

function line(v, max) { return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max); }
function text(v, max) {
  return String(v == null ? '' : v).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, '').replace(/\n{4,}/g, '\n\n\n').trim().slice(0, max);
}
/** '90', '1m30s', '1h2m3s' → 초 */
export function parseStart(t) {
  t = String(t || '').trim();
  if (/^\d{1,6}$/.test(t)) return Math.min(Number(t), 86400);
  const m = /^(?:(\d{1,2})h)?(?:(\d{1,3})m)?(?:(\d{1,5})s)?$/.exec(t);
  if (!m || !t) return 0;
  return Math.min((Number(m[1]) || 0) * 3600 + (Number(m[2]) || 0) * 60 + (Number(m[3]) || 0), 86400);
}
/** 유튜브 주소 → { id, start }. 유튜브 주소가 아니면 null */
export function youtube(u) {
  u = String(u || '').trim();
  if (YT_RE.test(u)) return { id: u, start: 0 };
  let url;
  try { url = new URL(u); } catch (e) { return null; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase().replace(/^(?:www|m|music)\./, '');
  let id = '';
  if (host === 'youtu.be') id = url.pathname.slice(1).split('/')[0];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (url.pathname === '/watch') id = url.searchParams.get('v') || '';
    else { const m = /^\/(?:embed|shorts|live|v)\/([^/?#]+)/.exec(url.pathname); if (m) id = m[1]; }
  }
  if (!YT_RE.test(id)) return null;
  return { id, start: parseStart(url.searchParams.get('t') || url.searchParams.get('start')) };
}
/** 화면이 보낸 값 검사 → 저장할 값(모두 비었으면 null) */
export function cleanPlus(x) {
  x = x && typeof x === 'object' ? x : {};
  let song = null;
  const s = x.song && typeof x.song === 'object' ? x.song : {};
  if (String(s.url || s.id || '').trim()) {
    const y = youtube(s.url || s.id);
    if (!y) throw new Error('유튜브 영상 주소를 확인해 주세요(youtube.com 또는 youtu.be 주소).');
    song = { id: y.id, start: s.start != null && !s.url ? parseStart(s.start) : y.start, title: line(s.title, 60), artist: line(s.artist, 40) };
  }
  const sections = (Array.isArray(x.sections) ? x.sections : []).map(c => ({ t: line(c && c.t, 20), b: text(c && c.b, 3000) })).filter(c => c.t || c.b);
  if (sections.length > MAX_SECTIONS) throw new Error(`글 칸은 ${MAX_SECTIONS}개까지 만들 수 있습니다.`);
  if (sections.some(c => !c.t)) throw new Error('글 칸의 제목을 입력해 주세요.');
  let stats = null;
  const st = x.stats && typeof x.stats === 'object' ? x.stats : {};
  const items = (Array.isArray(st.items) ? st.items : []).map(i => ({ k: line(i && i.k, 10), v: i && i.v !== '' && i.v != null ? Number(i.v) : NaN }))
    .filter(i => i.k || !Number.isNaN(i.v));
  if (items.length) {
    const max = Math.round(Number(st.max));
    if (!Number.isInteger(max) || max < 1 || max > 9999) throw new Error('스테이터스 최댓값은 1~9999 사이의 정수로 입력해 주세요.');
    if (items.length > MAX_STATS) throw new Error(`스테이터스는 ${MAX_STATS}개까지 넣을 수 있습니다.`);
    if (items.some(i => !i.k)) throw new Error('스테이터스 항목의 이름을 입력해 주세요.');
    if (items.some(i => Number.isNaN(i.v) || i.v < 0 || i.v > max)) throw new Error(`스테이터스 값은 0~${max} 사이로 입력해 주세요.`);
    stats = { style: st.style === 'bar' ? 'bar' : 'radar', max, items: items.map(i => ({ k: i.k, v: Math.round(i.v * 10) / 10 })) };
  }
  return song || sections.length || stats ? { song, sections, stats } : null;
}

async function keyOf(ctx, au, kind, key, writing) {
  au = Number(au);
  if (!(await ctx.auOk(au))) throw new Error('없는 구분입니다.');
  key = String(key == null ? '' : key);
  if (kind === 'member') {
    if (!ctx.isMember(key)) throw new Error('없는 멤버입니다.');
    if (writing && (!ctx.me || String(ctx.me.id) !== key)) throw new Error('다른 사람의 소개는 고칠 수 없습니다.');
    return `e:${au}:u:${Number(key)}`;
  }
  if (kind === 'page' && PAGE_RE.test(key)) return `e:${au}:x:${key}`;
  throw new Error('어느 소개인지 알 수 없습니다.');
}

export default {
  api: {
    async get(ctx, au, kind, key) { return (await ctx.kv.get(await keyOf(ctx, au, kind, key, false))) || null; },
    async save(ctx, au, kind, key, data) {
      const k = await keyOf(ctx, au, kind, key, true);
      const v = cleanPlus(data);
      if (v) await ctx.kv.put(k, v); else await ctx.kv.del(k);
      await ctx.touch();
      return v;
    },
    /** 간단 프로필에서 별도 페이지를 지웠을 때 */
    async remove(ctx, au, kind, key) {
      if (kind !== 'page') throw new Error('별도 페이지만 지울 수 있습니다.');
      await ctx.kv.del(await keyOf(ctx, au, kind, key, true));
      await ctx.touch();
      return true;
    },
  },
};
