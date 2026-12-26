// 일기장 플러그인(서버)
// 일기는 쓴 사람의 구분별 프로필 이름으로 보입니다. 공개 범위는 일기마다 정합니다.
//   open(공개) · pw(비밀번호) · secret(비공개: 쓴 사람 말고는 있다는 것도 알리지 않음)
// 비밀번호는 잠긴 일기라는 연출용입니다. 저장소의 다른 값처럼 두고 맞춰 보기만 합니다(쓴 사람은 수정 창에서 다시 볼 수 있음).
//   맞히기 전에는 본문·장소·관련 글을 보내지 않고, 한 번 맞히면 비밀번호가 바뀔 때까지 열려 있습니다.
// 저장소:
//   d:<쓴 사람>:<구분>:<일기 번호>  제목·날짜·장소·관련 글 등(목록에 쓰는 것)
//   b:<일기 번호>                    본문(목록을 열 때 읽지 않도록 따로)
//   u:<읽는 사람>:<일기 번호>        연 비밀번호의 판(d의 pv와 같으면 열림)
//   l:<쓴 사람>:<0~7>                관련 글이 있는 일기 { 일기 번호: { au, title, mode, pv, posts } }. 글 아래의 표시용
//   f:<쓴 사람>                      구분별 기본 글꼴 { 구분: 글꼴 }. 글꼴을 고르지 않은 일기(d의 font가 빈 글자)가 따라갑니다
// 일기 번호는 '<쓴 사람>-<영문·숫자>'라서 번호만으로 쓴 사람을 압니다.
const MAX = 1000;
const LINKS = 5;
const SHARDS = 8;
const BODY_MAX = 10000;
const YEAR_MAX = 999999;
const MODES = ['open', 'pw', 'secret'];
const FONT_RE = /^(u:)?[a-z0-9-]{1,40}$/; // 사이트의 글꼴 키(u:는 사이트 관리에서 추가한 글꼴). 없는 글꼴이면 화면에서 본문 글꼴로 보입니다
const ID_RE = /^(\d{1,9})-[a-z0-9]{4,20}$/;

function line(v, max) { return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max); }
function text(v) { return String(v == null ? '' : v).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, '').trim(); }
const cleanFont = v => { v = String(v == null ? '' : v); return v === 'site' || FONT_RE.test(v) ? v : ''; };
/** 비밀번호 맞춰 보기용: 앞뒤 빈칸은 무시 */
const cleanPw = v => line(v, 40);

/** 입력 검사 */
export function cleanDiary(x) {
  x = x && typeof x === 'object' ? x : {};
  const title = line(x.title, 60);
  if (!title) throw new Error('제목을 입력해 주세요.');
  const body = text(x.body);
  if (!body) throw new Error('본문을 입력해 주세요.');
  if (body.length > BODY_MAX) throw new Error('본문은 10,000자까지 쓸 수 있습니다.');
  const mode = MODES.includes(x.mode) ? x.mode : '';
  if (!mode) throw new Error('공개 범위를 골라 주세요.');
  const pw = mode === 'pw' ? cleanPw(x.pw) : '';
  if (mode === 'pw' && !pw) throw new Error('비밀번호를 입력해 주세요.');
  const hasYear = !(x.year === '' || x.year == null);
  const year = hasYear ? Number(x.year) : null;
  if (hasYear && (!Number.isInteger(year) || Math.abs(year) > YEAR_MAX)) throw new Error('연도는 숫자로 입력해 주세요.');
  const month = Number(x.month) || 0;
  if (!Number.isInteger(month) || month < 0 || month > 12) throw new Error('월을 확인해 주세요.');
  const day = Number(x.day) || 0;
  if (!Number.isInteger(day) || day < 0 || day > 31) throw new Error('일을 확인해 주세요.');
  if (month && !hasYear) throw new Error('월을 적으려면 연도를 입력해 주세요.');
  if (day && !month) throw new Error('일을 적으려면 월도 골라 주세요.');
  const posts = Array.from(new Set((Array.isArray(x.posts) ? x.posts : []).map(Number)));
  if (posts.some(n => !Number.isInteger(n) || n < 1 || n > 999999999)) throw new Error('관련 글의 주소를 확인해 주세요.');
  if (posts.length > LINKS) throw new Error(`관련 글은 ${LINKS}개까지 넣을 수 있습니다.`);
  return { title, body, mode, pw, hint: mode === 'pw' ? line(x.hint, 80) : '', era: hasYear ? line(x.era, 12) : '', year, month, day, place: line(x.place, 40), font: cleanFont(x.font), posts };
}
/** 목록에 보일 본문 앞부분 */
function excerptOf(body) { return body.replace(/\*\*|__/g, '').replace(/\s+/g, ' ').trim().slice(0, 120); }

async function auArg(ctx, au) {
  au = Number(au);
  if (!(await ctx.auOk(au))) throw new Error('없는 구분입니다.');
  return au;
}
const GONE = '삭제되었거나 볼 수 없는 일기입니다.';
function ownerOf(id) {
  const m = ID_RE.exec(String(id || ''));
  if (!m) throw new Error(GONE);
  return Number(m[1]);
}
const metaKey = (au, id) => 'd:' + ownerOf(id) + ':' + au + ':' + id;
const openKey = (uid, id) => 'u:' + uid + ':' + id;
function shardKey(id) {
  let n = 0;
  for (const ch of String(id)) n = (n * 31 + ch.charCodeAt(0)) % 9973;
  return 'l:' + ownerOf(id) + ':' + (n % SHARDS);
}
/** 여러 값 읽기: D1은 질의 하나에 값을 100개까지만 받으므로 나눠서 */
async function getMany(ctx, keys) {
  const out = {};
  for (let i = 0; i < keys.length; i += 90) Object.assign(out, await ctx.kv.getMany(keys.slice(i, i + 90)));
  return out;
}
/** 부른 사람이 비밀번호를 맞히지 않은 일기의 번호. list: [{ id, mode, pv }] */
async function lockedIds(ctx, list) {
  const need = list.filter(d => d.mode === 'pw' && ownerOf(d.id) !== ctx.me.id);
  if (!need.length) return new Set();
  const got = await getMany(ctx, need.map(d => openKey(ctx.me.id, d.id)));
  return new Set(need.filter(d => got[openKey(ctx.me.id, d.id)] !== d.pv).map(d => d.id));
}
/** 부른 사람에게 보이는 일기(남의 비공개 일기는 빼고). au: 구분 번호 또는 'all' */
async function visible(ctx, au) {
  const keys = [];
  for (const u of ctx.users) keys.push(...await ctx.kv.list('d:' + u.id + ':' + (au === 'all' ? '' : au + ':')));
  const got = await getMany(ctx, keys);
  return keys.map(k => got[k]).filter(d => d && (d.mode !== 'secret' || d.uid === ctx.me.id));
}
/** 화면으로 보낼 모양. 잠긴 일기에서는 본문 앞부분·장소·관련 글을 뺍니다 */
function view(d, locked) {
  const out = { id: d.id, uid: d.uid, au: d.au, title: d.title, mode: d.mode, era: d.era, year: d.year, month: d.month, day: d.day, at: d.at, editedAt: d.editedAt || 0 };
  if (locked) return Object.assign(out, { locked: true, hint: d.hint });
  return Object.assign(out, { excerpt: d.excerpt, place: d.place });
}
/** 장소를 적지 않은 일기에 관련 글이 있는 타래의 장소(postPlace)를 붙입니다. 볼 수 없는 타래의 장소는 붙지 않음 */
async function postPlaces(ctx, list) {
  const out = new Map();
  const need = list.filter(d => !d.place && d.links.length);
  if (!need.length || typeof ctx.threadEvents !== 'function') return out;
  const byRoot = new Map((await ctx.threadEvents('all', { places: true })).map(t => [Number(t.postId), line(t.place, 40)]));
  for (const d of need) {
    const hit = d.links.find(l => byRoot.get(l.root));
    if (hit) out.set(d.id, byRoot.get(hit.root));
  }
  return out;
}
/** 일기를 보일 글꼴: 그 일기에 고른 것, 없으면 쓴 사람이 그 구분에 정한 기본 글꼴. 빈 글자면 사이트의 본문 글꼴 */
async function fontOf(ctx, d) {
  const f = d.font || ((await ctx.kv.get('f:' + d.uid)) || {})[d.au] || '';
  return f === 'site' ? '' : f;
}
/** 부른 사람이 읽을 수 있는 일기 하나. 남의 비공개 일기는 없는 일기와 같게 답합니다 */
async function readable(ctx, au, id) {
  const d = await ctx.kv.get(metaKey(await auArg(ctx, au), id));
  if (!d || (d.mode === 'secret' && d.uid !== ctx.me.id)) throw new Error(GONE);
  return d;
}
async function mine(ctx, au, id) {
  const d = await readable(ctx, au, id);
  if (d.uid !== ctx.me.id) throw new Error('일기는 쓴 사람만 수정하거나 삭제할 수 있습니다.');
  return d;
}
/** 본문까지 */
async function full(ctx, d) {
  const out = Object.assign(view(d, false), { body: String((await ctx.kv.get('b:' + d.id)) || ''), posts: [] });
  for (const l of d.links) {
    const p = await ctx.post(l.id);
    const cw = p && !p.deleted ? line(p.cw, 80) : '';
    out.posts.push(p && !p.deleted ? { id: l.id, text: cw ? '[CW] ' + cw : excerptOf(String(p.content || '')).slice(0, 80) } : { id: l.id, gone: true });
  }
  out.showFont = await fontOf(ctx, d);
  if (!d.place) out.postPlace = (await postPlaces(ctx, [d])).get(d.id) || '';
  if (d.uid === ctx.me.id) { out.pw = d.pw; out.hint = d.hint; out.font = d.font || ''; }
  return out;
}
/** 글 아래의 표시를 고치고, 표시가 바뀐 글을 다시 받게 합니다 */
async function saveLinks(ctx, old, d) {
  const id = (d || old).id;
  const now = d ? d.links.map(l => l.id) : [];
  const before = old ? old.links.map(l => l.id) : [];
  if (!now.length && !before.length) return;
  const k = shardKey(id);
  const map = (await ctx.kv.get(k)) || {};
  if (now.length) map[id] = { au: d.au, title: d.title, mode: d.mode, pv: d.pv, posts: now };
  else delete map[id];
  await ctx.kv.put(k, map);
  const same = old && d && old.title === d.title && old.mode === d.mode && old.pv === d.pv;
  const changed = same ? now.filter(n => !before.includes(n)).concat(before.filter(n => !now.includes(n))) : Array.from(new Set(now.concat(before)));
  for (const n of changed) await ctx.touchPost(n);
}

export default {
  api: {
    /** 그 구분의 일기 목록(정렬·거르기는 화면에서) */
    async list(ctx, au) {
      const list = await visible(ctx, await auArg(ctx, au));
      const locked = await lockedIds(ctx, list);
      return { items: list.map(d => view(d, locked.has(d.id))) };
    },
    /** 일기 하나. 잠겨 있으면 { locked: true, hint, … } */
    async read(ctx, au, id) {
      const d = await readable(ctx, au, id);
      return (await lockedIds(ctx, [d])).size ? Object.assign(view(d, true), { showFont: await fontOf(ctx, d) }) : full(ctx, d);
    },
    /** 비밀번호로 열기 */
    async unlock(ctx, au, id, pw) {
      const d = await readable(ctx, au, id);
      if (d.mode === 'pw' && d.uid !== ctx.me.id) {
        if (cleanPw(pw) !== d.pw) throw new Error('비밀번호가 맞지 않습니다.');
        try {
          await ctx.kv.put(openKey(ctx.me.id, id), d.pv);
          for (const l of d.links) await ctx.touchPost(l.id); // 관련 글 아래에 이 일기가 보이도록
        } catch (e) { /* 사이트가 잠겨 있으면 기억하지 않고 이번에만 엽니다 */ }
      }
      return full(ctx, d);
    },
    /** 새 일기(form.id 없음) 또는 수정. 구분은 새로 쓸 때만 정합니다. form.notify: 멤버에게 앱 알림 */
    async save(ctx, au, form) {
      au = await auArg(ctx, au);
      const c = cleanDiary(form);
      const me = ctx.me.id;
      const old = form.id ? await mine(ctx, au, form.id) : null;
      if (!old && (await ctx.kv.list('d:' + me + ':')).length >= MAX) throw new Error(`일기는 한 사람이 ${MAX}개까지 쓸 수 있습니다.`);
      const links = [];
      for (const n of c.posts) {
        const kept = old && old.links.find(l => l.id === n);
        if (kept) { links.push(kept); continue; }
        const p = await ctx.post(n);
        if (!p || p.deleted) throw new Error(`관련 글 ${n}번을 찾을 수 없습니다.`);
        links.push({ id: n, root: Number(p.rootId) || n });
      }
      const now = ctx.now();
      const id = old ? old.id : me + '-' + now.toString(36) + ctx.randInt(1296).toString(36).padStart(2, '0');
      const d = {
        id, uid: me, au, title: c.title, mode: c.mode, pw: c.pw, hint: c.hint,
        pv: (old ? old.pv : 0) + (old && old.pw === c.pw ? 0 : 1), // 비밀번호가 바뀌면 다시 잠김
        era: c.era, year: c.year, month: c.month, day: c.day, place: c.place, font: c.font, links, excerpt: excerptOf(c.body),
        at: old ? old.at : now, editedAt: old ? now : 0,
      };
      await ctx.kv.put('b:' + id, c.body);
      await ctx.kv.put(metaKey(au, id), d);
      await saveLinks(ctx, old, d);
      await ctx.touch();
      // 새 일기, 또는 비공개였다가 보이게 된 일기만 알립니다
      if (form.notify && d.mode !== 'secret' && (!old || old.mode === 'secret') && typeof ctx.notify === 'function') {
        const who = await ctx.persona(me, au);
        const msg = `${who ? who.displayName : ''}의 새 일기${d.mode === 'pw' ? '(비밀번호)' : ''}: ${d.title}`;
        for (const u of ctx.users) if (u.id !== me) ctx.notify(u.id, msg, { page: 'read', au, id });
      }
      return full(ctx, d);
    },
    /** 내 구분별 기본 글꼴 { 구분: 글꼴 } */
    async fonts(ctx) { return (await ctx.kv.get('f:' + ctx.me.id)) || {}; },
    /** 그 구분의 내 기본 글꼴 바꾸기(빈 글자면 사이트의 본문 글꼴) */
    async setFont(ctx, au, font) {
      au = await auArg(ctx, au);
      const map = (await ctx.kv.get('f:' + ctx.me.id)) || {};
      font = cleanFont(font);
      if (font && font !== 'site') map[au] = font; else delete map[au];
      await ctx.kv.put('f:' + ctx.me.id, map);
      await ctx.touch();
      return map;
    },
    async remove(ctx, au, id) {
      const d = await mine(ctx, au, id);
      await saveLinks(ctx, d, null);
      await ctx.kv.del(metaKey(d.au, id));
      await ctx.kv.del('b:' + id);
      for (const u of ctx.users) if (d.mode === 'pw' && u.id !== d.uid) await ctx.kv.del(openKey(u.id, id));
      await ctx.touch();
      return true;
    },
    /** 장소 보기용: 그 구분(또는 'all')에서 부른 사람이 읽을 수 있고 장소가 있는 일기 */
    async placed(ctx, au) {
      if (au !== 'all') au = await auArg(ctx, au);
      let list = await visible(ctx, au);
      if (au === 'all') { // 지운 구분의 일기는 빼고
        const live = new Set([0].concat((await ctx.aus()).map(a => Number(a.id))));
        list = list.filter(d => live.has(d.au));
      }
      const locked = await lockedIds(ctx, list);
      list = list.filter(d => !locked.has(d.id));
      const places = await postPlaces(ctx, list);
      return list.filter(d => d.place || places.get(d.id)).map(d => ({
        id: d.id, au: d.au, title: d.title, place: d.place || places.get(d.id), era: d.era, year: d.year, month: d.month, day: d.day, members: [d.uid], at: d.at,
      }));
    },
  },
  /** 관련 글 아래의 일기 표시: 받는 사람이 읽을 수 있는 일기만 */
  async decoratePosts(ctx, posts) {
    if (!ctx.me || !posts.length) return;
    const keys = [];
    for (const u of ctx.users) for (let i = 0; i < SHARDS; i++) keys.push('l:' + u.id + ':' + i);
    const maps = await getMany(ctx, keys);
    const want = new Set(posts.map(p => Number(p.id)));
    const hits = [];
    for (const map of Object.values(maps)) {
      for (const [id, x] of Object.entries(map || {})) {
        if (x.mode === 'secret' && ownerOf(id) !== ctx.me.id) continue;
        if (x.posts.some(n => want.has(n))) hits.push(Object.assign({ id }, x));
      }
    }
    if (!hits.length) return;
    const locked = await lockedIds(ctx, hits);
    const byPost = new Map();
    for (const x of hits) {
      if (locked.has(x.id)) continue;
      for (const n of x.posts) {
        if (!byPost.has(n)) byPost.set(n, []);
        byPost.get(n).push({ id: x.id, au: x.au, uid: ownerOf(x.id), title: x.title, mode: x.mode });
      }
    }
    for (const p of posts) if (byPost.has(Number(p.id))) ctx.setExt(p, byPost.get(Number(p.id)));
  },
};
