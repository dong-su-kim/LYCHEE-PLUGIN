// 편지 형식(서버)
// 편지는 본체의 ctx.send로 올립니다: 보낸 사람과 받는 사람만 보는 글이고, 도착 시각 전에는 받는 사람에게 아무것도 가지 않습니다.
// 글에 딸린 자료 post.ext.letter = { k: 'slow'|'fast'|'msg', s: 보낸 때, f: 보내는 이, t: 받는 이, fp·tp: 두 위치의 이름, d: 꾸미기, n: 글꼴, base: 공개 파일 주소 앞부분 }
// 도착 시각(at)은 화면으로 보내지 않습니다. 보낸 사람에게는 예정 범위(memo.eta)만 보입니다.
// 저장소: t:<멤버 번호> = 저장한 테마 [{ id, name, d }], q:<검색어 키> = { at, items }(위치 검색 결과), rl = 마지막으로 Nominatim을 부른 시각
//         f:<멤버 번호> = 이름별 기본 글꼴 { <구분>: 글꼴, n<NPC 번호>: 글꼴 }. 편지에는 보낼 때의 글꼴을 적어 두므로 나중에 기본 글꼴을 바꿔도 보낸 편지는 그대로입니다
// 위치 찾기는 OpenStreetMap의 Nominatim(https://operations.osmfoundation.org/policies/nominatim/): 1초에 1번까지, [찾기]를 누를 때만, 결과는 30일 저장
const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
const UA = 'lychee-letter/1.0 (+https://github.com/dong-su-kim/LYCHEE-PLUGIN)';
const CACHE_MS = 30 * 24 * 3600 * 1000;
const GAP_MS = 1100;
const THEME_MAX = 20;
const MIN = 60 * 1000;
const H = 60, D = 24 * 60;          // 분
export const SPAN_MAX = 365 * D;    // 직접 정하는 시간의 끝(분)
const NEED = '편지를 보내려면 리치를 업데이트해야 합니다. 2026년 12월 27일 이후의 리치에서 쓸 수 있습니다.';

/** 거리(km)별 걸리는 시간 [최소, 최대](분). km는 그 거리 미만 */
export const SPANS = [
  { km: 50, slow: [D, 3 * D], fast: [6 * H, 24 * H] },
  { km: 500, slow: [2 * D, 4 * D], fast: [D, 2 * D] },
  { km: 3000, slow: [5 * D, 8 * D], fast: [2 * D, 3 * D] },
  { km: Infinity, slow: [6 * D, 12 * D], fast: [2 * D, 5 * D] },
];

const line = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
/** 두 좌표의 직선거리(km) */
export function distance(a, b) {
  const r = x => x * Math.PI / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lon - a.lon) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}
/** 위치: { name, lat, lon } 또는 { name, virtual: true } */
export function cleanPlace(p, who) {
  p = p && typeof p === 'object' ? p : {};
  const name = line(p.name, 60);
  if (p.virtual) return { name, virtual: true };
  if (p.lat == null || p.lon == null || p.lat === '' || p.lon === '') throw new Error(`${who} 위치를 [찾기]로 고르거나 [가상의 위치]를 선택해 주세요.`);
  const lat = Number(p.lat), lon = Number(p.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new Error(`${who} 위치를 확인해 주세요.`);
  return { name, lat, lon };
}
/** 걸리는 시간 [최소, 최대](분) */
export function spanOf(kind, from, to, min, max) {
  if (from.virtual || to.virtual) {
    const a = Math.round(Number(min)), b = Math.round(Number(max));
    if (!(a >= 1) || !(b >= 1)) throw new Error('가상의 위치가 있으면 걸리는 시간의 최소와 최대를 입력해 주세요.');
    if (a > b) throw new Error('걸리는 시간의 최소가 최대보다 큽니다.');
    if (b > SPAN_MAX) throw new Error('걸리는 시간은 365일까지 정할 수 있습니다.');
    return [a, b];
  }
  const km = distance(from, to);
  return SPANS.find(s => km < s.km)[kind];
}

const FONT_RE = /^(u:)?[a-z0-9-]{1,40}$/; // 사이트의 글꼴 키(u:는 사이트 관리에서 추가한 글꼴). 없는 글꼴이면 화면에서 본문 글꼴로 보입니다
/** 편지의 글꼴: ''는 기본 글꼴, 'site'는 사이트의 본문 글꼴, 나머지는 글꼴 키 */
const cleanFont = v => { v = String(v == null ? '' : v); return v === 'site' || FONT_RE.test(v) ? v : ''; };
const fontsOf = async ctx => (await ctx.kv.get('f:' + ctx.me.id)) || {};
const HEX = /^#[0-9a-f]{6}$/i;
const FILE = /^[a-f0-9]{24}\.(png|jpg|webp|gif)$/;
const one = (v, list) => (list.indexOf(v) >= 0 ? v : list[0]);
/** 꾸미기 정리: 모르는 값은 기본값으로 */
export function cleanDesign(d) {
  d = d && typeof d === 'object' ? d : {};
  const color = (v, def) => (HEX.test(String(v || '')) ? String(v).toLowerCase() : def);
  const img = v => (FILE.test(String(v || '')) ? String(v) : '');
  return {
    paper: color(d.paper, '#ffffff'), ink: color(d.ink, '#222222'), pat: one(d.pat, ['none', 'lines', 'grid', 'dots']), patc: color(d.patc, '#d5d8dd'),
    pimg: img(d.pimg),
    env: color(d.env, '#eeeeee'), eimg: img(d.eimg),
    stamp: color(d.stamp, '#8a8f98'), simg: img(d.simg),
    mark: one(d.mark, ['circle', 'square', 'wave']), markc: color(d.markc, '#444444'), markt: line(d.markt, 16), mimg: img(d.mimg),
  };
}

const baseOf = ctx => ctx.files.url('x').slice(0, -1);
async function hashKey(prefix, text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return prefix + Array.from(new Uint8Array(buf).slice(0, 16), b => b.toString(16).padStart(2, '0')).join('');
}
export function parseResults(text) {
  let a;
  try { a = JSON.parse(text); } catch (e) { return null; }
  if (!Array.isArray(a)) return null;
  return a.slice(0, 6).map(r => ({ name: line(r && (r.display_name || r.name), 200), lat: Number(r && r.lat), lon: Number(r && r.lon) }))
    .filter(r => r.name && Number.isFinite(r.lat) && Number.isFinite(r.lon));
}
const themesOf = async ctx => { const v = await ctx.kv.get('t:' + ctx.me.id); return Array.isArray(v) ? v : []; };
const outTheme = t => ({ id: t.id, name: t.name, d: cleanDesign(t.d) });
const newId = (ctx, n) => Array.from({ length: n }, () => ctx.randInt(16).toString(16)).join('');

export default {
  api: {
    /**
     * 보내기. f: { kind, au, replyTo, to, npc, text, fromName, toName, from, dest, min, max, design }
     * 돌려주는 것: 메신저면 { post }, 우편이면 { id, eta: [가장 이른 때, 가장 늦은 때] }
     */
    async send(ctx, f) {
      if (typeof ctx.send !== 'function') throw new Error(NEED);
      f = f && typeof f === 'object' ? f : {};
      const kind = ['slow', 'fast', 'msg'].indexOf(f.kind) >= 0 ? f.kind : '';
      if (!kind) throw new Error('우편 종류를 선택해 주세요.');
      const now = ctx.now();
      const data = { k: kind, s: now, f: line(f.fromName, 40), t: line(f.toName, 40) };
      const form = { to: Number(f.to) || 0, content: String(f.text || ''), replyTo: Number(f.replyTo) || 0, au: Number(f.au) || 0, npc: f.npc || null, data, page: 'sent' };
      if (kind === 'msg') {
        const { post } = await ctx.send(Object.assign(form, { at: 0, notice: '메시지가 도착했습니다.' }));
        post.ext.letter = Object.assign({}, post.ext.letter, { base: baseOf(ctx) });
        return { post };
      }
      const from = cleanPlace(f.from, '보내는 사람의'), dest = cleanPlace(f.dest, '받는 사람의');
      const [lo, hi] = spanOf(kind, from, dest, f.min, f.max);
      data.fp = from.name; data.tp = dest.name; data.d = cleanDesign(f.design);
      const own = cleanFont(f.font) || (await fontsOf(ctx))[f.npc && f.npc.id ? 'n' + Number(f.npc.id) : form.au] || '';
      if (own && own !== 'site') data.n = own;
      // 범위 안에서 초 단위로 고르게
      const at = now + lo * MIN + ctx.randInt((hi - lo) * 60 + 1) * 1000;
      const eta = [now + lo * MIN, now + hi * MIN];
      const { id } = await ctx.send(Object.assign(form, { at, memo: { eta }, notice: '편지가 도착했습니다.' }));
      return { id, eta };
    },
    /** 보냈고 아직 도착하지 않은 편지. 정확한 도착 시각은 넣지 않습니다 */
    async sent(ctx) {
      if (typeof ctx.sent !== 'function') throw new Error(NEED);
      const list = await ctx.sent();
      return { base: baseOf(ctx), items: list.map(x => ({
        id: x.id, au: x.au, replyTo: x.replyTo, content: x.content, createdAt: x.createdAt,
        eta: (x.memo && x.memo.eta) || null, fail: x.state === 'fail' ? x.error || '배달하지 못했습니다.' : '', letter: x.data,
      })) };
    },
    /** 도착하기 전의 편지를 분실 처리 */
    async lose(ctx, id) {
      if (typeof ctx.unsend !== 'function') throw new Error(NEED);
      if (!(await ctx.unsend(id))) throw new Error('이미 도착했거나 분실 처리된 편지입니다.');
      return { id };
    },
    /** 내가 저장한 테마 */
    async themes(ctx) { return { base: baseOf(ctx), list: (await themesOf(ctx)).map(outTheme) }; },
    /** 테마 저장. id가 있으면 그 테마를 바꿈 */
    async saveTheme(ctx, t) {
      t = t || {};
      const name = line(t.name, 20);
      if (!name) throw new Error('테마 이름을 입력해 주세요.');
      const list = await themesOf(ctx);
      const old = list.find(x => x.id === t.id);
      const rec = { id: old ? old.id : newId(ctx, 12), name, d: cleanDesign(t.d) };
      if (old) list[list.indexOf(old)] = rec;
      else {
        if (list.length >= THEME_MAX) throw new Error(`테마는 ${THEME_MAX}개까지 저장할 수 있습니다.`);
        list.push(rec);
      }
      await ctx.kv.put('t:' + ctx.me.id, list);
      return { id: rec.id, list: list.map(outTheme) };
    },
    /** 테마 삭제. 이미 보낸 편지의 모습은 그대로입니다(이미지도 남겨 둠) */
    async delTheme(ctx, id) {
      const list = (await themesOf(ctx)).filter(x => x.id !== id);
      await ctx.kv.put('t:' + ctx.me.id, list);
      return { list: list.map(outTheme) };
    },
    /** 이름별 기본 글꼴 { <구분>: 글꼴, n<NPC 번호>: 글꼴 } */
    async fonts(ctx) { return fontsOf(ctx); },
    /** 기본 글꼴 바꾸기. who: 구분 번호 또는 n<NPC 번호>. 빈 글자면 사이트의 본문 글꼴 */
    async setFont(ctx, who, font) {
      who = String(who == null ? '' : who);
      if (!/^n?\d{1,9}$/.test(who)) throw new Error('이름을 확인해 주세요.');
      if (who[0] !== 'n' && !(await ctx.auOk(Number(who)))) throw new Error('존재하지 않는 구분입니다.');
      const map = await fontsOf(ctx);
      font = cleanFont(font);
      if (font && font !== 'site') map[who] = font; else delete map[who];
      await ctx.kv.put('f:' + ctx.me.id, map);
      return map;
    },
    /** 꾸미기에 쓸 이미지 올리기(화면에서 줄인 data: 주소). 돌려주는 것: 파일 이름 */
    async upload(ctx, data) {
      const m = /^data:image\/(png|jpeg|webp|gif);base64,/.exec(String(data || '').slice(0, 40));
      if (!m) throw new Error('png, jpg, webp, gif 이미지만 올릴 수 있습니다.');
      const name = newId(ctx, 24) + '.' + (m[1] === 'jpeg' ? 'jpg' : m[1]);
      await ctx.files.put(name, String(data));
      return { name, base: baseOf(ctx) };
    },
    /** 위치 찾기 */
    async search(ctx, q) {
      q = line(q, 100);
      if (Array.from(q).length < 2) throw new Error('찾을 위치를 두 글자 이상 입력해 주세요.');
      const ck = await hashKey('q:', q.toLowerCase());
      const hit = await ctx.kv.get(ck);
      if (hit && ctx.now() - Number(hit.at || 0) < CACHE_MS && Array.isArray(hit.items)) return { items: hit.items };
      const wait = (Number(await ctx.kv.get('rl')) || 0) + GAP_MS - ctx.now();
      if (wait > 3000) throw new Error('위치 찾기가 몰려 있습니다. 잠시 뒤 다시 눌러 주세요.');
      if (wait > 0) await new Promise(res => setTimeout(res, wait));
      await ctx.kv.put('rl', ctx.now());
      const res = await ctx.fetch(`${NOMINATIM}?format=jsonv2&limit=6&accept-language=ko&q=${encodeURIComponent(q)}`, { headers: { 'user-agent': UA, accept: 'application/json' }, max: 256 * 1024 });
      const items = res && res.ok ? parseResults(res.text) : null;
      if (!items) throw new Error('지도 서비스에 연결하지 못했습니다. 잠시 뒤 다시 시도하거나 [가상의 위치]를 선택해 주세요.');
      await ctx.kv.put(ck, { at: ctx.now(), items });
      return { items };
    },
  },
  /** 편지마다 꾸미기 이미지의 주소 앞부분을 붙입니다 */
  async decoratePosts(ctx, posts) {
    const base = baseOf(ctx);
    posts.forEach(p => { if (p.ext && p.ext.letter) ctx.setExt(p, Object.assign({}, p.ext.letter, { base })); });
  },
};
