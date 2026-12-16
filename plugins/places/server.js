// 장소 보기 플러그인(서버)
// 타래 첫 글의 장소(리치의 '장소·날짜')를 지도에 핀으로 모읍니다. 장소 글자가 실제로 어디인지는 멤버가 확인해서 정합니다
// (자동으로 찍으면 '라우에 저택 응접실' 같은 가상의 장소가 엉뚱한 곳에 찍히므로).
// 장소 찾기는 OpenStreetMap의 Nominatim(키 필요 없음)을 씁니다. 사용 규칙(https://operations.osmfoundation.org/policies/nominatim/):
//  사이트 전체에서 1초에 1번까지, 앱 이름을 밝힐 것, 결과는 저장해 다시 쓸 것, 출처 표시. 그래서 멤버가 [찾기]를 누를 때만 부르고, 결과는 30일 저장합니다.
// 저장소: g:<장소 키> = { place, lat, lon, label, by, at } 또는 { place, none: true }(실제 장소 아님)
//         q:<검색어 키> = { at, items }(검색 결과), rl = 마지막으로 Nominatim을 부른 시각
const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
const UA = 'lychee-places/1.0 (+https://github.com/dong-su-kim/LYCHEE-PLUGIN)';
const CACHE_MS = 30 * 24 * 3600 * 1000;
const GAP_MS = 1100;

function line(v, max) { return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max); }
/** 같은 장소로 볼 글자(띄어쓰기·대소문자 무시) */
export function normPlace(v) { return line(v, 80).toLowerCase(); }
async function hashKey(prefix, text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return prefix + Array.from(new Uint8Array(buf).slice(0, 16), b => b.toString(16).padStart(2, '0')).join('');
}
export const placeKey = place => hashKey('g:', normPlace(place));
/** 좌표 검사 */
export function cleanSpot(x) {
  x = x && typeof x === 'object' ? x : {};
  const lat = Number(x.lat), lon = Number(x.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 85.06 || Math.abs(lon) > 180) throw new Error('위치를 확인해 주세요.');
  return { lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6, label: line(x.label, 200) };
}
/** Nominatim 응답(jsonv2) → [{ name, lat, lon, kind }] */
export function parseResults(text) {
  let a;
  try { a = JSON.parse(text); } catch (e) { return null; }
  if (!Array.isArray(a)) return null;
  const out = [];
  for (const r of a.slice(0, 8)) {
    const lat = Number(r && r.lat), lon = Number(r && r.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    out.push({ name: line(r.display_name || r.name, 200), lat, lon, kind: line(r.type || r.category || '', 30) });
  }
  return out;
}
async function auArg(ctx, au) {
  if (au === 'all') return 'all';
  au = Number(au);
  if (!(await ctx.auOk(au))) throw new Error('없는 구분입니다.');
  return au;
}
const sleep = ms => new Promise(res => setTimeout(res, ms));

export default {
  api: {
    /**
     * 그 구분(또는 'all')에서 장소가 있는 타래와, 장소마다 정한 위치.
     * threads: [{ postId, au, title, place, era, year, month, day, members, excerpt, at, key }], spots: { 키: { lat, lon, label } 또는 { none: true } }
     */
    async list(ctx, au) {
      au = await auArg(ctx, au);
      const all = typeof ctx.threadEvents === 'function' ? await ctx.threadEvents(au, { places: true }) : [];
      const threads = all.filter(t => line(t.place, 80));
      const keys = {};
      for (const t of threads) {
        const n = normPlace(t.place);
        if (!keys[n]) keys[n] = await placeKey(t.place);
        t.key = keys[n];
      }
      const got = await ctx.kv.getMany(Object.values(keys));
      const spots = {};
      Object.keys(got).forEach(k => {
        const v = got[k];
        if (!v) return;
        spots[k] = v.none ? { none: true } : { lat: v.lat, lon: v.lon, label: v.label || '' };
      });
      return { threads, spots, old: typeof ctx.threadEvents !== 'function' };
    },
    /** 장소 찾기(멤버가 [찾기]를 누를 때만). 같은 검색어는 30일 동안 저장해 둔 결과를 씁니다 */
    async search(ctx, q) {
      q = line(q, 100);
      if (Array.from(q).length < 2) throw new Error('찾을 장소를 두 글자 이상 입력해 주세요.');
      const ck = await hashKey('q:', q.toLowerCase());
      const hit = await ctx.kv.get(ck);
      if (hit && ctx.now() - Number(hit.at || 0) < CACHE_MS && Array.isArray(hit.items)) return { items: hit.items, cached: true };
      // 사이트 전체에서 1초에 1번까지(바로 앞 검색이 1초 안이면 그만큼 기다림)
      const last = Number(await ctx.kv.get('rl')) || 0;
      const wait = last + GAP_MS - ctx.now();
      if (wait > 3000) throw new Error('장소 찾기가 몰려 있습니다. 잠시 뒤 다시 눌러 주세요.');
      if (wait > 0) await sleep(wait);
      await ctx.kv.put('rl', ctx.now());
      const url = `${NOMINATIM}?format=jsonv2&limit=6&accept-language=ko&q=${encodeURIComponent(q)}`;
      const res = await ctx.fetch(url, { headers: { 'user-agent': UA, accept: 'application/json' }, max: 256 * 1024 });
      const items = res && res.ok ? parseResults(res.text) : null;
      if (!items) throw new Error('지도 서비스에 연결하지 못했습니다. 잠시 뒤 다시 시도하거나 [지도에서 직접 찍기]를 써 주세요.');
      await ctx.kv.put(ck, { at: ctx.now(), items });
      return { items, cached: false };
    },
    /**
     * 장소의 위치 정하기(멤버 누구나). spot: { lat, lon, label } · 'none'(실제 장소 아님) · null(정한 것 지우기)
     * 같은 장소 글자를 쓴 타래 모두에 적용됩니다
     */
    async pin(ctx, place, spot) {
      const p = line(place, 80);
      if (!p) throw new Error('장소가 없습니다.');
      const k = await placeKey(p);
      if (spot === null || spot === undefined || spot === '') await ctx.kv.del(k);
      else if (spot === 'none') await ctx.kv.put(k, { place: p, none: true, by: ctx.me.id, at: ctx.now() });
      else await ctx.kv.put(k, Object.assign({ place: p }, cleanSpot(spot), { by: ctx.me.id, at: ctx.now() }));
      await ctx.touch();
      return { key: k };
    },
  },
};
