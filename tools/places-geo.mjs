// 장소 보기 플러그인의 지도 자료 만들기
// Natural Earth(공개 자료, https://www.naturalearthdata.com)의 땅·국경·나라 이름·주요 도시를
// 웹 메르카토르 좌표(정수 격자)로 바꾸고 줄여서 plugins/places/server.js의 GEO 자리에 넣습니다.
//   node tools/places-geo.mjs [자료 폴더]   (자료 폴더가 없으면 GitHub의 natural-earth-vector에서 받아 둡니다)
//   node tools/places-geo.mjs --check      server.js 안의 지도 자료가 이 도구로 만든 것과 같은지
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = path.join(ROOT, 'plugins/places/server.js');
const NE_URL = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/';
const FILES = ['ne_110m_land', 'ne_50m_land', 'ne_110m_admin_0_boundary_lines_land', 'ne_50m_admin_0_boundary_lines_land', 'ne_50m_admin_0_countries', 'ne_50m_populated_places'];
const G = 32768; // 세계 한 바퀴 = 격자 32768칸(확대 0에서 256px의 128배)
const START = '/* @@GEO-START@@ */', END = '/* @@GEO-END@@ */';

const args = process.argv.slice(2);
const checkOnly = args.includes('--check');
const dir = args.find(a => !a.startsWith('--')) || path.join(os.tmpdir(), 'natural-earth-5.1.2');

async function load(name) {
  const f = path.join(dir, name + '.geojson');
  if (!fs.existsSync(f)) {
    fs.mkdirSync(dir, { recursive: true });
    const r = await fetch(NE_URL + name + '.geojson');
    if (!r.ok) throw new Error(`${name}을(를) 받지 못했습니다(${r.status}).`);
    fs.writeFileSync(f, await r.text());
  }
  return JSON.parse(fs.readFileSync(f, 'utf8'));
}

// ── 좌표 ──
const LAT_MAX = 85.0511;
function proj(lon, lat) {
  const s = Math.sin(Math.max(-LAT_MAX, Math.min(LAT_MAX, lat)) * Math.PI / 180);
  return [Math.round((lon + 180) / 360 * G), Math.round((0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * G)];
}
/** 더글러스-포커: 허용 거리(격자 칸) 안의 점을 뺌 */
function simplify(pts, tol) {
  if (pts.length <= 2) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  const t2 = tol * tol;
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = pts[a], [bx, by] = pts[b];
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    // 메르카토르는 고위도를 크게 늘리므로, 허용 거리도 위도만큼(최대 4배) 늘려 실제 거리로 비슷한 정밀도를 둡니다
    const k = Math.min(4, Math.cosh((0.5 - (ay + by) / 2 / G) * 2 * Math.PI));
    let far = -1, fd = t2 * k * k;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = pts[i];
      let d;
      if (!L) d = (px - ax) ** 2 + (py - ay) ** 2;
      else {
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L));
        d = (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2;
      }
      if (d > fd) { fd = d; far = i; }
    }
    if (far > 0) { keep[far] = 1; stack.push([a, far], [far, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
const dedupe = pts => pts.filter((p, i) => !i || p[0] !== pts[i - 1][0] || p[1] !== pts[i - 1][1]);
const area = r => { let s = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[j][0] + r[i][0]) * (r[j][1] - r[i][1]); return Math.abs(s / 2); };
/** 점 목록 → SVG 경로(처음은 절대, 나머지는 상대 좌표) */
function pathOf(lines, close) {
  const num = (a, b) => (b < 0 ? `${a}${b}` : `${a} ${b}`);
  return lines.map(pts => {
    let s = `M${pts[0][0]} ${pts[0][1]}l`;
    let prev = pts[0], first = true;
    for (let i = 1; i < pts.length; i++) {
      const dx = pts[i][0] - prev[0], dy = pts[i][1] - prev[1];
      s += first ? num(dx, dy) : (dx < 0 ? '' : ' ') + num(dx, dy);
      first = false;
      prev = pts[i];
    }
    return s + (close ? 'z' : '');
  }).join('');
}
function polygons(fc, tol, minArea) {
  const out = [];
  const ring = r => {
    let p = dedupe(simplify(dedupe(r.map(c => proj(c[0], c[1]))), tol));
    if (p.length > 1 && p[0][0] === p[p.length - 1][0] && p[0][1] === p[p.length - 1][1]) p = p.slice(0, -1); // 닫는 점은 z로
    if (p.length >= 3 && area(p) >= minArea) out.push(p);
  };
  for (const f of fc.features) {
    const g = f.geometry;
    if (!g) continue;
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    polys.forEach(poly => poly.forEach(ring));
  }
  return out;
}
function lines(fc, tol, pick) {
  const out = [];
  for (const f of fc.features) {
    if (pick && !pick(f.properties)) continue;
    const g = f.geometry;
    if (!g) continue;
    const ls = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
    ls.forEach(l => { const p = dedupe(simplify(dedupe(l.map(c => proj(c[0], c[1]))), tol)); if (p.length >= 2) out.push(p); });
  }
  return out;
}
const isDisputed = p => !/^International boundary/i.test(String(p.FEATURECLA || ''));

// ── 이름 ──
const EAST = new Set(['KOR', 'PRK', 'JPN', 'CHN', 'TWN']);
// 지도에 쓰는 짧은 나라 이름(공식 이름이 너무 길거나 흔히 부르는 이름이 다른 것)
const SHORT = { PRK: '북한', CHN: '중국', TWN: '대만' };
const countryName = p => SHORT[p.ADM0_A3] || String(p.NAME_KO);
function cityName(p) {
  let n = String(p.NAME_KO || p.NAME || '').trim();
  if (EAST.has(p.ADM0_A3)) n = n.replace(/(특별자치시|특별시|광역시|직할시)$/, '').replace(/(.{2,})시$/, '$1');
  if (p.ADM0_A3 === 'JPN') n = n.replace(/^도쿄도$/, '도쿄');
  return n.replace(/ 시$/, '');
}

async function build() {
  const [land110, land50, bnd110, bnd50, countries, places] = await Promise.all(FILES.map(load));
  const lo = { land: pathOf(polygons(land110, 6, 40), true), border: pathOf(lines(bnd110, 6), false) };
  const hi = {
    land: pathOf(polygons(land50, 2.2, 10), true),
    border: pathOf(lines(bnd50, 2.2, p => !isDisputed(p)), false),
    disputed: pathOf(lines(bnd50, 2.2, isDisputed), false),
  };
  const r1 = v => Math.round(Number(v) * 10);
  const cs = countries.features.map(f => f.properties).filter(p => p.NAME_KO && p.LABEL_X != null)
    .map(p => [countryName(p), ...proj(p.LABEL_X, p.LABEL_Y), r1(p.MIN_LABEL), r1(p.MAX_LABEL)])
    .sort((a, b) => a[3] - b[3]);
  const ct = places.features.map(f => f.properties)
    .filter(p => !/station/i.test(String(p.FEATURECLA || '')) && p.MIN_ZOOM != null && p.MIN_ZOOM <= 7)
    .map(p => [cityName(p), ...proj(p.LONGITUDE, p.LATITUDE), r1(p.MIN_ZOOM), (p.ADM0CAP ? 1 : 0) | (p.MEGACITY ? 2 : 0)])
    .sort((a, b) => a[3] - b[3] || (b[4] & 1) - (a[4] & 1));
  return { v: 1, q: G, src: 'Natural Earth 5.1.2', lo, hi, countries: cs, cities: ct };
}

const CLIENT = path.join(ROOT, 'plugins/places/client.js');
const geo = await build();
// 화면의 판 번호도 같게(저장해 둔 지도 자료를 언제 다시 받을지)
const csrc = fs.readFileSync(CLIENT, 'utf8');
const cnext = csrc.replace(/const GEO_V = \d+;/, `const GEO_V = ${geo.v};`);
const text = `${START}\nexport const GEO = ${JSON.stringify(geo)};\n${END}`;
const src = fs.readFileSync(SERVER, 'utf8');
const a = src.indexOf(START), b = src.indexOf(END);
if (a < 0 || b < a) { console.error('server.js에 지도 자료 자리(@@GEO-START@@ … @@GEO-END@@)가 없습니다.'); process.exit(1); }
const next = src.slice(0, a) + text + src.slice(b + END.length);
const kb = n => (n / 1024).toFixed(0) + 'KB';
const size = s => kb(Buffer.byteLength(s));
console.log(`지도 자료 ${size(JSON.stringify(geo))} (낮은 확대 땅 ${size(geo.lo.land)}·국경 ${size(geo.lo.border)}, 높은 확대 땅 ${size(geo.hi.land)}·국경 ${size(geo.hi.border)}·분쟁 ${size(geo.hi.disputed)}, 나라 ${geo.countries.length}, 도시 ${geo.cities.length})`);
if (checkOnly) {
  if (next !== src || cnext !== csrc) { console.error('server.js의 지도 자료가 도구로 만든 것과 다릅니다. node tools/places-geo.mjs로 다시 만드세요.'); process.exit(1); }
  console.log('✓ 지도 자료가 맞습니다.');
} else {
  if (next !== src) { fs.writeFileSync(SERVER, next); console.log('server.js에 넣었습니다.'); }
  if (cnext !== csrc) fs.writeFileSync(CLIENT, cnext);
}
