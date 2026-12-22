// TRPG 기록 플러그인(화면)
// 코코포리아(로그 출력 .html·.zip, JSON)와 Roll20(채팅 기록 페이지를 저장한 .html, 채팅을 복사해 붙여넣기)을
// 이 브라우저에서 읽어 한 기록으로 묶고, 압축해 조각으로 나눠 서버에 올립니다. 읽을 때는 조각을 받아 풀어 그립니다.
// [기타 기능]의 'TRPG 기록', 또는 구분 화면의 구분 칸에서 엽니다.

// ───── 읽기(파일 → 공통 형식) ─────
// 공통 형식의 대사 하나: { tab, name, color, avatar, kind, text, ts, rv, ro, rd, ir, im }
//   kind: 's' 대사 · 'n' 서술(시스템·/desc) · 'e' 행동(/em) · 'w' 귓속말 · 'r' 주사위
//   rv: 주사위 결과 글, ro: 판정(crit·succ·fail·fumble), rd: 굴린 눈, ir: 글 속 주사위([{ v, f }]), im: 그림 주소
const HEX6 = /^#[0-9a-f]{6}$/;
const IMG_DATA = /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/;
const BLOCK_TAGS = /^(DIV|P|LI|UL|OL|TABLE|TBODY|THEAD|TFOOT|TR|H[1-6]|BLOCKQUOTE|SECTION|ARTICLE|HEADER|FOOTER|CAPTION|DL|DT|DD|PRE|HR)$/;
const IR_RE = /\uE000(\d+)\uE001/g;
const MON = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

/** 색 글자 → '#rrggbb'. 코코포리아의 기본 회색(#888888)은 '색 없음' */
function normColor(v) {
  v = String(v || '').trim().toLowerCase();
  let m;
  if ((m = /^#([0-9a-f]{3})$/.exec(v))) v = '#' + m[1].split('').map(c => c + c).join('');
  else if ((m = /^#([0-9a-f]{6})[0-9a-f]{2}$/.exec(v))) v = '#' + m[1];
  else if ((m = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/.exec(v))) v = '#' + [m[1], m[2], m[3]].map(n => Math.min(255, +n).toString(16).padStart(2, '0')).join('');
  return HEX6.test(v) && v !== '#888888' ? v : '';
}
/** 판정 글 → crit·succ·fail·fumble('' 모름). 일본어·한국어·영어 다이스봇 결과 */
function outcomeOf(s) {
  s = String(s || '');
  if (/ファンブル|致命的失敗|大失敗|펌블|치명적\s*실패|대실패|fumble/i.test(s)) return 'fumble';
  if (/クリティカル|決定的成功|大成功|スペシャル|極限成功|イクストリーム成功|크리티컬|결정적\s*성공|대성공|극단적\s*성공|스페셜|critical|special/i.test(s)) return 'crit';
  if (/失敗|실패|failure|\bfail/i.test(s)) return 'fail';
  if (/成功|성공|success/i.test(s)) return 'succ';
  return '';
}
/** 다이스봇 결과 줄인지(예: CCB<=60 [관찰] (1D100<=60) ＞ 23 ＞ 성공) */
function isDiceLine(line) { return /[＞]/.test(line) && /\d*[DdBb]\d+|CHOICE|choice|\(\s*\d+\s*\)/.test(line); }
function splitDice(line) {
  const segs = line.split('＞').map(s => s.trim());
  const last = segs.pop();
  return { head: segs.join(' ＞ '), last, o: outcomeOf(last) };
}
function tidy(s) {
  return String(s || '').replace(/\u00a0/g, ' ').replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n').trim();
}
function stripTags(s) {
  if (!s) return '';
  const d = new DOMParser().parseFromString('<body>' + s, 'text/html');
  return tidy(d.body.textContent || '').replace(/\s+/g, ' ');
}
/** 요소 안의 글. pre면 글 속 줄바꿈을 살림(코코포리아), 아니면 HTML처럼 공백으로(Roll20). 글 속 주사위는 표시(IR)로 */
function blockText(node, ctx) {
  let out = '';
  const nl = () => { if (out && !out.endsWith('\n')) out += '\n'; };
  const walk = n => {
    if (n.nodeType === 3) { let t = n.nodeValue.replace(/[\uE000\uE001]/g, ''); if (!ctx.pre) t = t.replace(/\s+/g, ' '); out += t; return; }
    if (n.nodeType !== 1) return;
    const tag = n.tagName;
    if (tag === 'BR') { out += '\n'; return; }
    if (/^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT|BUTTON|SVG)$/.test(tag)) return;
    if (tag === 'IMG') { const src = n.getAttribute('src'); if (src) ctx.im.push(src); return; }
    if (n.classList.contains('inlinerollresult')) {
      ctx.ir.push({ v: tidy(n.textContent).replace(/\s+/g, ' ').slice(0, 40), f: stripTags(n.getAttribute('title') || n.getAttribute('original-title') || '').slice(0, 300) });
      out += '\uE000' + (ctx.ir.length - 1) + '\uE001';
      return;
    }
    if (tag === 'TD' || tag === 'TH') {
      const row = n.parentElement;
      if (n.cellIndex > 0) out += row && row.cells && row.cells.length === 2 ? ': ' : ' · ';
      n.childNodes.forEach(walk);
      return;
    }
    const block = BLOCK_TAGS.test(tag);
    if (block) nl();
    n.childNodes.forEach(walk);
    if (block) nl();
  };
  walk(node);
  return tidy(out);
}
const cssUrl = s => { const m = /url\(\s*["']?([^"')]+)["']?\s*\)/.exec(String(s || '')); return m ? m[1] : ''; };
function tsOf(v) {
  if (v == null || v === '') return 0;
  if (typeof v === 'object' && v.seconds != null) return Number(v.seconds) * 1000 + Math.round(Number(v.nanoseconds || 0) / 1e6);
  const n = typeof v === 'number' ? v : (/^\d{10,13}$/.test(String(v)) ? Number(v) : Date.parse(v));
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n < 1e11 ? n * 1000 : n;
}

/** 코코포리아(예전 형식): <p style="color:…"><span>[탭]</span><span>이름</span> : <span>대사</span></p> */
function parseCcfoliaOld(doc) {
  const out = [];
  for (const p of doc.body.querySelectorAll('p')) {
    const sp = p.querySelectorAll(':scope > span');
    if (sp.length < 3) continue;
    const tab = tidy(sp[0].textContent).replace(/^\[|\]$/g, '').trim();
    const name = tidy(sp[1].textContent);
    const ctx = { pre: true, ir: [], im: [] };
    const text = blockText(sp[2], ctx);
    if (!text && !ctx.im.length) continue;
    out.push({ tab, name, color: normColor(p.style.color), kind: name === 'system' ? 'n' : 's', text, im: ctx.im });
  }
  return out;
}
/** 코코포리아(새 형식): <article class="message"> … .speaker · .channel-name · .message-text · .roll-result · .avatar */
function parseCcfoliaNew(doc) {
  const cls = {};
  for (const st of doc.querySelectorAll('style')) {
    const re = /\.([A-Za-z0-9_-]+)\s*\{[^}]*?background(?:-image)?\s*:[^};]*?url\(\s*["']?([^"')]+)["']?\s*\)/g;
    let m;
    while ((m = re.exec(st.textContent))) cls[m[1]] = m[2];
  }
  const out = [];
  for (const a of doc.querySelectorAll('article.message')) {
    const sp = a.querySelector('.speaker');
    const textEl = a.querySelector('.message-text');
    if (!sp && !textEl) continue;
    const name = tidy(sp ? sp.textContent : '');
    const chEl = a.querySelector('.channel-name');
    const tab = (tidy(chEl ? chEl.textContent : '') || a.getAttribute('data-channel-name') || a.getAttribute('data-channel') || a.getAttribute('data-cc-source-tab') || '')
      .replace(/^\[|\]$/g, '').trim();
    const color = normColor(sp && (sp.style.getPropertyValue('--speaker-color') || sp.getAttribute('data-color') || sp.style.color));
    const rollEl = a.querySelector('.roll-result');
    const ctx = { pre: true, ir: [], im: [] };
    let text = '';
    if (textEl) {
      const c = textEl.cloneNode(true);
      c.querySelectorAll('.roll-result').forEach(x => x.remove());
      text = blockText(c, ctx);
    }
    let avatar = '';
    const av = a.querySelector('.avatar');
    if (av) {
      const img = av.tagName === 'IMG' ? av : av.querySelector('img');
      avatar = (img && img.getAttribute('src')) || av.getAttribute('data-cc-avatar-src') || cssUrl(av.style.backgroundImage) ||
        Array.from(av.classList).map(c => cls[c]).find(Boolean) || '';
    }
    const timeEl = a.querySelector('time[datetime]');
    const ts = tsOf(timeEl ? timeEl.getAttribute('datetime') : (a.getAttribute('data-created-at') || a.getAttribute('data-timestamp')));
    const m = { tab, name, color, avatar, kind: name === 'system' ? 'n' : 's', text, im: ctx.im, ts };
    if (rollEl) {
      m.kind = 'r';
      m.rv = tidy(rollEl.textContent).replace(/\s+/g, ' ').slice(0, 300);
      const c = Array.from(rollEl.classList);
      m.ro = c.includes('fumble') ? 'fumble' : c.includes('critical') ? 'crit' : c.includes('failure') ? 'fail' : c.includes('success') ? 'succ' : outcomeOf(m.rv);
    }
    if (!m.text && !m.rv && !m.im.length) continue;
    out.push(m);
  }
  return out;
}
/** 코코포리아 JSON: { messages: [{ name, text, channel, channelName, color, type, createdAt, iconImage, extend: { roll } }], images } */
function parseCcfoliaJson(obj) {
  const list = Array.isArray(obj) ? obj : obj && Array.isArray(obj.messages) ? obj.messages : null;
  if (!list || !list.some(m => m && typeof m === 'object' && 'text' in m && 'name' in m)) return null;
  const images = obj && obj.images && typeof obj.images === 'object' ? obj.images : {};
  const out = [];
  for (const m of list) {
    if (!m || typeof m !== 'object') continue;
    const name = m.type === 'system' ? 'system' : tidy(m.name);
    const r = { tab: tidy(m.channelName || m.channel || 'main'), name, color: normColor(m.color), kind: name === 'system' ? 'n' : 's',
      text: tidy(m.text), im: [], ts: tsOf(m.createdAt) };
    const icon = m.iconImage ? String(images[m.iconImage] || m.iconImage) : '';
    if (icon) r.avatar = icon;
    if (m.imageUrl) r.im.push(String(m.imageUrl));
    const roll = m.extend && m.extend.roll;
    if (roll && roll.result) {
      r.kind = 'r';
      r.rv = tidy(roll.result).replace(/\s+/g, ' ').slice(0, 300);
      r.ro = roll.critical ? 'crit' : roll.fumble ? 'fumble' : roll.success ? 'succ' : roll.failure ? 'fail' : outcomeOf(r.rv);
    }
    if (!r.text && !r.rv && !r.im.length) continue;
    out.push(r);
  }
  if (out.length && out.every(m => m.ts)) out.sort((a, b) => a.ts - b.ts);
  return out;
}
/** Roll20 채팅 기록: div.message(general·rollresult·emote·desc·whisper …). 이름·시각은 바뀔 때만 적혀 있어 앞의 것을 이어 씁니다 */
function parseRoll20(doc) {
  const out = [];
  let who = '', av = '', day = null, lastTs = 0;
  const avatarUrl = src => {
    src = String(src || '').trim();
    if (!src) return '';
    if (src.startsWith('//')) return 'https:' + src;
    if (src.startsWith('/')) return 'https://app.roll20.net' + src;
    return src;
  };
  const time = s => {
    s = tidy(s);
    let m = /([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})\s+(\d{1,2}):(\d{2})\s*([AaPp][Mm])?/.exec(s);
    let y, mo, d, h, mi, ap;
    if (m && MON[m[1].toLowerCase()] != null) { mo = MON[m[1].toLowerCase()]; d = +m[2]; y = +m[3]; h = +m[4]; mi = +m[5]; ap = m[6]; }
    else if ((m = /^(\d{1,2}):(\d{2})\s*([AaPp][Mm])?$/.exec(s)) && day) { ({ y, mo, d } = day); h = +m[1]; mi = +m[2]; ap = m[3]; }
    else return 0;
    if (ap) { h = h % 12; if (/p/i.test(ap)) h += 12; }
    // Roll20은 저장한 사람 기기의 시각으로 적혀 있어 이 기기 시각으로 읽습니다
    let ts = new Date(y, mo, d, h, mi).getTime();
    if (!m[4] && lastTs && ts < lastTs - 3600e3) ts += 86400e3; // 시각만 있는데 앞보다 이르면 다음 날
    const dt = new Date(ts);
    day = { y: dt.getFullYear(), mo: dt.getMonth(), d: dt.getDate() };
    return ts;
  };
  for (const el of doc.querySelectorAll('div.message')) {
    if (el.parentElement && el.parentElement.closest('div.message')) continue;
    const c = el.classList;
    const tsEl = el.querySelector(':scope > .tstamp');
    if (tsEl) { const t = time(tsEl.textContent); if (t) lastTs = t; }
    const byEl = el.querySelector(':scope > .by');
    const avImg = el.querySelector(':scope > .avatar img');
    if (byEl) { who = tidy(byEl.textContent).replace(/\s*:\s*$/, ''); av = avImg ? avatarUrl(avImg.getAttribute('src')) : ''; }
    else if (avImg) av = avatarUrl(avImg.getAttribute('src'));
    const m = { tab: '', name: who, avatar: av, color: '', kind: 's', text: '', im: [], ts: lastTs };
    if (c.contains('desc')) { m.kind = 'n'; m.name = ''; m.avatar = ''; }
    else if (c.contains('emote')) { m.kind = 'e'; if (!byEl) { m.name = ''; m.avatar = avImg ? avatarUrl(avImg.getAttribute('src')) : ''; } }
    else if (c.contains('whisper')) m.kind = 'w';
    if (c.contains('rollresult') || c.contains('gmrollresult')) {
      m.kind = 'r';
      const f = el.querySelector(':scope > .formula:not(.formattedformula)') || el.querySelector('.formula');
      m.rf = f ? tidy(f.textContent).replace(/\s+/g, ' ').replace(/^rolling\s+/i, '').slice(0, 300) : '';
      const rolled = el.querySelector('.rolled');
      m.rv = rolled ? tidy(rolled.textContent).slice(0, 40) : '';
      m.rd = Array.from(el.querySelectorAll('.didroll')).slice(0, 40).map(x => tidy(x.textContent)).join(', ');
      m.ro = '';
    } else {
      const body = el.cloneNode(true);
      body.querySelectorAll(':scope > .spacer, :scope > .avatar, :scope > .tstamp, :scope > .by, :scope > .clear, :scope > .flyout, :scope > .message-actions').forEach(x => x.remove());
      const ctx = { pre: false, ir: [], im: [] };
      m.text = blockText(body, ctx);
      if (ctx.ir.length) m.ir = ctx.ir;
      m.im = ctx.im.map(avatarUrl);
      if (/^This message has been hidden\.?$/i.test(m.text)) continue;
    }
    if (!m.text && !m.rv && !m.rf && !m.im.length) continue;
    out.push(m);
  }
  return out;
}
/** HTML 한 파일 → { source, raws, title } | null */
function parseHtml(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const title = tidy(doc.title || '');
  if (doc.querySelector('article.message .message-text, article.message .speaker')) return { source: 'ccfolia', raws: parseCcfoliaNew(doc), title };
  if (doc.querySelector('div.message') && (doc.querySelector('#textchat, .textchatcontainer') ||
    doc.querySelector('div.message.general, div.message.rollresult, div.message.emote, div.message.desc, div.message.whisper, div.message .by'))) {
    return { source: 'roll20', raws: parseRoll20(doc), title };
  }
  const old = parseCcfoliaOld(doc);
  return old.length ? { source: 'ccfolia', raws: old, title } : null;
}

// ───── 압축 파일·압축·base64 ─────
async function inflateRaw(u8) {
  if (typeof DecompressionStream === 'undefined') throw new Error('이 브라우저는 압축 파일을 바로 읽을 수 없습니다. 압축을 풀고 .html 파일을 올려 주세요.');
  return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
}
/** .zip 안의 .html·.htm·.json 파일 [{ name, data }] */
async function unzip(buf) {
  const u8 = new Uint8Array(buf), dv = new DataView(buf);
  let e = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 66000); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('압축 파일을 읽지 못했습니다.');
  const n = dv.getUint16(e + 10, true);
  let p = dv.getUint32(e + 16, true);
  const out = [];
  const td = new TextDecoder();
  for (let k = 0; k < n && p + 46 <= u8.length; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const flags = dv.getUint16(p + 8, true), method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
    const name = td.decode(u8.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + xlen + clen;
    if (name.endsWith('/') || !/\.(html?|json)$/i.test(name) || /(^|\/)__MACOSX\//.test(name)) continue;
    if (flags & 1) throw new Error('암호가 걸린 압축 파일은 읽을 수 없습니다.');
    const start = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
    const raw = u8.subarray(start, start + csize);
    if (method === 0) out.push({ name, data: raw });
    else if (method === 8) out.push({ name, data: await inflateRaw(raw) });
    else throw new Error('이 압축 방식은 읽을 수 없습니다. 압축을 풀고 .html 파일을 올려 주세요.');
  }
  return out;
}
const canZip = () => typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined';
async function gzip(u8) { return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()); }
async function gunzip(u8) { return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()); }
function toB64(u8) { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); }
function fromB64(s) { const b = atob(s); const u8 = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u8[i] = b.charCodeAt(i); return u8; }

/** 그림 줄이기(data: 그림만). 실패하면 '' */
async function shrink(src, max) {
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight, 1));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * s));
    c.height = Math.max(1, Math.round(img.naturalHeight * s));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    let out = c.toDataURL('image/webp', 0.82);
    if (!out.startsWith('data:image/webp')) out = c.toDataURL('image/jpeg', 0.85);
    return out.length < 120000 ? out : '';
  } catch (e) { return ''; }
}
/** 보여 줄 수 있는 그림 주소(https·data 그림)인지 */
const imgOk = u => typeof u === 'string' && ((/^https:\/\/[^\s"'<>\\]+$/.test(u) && u.length < 1000) || (IMG_DATA.test(u) && u.length < 130000));

// ───── 공통 형식 → 저장할 본문·정보 ─────
/**
 * raws를 본문 { v, tabs, sp: [{ n, c, a }], av: [그림], m: [대사] }와 정보(목록에 보일 것)로.
 * 대사: { t(탭 번호), s(화자 번호, 없으면 -1), k, x(글), ts?, rv?, ro?, rf?, rd?, ir?, im? }
 */
async function buildBody(raws, opts) {
  const tabs = [], tabIx = new Map(), spIx = new Map(), sp = [], av = [], avIx = new Map();
  const nameInfo = new Map();
  for (const r of raws) {
    const key = r.name || '';
    if (!key) continue;
    let ni = nameInfo.get(key);
    if (!ni) nameInfo.set(key, ni = { colors: new Map(), avatar: '', n: 0 });
    ni.n++;
    if (r.color) ni.colors.set(r.color, (ni.colors.get(r.color) || 0) + 1);
    if (r.avatar) ni.avatar = r.avatar; // 마지막으로 쓴 그림
  }
  let shrunk = 0;
  const avatarOf = async src => {
    if (!src) return -1;
    if (avIx.has(src)) return avIx.get(src);
    let u = src;
    if (/^data:image\//.test(src)) u = shrunk < 300 ? await shrink(src, 96) : '';
    if (/^data:/.test(src)) shrunk++;
    const ix = imgOk(u) ? av.push(u) - 1 : -1;
    avIx.set(src, ix);
    return ix;
  };
  for (const [name, ni] of nameInfo) {
    let color = '', best = 0;
    for (const [c, k] of ni.colors) if (k > best) { best = k; color = c; } // 가장 많이 쓴 색
    spIx.set(name, sp.push({ n: name.slice(0, 60), c: color, a: await avatarOf(ni.avatar) }) - 1);
  }
  const m = [];
  let pics = 0, rolls = 0;
  for (const r of raws) {
    const tab = r.tab || '';
    if (!tabIx.has(tab)) tabIx.set(tab, tabs.push(tab) - 1);
    const x = { t: tabIx.get(tab), s: r.name ? spIx.get(r.name) : -1, k: r.kind || 's', x: String(r.text || '').slice(0, 20000) };
    if (r.ts) x.ts = r.ts;
    if (r.rv) x.rv = r.rv;
    if (r.ro) x.ro = r.ro;
    if (r.rf) x.rf = r.rf;
    if (r.rd) x.rd = r.rd;
    if (r.ir && r.ir.length) x.ir = r.ir.slice(0, 50);
    if (r.im && r.im.length) {
      const ims = [];
      for (const src of r.im.slice(0, 6)) {
        let u = src;
        if (/^data:image\//.test(src)) u = pics < 60 ? await shrink(src, 640) : '';
        if (/^data:/.test(src)) pics++;
        if (imgOk(u)) ims.push(u);
      }
      if (ims.length) x.im = ims;
    }
    if (x.k === 'r' || x.ir || x.x.split('\n').some(isDiceLine)) rolls++;
    if (!x.x && !x.rv && !x.rf && !x.im) continue;
    m.push(x);
  }
  const counts = tabs.map(() => 0);
  m.forEach(x => counts[x.t]++);
  const spCount = sp.map(() => 0);
  m.forEach(x => { if (x.s >= 0) spCount[x.s]++; });
  const ts = m.map(x => x.ts || 0).filter(Boolean);
  const meta = {
    source: opts.source, title: opts.title, memo: opts.memo, file: opts.file,
    n: m.length, rolls, tabs: tabs.map((t, i) => [t, counts[i]]),
    speakers: sp.map((s, i) => [s.n, s.c, spCount[i]]).filter(s => s[0] !== 'system' && s[2] > 0).sort((a, b) => b[2] - a[2]).slice(0, 30),
    from: ts.length ? Math.min(...ts) : 0, to: ts.length ? Math.max(...ts) : 0,
  };
  return { body: { v: 1, tabs, sp, av, m }, meta };
}

lychee.plugin('trpg-log', api => {
  const esc = api.esc;
  const st = { list: null, cache: new Map(), filter: { au: 'all', q: '' } };
  const nf = n => Number(n || 0).toLocaleString('ko-KR');
  const SRC_NAME = { ccfolia: '코코포리아', roll20: 'Roll20' };
  const PALETTE = ['#b85c5c', '#b8875c', '#8a9a4f', '#4f9a7b', '#4f86a8', '#6a6ab8', '#9a5fa8', '#a85f84'];
  const hashColor = s => { let h = 0; for (const ch of String(s)) h = (h * 31 + ch.codePointAt(0)) >>> 0; return PALETTE[h % PALETTE.length]; };
  const pad = n => String(n).padStart(2, '0');
  const dayOf = ts => { const d = new Date(ts); return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}`; };
  const hm = ts => { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const dayLong = ts => { const d = new Date(ts); return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`; };
  const localDay = dayOf;
  const isSys = s => !s || s.n === 'system' || s.n === '-' || /^(system|시스템)$/i.test(s.n);
  const auOptions = (cur, withAll) => (withAll ? [`<option value="all"${cur === 'all' ? ' selected' : ''}>모든 구분</option>`] : [])
    .concat([{ id: 0, name: api.auName(0) }].concat(api.aus()).map(a => `<option value="${a.id}"${String(cur) === String(a.id) ? ' selected' : ''}>${esc(a.name)}</option>`)).join('');
  const metaLine = m => [SRC_NAME[m.source] || m.source,
    m.from ? (dayOf(m.from) === dayOf(m.to || m.from) ? dayOf(m.from) : `${dayOf(m.from)}~${dayOf(m.to)}`) : `${localDay(m.at)} 올림`,
    `대사 ${nf(m.n)}개`, m.rolls ? `주사위 ${nf(m.rolls)}번` : ''].filter(Boolean).join(' · ');

  // ───── 목록 ─────
  async function renderList(box, params) {
    if (params && params.au != null) st.filter.au = String(params.au);
    box.innerHTML = '<div class="loading">불러오는 중…</div>';
    const r = await api.call('list');
    st.list = r.items || [];
    drawList(box, r.max);
  }
  function drawList(box, max) {
    const f = st.filter;
    const q = f.q.trim().toLowerCase();
    const items = st.list.filter(m => (f.au === 'all' || String(m.au || 0) === f.au) &&
      (!q || [m.title, m.memo, m.file].concat((m.speakers || []).map(s => s[0])).join('\n').toLowerCase().includes(q)));
    box.innerHTML = `<div class="tlg-page">
      <div class="tlg-head">
        <label class="tlg-au">구분 <select>${auOptions(f.au, true)}</select></label>
        <input type="search" class="tlg-q" placeholder="제목·화자·메모로 찾기" value="${esc(f.q)}" aria-label="기록 찾기">
        <button type="button" class="btn btn-primary tlg-add">기록 올리기</button>
      </div>
      <div class="tlg-items">${items.length ? items.map(itemHTML).join('') : st.list.length
        ? api.emptyHTML('조건에 맞는 기록이 없습니다.', '구분이나 찾는 말을 바꿔 다시 찾을 수 있습니다.')
        : api.emptyHTML('아직 올린 기록이 없습니다.', '[기록 올리기]로 코코포리아나 Roll20에서 내려받은 로그를 올리면 여기서 읽을 수 있습니다.')}</div>
      ${st.list.length >= (max || 300) ? `<p class="hint-line">기록은 ${nf(max || 300)}개까지 올릴 수 있습니다.</p>` : ''}
    </div>`;
    box.querySelector('.tlg-au select').addEventListener('change', e => { f.au = e.target.value; drawList(box, max); });
    const qi = box.querySelector('.tlg-q');
    qi.addEventListener('input', () => {
      f.q = qi.value;
      const pos = qi.selectionStart;
      drawList(box, max);
      const again = box.querySelector('.tlg-q');
      again.focus();
      try { again.setSelectionRange(pos, pos); } catch (e) { /* 지원하지 않으면 그대로 */ }
    });
    box.querySelector('.tlg-add').addEventListener('click', () => openUpload(box));
    box.querySelectorAll('[data-log]').forEach(b => b.addEventListener('click', () => api.go('read', { id: b.dataset.log })));
  }
  function itemHTML(m) {
    const names = (m.speakers || []).slice(0, 8).map(s => `<span style="--tlg-c:${esc(s[1] || hashColor(s[0]))}">${esc(s[0])}</span>`).join('');
    return `<button type="button" class="tlg-item" data-log="${esc(m.id)}">
      <span class="tlg-item-top"><span class="tlg-src tlg-src-${esc(m.source)}">${esc(SRC_NAME[m.source] || m.source)}</span>
        <b class="tlg-item-title">${esc(m.title)}</b>${m.au ? `<span class="au-tag">${esc(api.auName(m.au))}</span>` : ''}</span>
      <span class="tlg-item-meta">${esc(metaLine(m))}</span>
      ${names ? `<span class="tlg-names">${names}</span>` : ''}
      ${m.memo ? `<span class="tlg-item-memo">${esc(m.memo.split('\n')[0])}</span>` : ''}
    </button>`;
  }

  // ───── 올리기 ─────
  async function readFiles(files) {
    const docs = [];
    for (const f of files) {
      if (f.size > 80 * 1024 * 1024) throw new Error(`‘${f.name}’ 파일이 너무 큽니다(80MB까지).`);
      if (/\.zip$/i.test(f.name) || f.type === 'application/zip') {
        for (const e of await unzip(await f.arrayBuffer())) docs.push({ name: e.name.split('/').pop(), file: f.name, text: new TextDecoder().decode(e.data) });
      } else docs.push({ name: f.name, file: f.name, text: await f.text() });
    }
    return docs;
  }
  function parseDocs(docs) {
    const parts = [];
    for (const d of docs) {
      let r = null;
      const s = d.text.replace(/^\uFEFF/, '').trimStart();
      if (/\.json$/i.test(d.name) || /^[[{]/.test(s)) {
        let obj = null;
        try { obj = JSON.parse(s); } catch (e) { obj = null; }
        const raws = obj && parseCcfoliaJson(obj);
        if (raws) r = { source: 'ccfolia', raws, title: '' };
      } else r = parseHtml(d.text);
      if (!r || !r.raws.length) throw new Error(`‘${d.name}’에서 코코포리아·Roll20 대사를 찾지 못했습니다. 로그 출력이나 채팅 기록 페이지를 저장한 파일인지 확인해 주세요.`);
      parts.push(Object.assign(r, { name: d.name }));
    }
    const src = parts[0].source;
    if (parts.some(p => p.source !== src)) throw new Error('코코포리아 기록과 Roll20 기록은 따로 올려 주세요.');
    let raws = [].concat(...parts.map(p => p.raws));
    if (parts.length > 1 && raws.every(m => m.ts)) raws = raws.map((m, i) => [m, i]).sort((a, b) => a[0].ts - b[0].ts || a[1] - b[1]).map(x => x[0]);
    return { source: src, raws, names: parts.map(p => p.name), file: docs[0].file || '', docTitle: parts[0].title };
  }
  /** 기본 제목: 파일 이름(코코포리아의 '[main]' 같은 탭 표시는 빼고) → 문서 제목 → '형식 기록 날짜' */
  const titleFrom = p => {
    let t = String(p.file || '').replace(/\.(html?|json|zip)$/i, '').replace(/\s*\[[^\]]{1,30}\]\s*$/, '').replace(/_+/g, ' ').trim();
    if (!t && p.docTitle && !/^(ccfolia - logs|chat archive)|roll20/i.test(p.docTitle)) t = p.docTitle.replace(/\s*-\s*(로그|ログ|logs?)$/i, '').trim();
    if (!t) { const ts = p.raws.map(m => m.ts).filter(Boolean); t = `${SRC_NAME[p.source]} 기록 ${dayOf(ts.length ? Math.min(...ts) : Date.now())}`; }
    return t.slice(0, 100);
  };
  function openUpload(listBox) {
    const S = { parsed: null };
    const curAu = st.filter.au === 'all' ? 0 : Number(st.filter.au) || 0;
    api.openModal(api.modalHead('TRPG 기록 올리기') + `<form class="stack modal-body tlg-up" novalidate>
        <p class="hint-line">코코포리아: 방 메뉴의 [로그 출력]으로 받은 .html(또는 .zip) 파일. Roll20: 게임 페이지의 [Chat Archive]를 열고 브라우저에서 ‘다른 이름으로 저장’한 .html 파일, 또는 채팅 기록을 드래그해 복사한 뒤 아래 칸에 붙여넣기. 파일은 이 브라우저에서 읽고, 대사만 압축해 사이트에 올립니다.</p>
        <label class="tlg-drop"><input type="file" accept=".html,.htm,.zip,.json,text/html,application/zip,application/json" multiple>
          <span><b>파일 고르기</b> 또는 여기로 끌어 놓기<br><small>여러 개를 고르면 한 기록으로 합칩니다</small></span></label>
        <div class="tlg-paste" contenteditable="true" role="textbox" aria-label="Roll20 채팅 붙여넣기" data-ph="Roll20 채팅을 복사해 여기에 붙여넣기(Ctrl+V)"></div>
        <div class="tlg-sum" role="status"></div>
        <div class="tlg-fields" hidden>
          <label>제목 <input name="title" maxlength="100" required></label>
          <label>구분 <select name="au">${auOptions(curAu, false)}</select></label>
          <label>메모 <textarea name="memo" maxlength="1000" rows="2" placeholder="시나리오, 참가자, 회차 등(선택)"></textarea></label>
        </div>
        <p class="form-err" role="alert"></p>
        <div class="row"><button type="submit" class="btn btn-primary" disabled>올리기</button><button type="button" class="btn" data-act="close">취소</button></div>
      </form>`, card => {
      const f = card.querySelector('.tlg-up');
      const err = f.querySelector('.form-err');
      const sum = f.querySelector('.tlg-sum');
      const btn = f.querySelector('[type=submit]');
      const drop = f.querySelector('.tlg-drop');
      const paste = f.querySelector('.tlg-paste');
      const take = async (docs, label) => {
        err.textContent = '';
        sum.textContent = '읽는 중…';
        try {
          const p = parseDocs(docs);
          S.parsed = p;
          showSummary(p, label);
        } catch (ex) {
          S.parsed = null;
          sum.textContent = '';
          err.textContent = api.errMsg(ex);
          btn.disabled = true;
          f.querySelector('.tlg-fields').hidden = true;
        }
      };
      const showSummary = (p, label) => {
        const tabs = new Map();
        p.raws.forEach(m => tabs.set(m.tab || '', (tabs.get(m.tab || '') || 0) + 1));
        const names = new Map();
        p.raws.forEach(m => { if (m.name && m.name !== 'system') names.set(m.name, (names.get(m.name) || 0) + 1); });
        const top = Array.from(names).sort((a, b) => b[1] - a[1]).slice(0, 10).map(x => x[0]);
        const ts = p.raws.map(m => m.ts).filter(Boolean);
        sum.innerHTML = `<p><b>${esc(SRC_NAME[p.source])}</b> 기록 · ${esc(label)} · 대사 ${nf(p.raws.length)}개${ts.length ? ` · ${esc(dayOf(Math.min(...ts)))}~${esc(dayOf(Math.max(...ts)))}` : ''}</p>
          ${top.length ? `<p class="tlg-sum-names">화자: ${top.map(esc).join(', ')}${names.size > top.length ? ` 외 ${nf(names.size - top.length)}명` : ''}</p>` : ''}
          ${tabs.size > 1 ? `<fieldset class="fs"><legend>올릴 탭</legend><div class="checks tlg-tabs">${Array.from(tabs).map(([t, n], i) =>
            `<label class="check"><input type="checkbox" name="tab" value="${i}" checked><span>${esc(t || '(탭 없음)')} <small>${nf(n)}</small></span></label>`).join('')}</div></fieldset>` : ''}`;
        S.tabNames = Array.from(tabs.keys());
        f.querySelector('.tlg-fields').hidden = false;
        if (!f.elements.title.value) f.elements.title.value = titleFrom(p);
        btn.disabled = false;
      };
      f.querySelector('input[type=file]').addEventListener('change', async e => {
        const files = Array.from(e.target.files || []);
        if (!files.length) return;
        try { await take(await readFiles(files), files.length > 1 ? `파일 ${files.length}개` : files[0].name); } catch (ex) { err.textContent = api.errMsg(ex); sum.textContent = ''; }
      });
      drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('on'); });
      drop.addEventListener('dragleave', () => drop.classList.remove('on'));
      drop.addEventListener('drop', async e => {
        e.preventDefault();
        drop.classList.remove('on');
        const files = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
        if (!files.length) return;
        try { await take(await readFiles(files), files.length > 1 ? `파일 ${files.length}개` : files[0].name); } catch (ex) { err.textContent = api.errMsg(ex); sum.textContent = ''; }
      });
      paste.addEventListener('paste', e => {
        e.preventDefault();
        const html = (e.clipboardData && e.clipboardData.getData('text/html')) || '';
        if (!html) { err.textContent = '서식이 있는 채로 복사해 주세요. Roll20 채팅 창에서 대사를 드래그해 복사하면 됩니다.'; return; }
        paste.textContent = '붙여넣은 채팅을 읽었습니다.';
        take([{ name: '붙여넣은 채팅', file: '', text: html }], '붙여넣은 채팅');
      });
      paste.addEventListener('beforeinput', e => { if (e.inputType !== 'insertFromPaste') e.preventDefault(); });
      f.addEventListener('submit', async e => {
        e.preventDefault();
        if (!S.parsed) return;
        const title = f.elements.title.value.trim();
        if (!title) { err.textContent = '기록 제목을 입력해 주세요.'; f.elements.title.focus(); return; }
        const keep = f.querySelectorAll('input[name=tab]').length
          ? new Set(Array.from(f.querySelectorAll('input[name=tab]:checked')).map(x => S.tabNames[+x.value])) : null;
        const raws = keep ? S.parsed.raws.filter(m => keep.has(m.tab || '')) : S.parsed.raws;
        if (!raws.length) { err.textContent = '올릴 탭을 하나 이상 골라 주세요.'; return; }
        btn.disabled = true;
        err.textContent = '';
        try {
          const id = await upload(raws, {
            source: S.parsed.source, title, memo: f.elements.memo.value, file: S.parsed.names.join(', ').slice(0, 120),
          }, Number(f.elements.au.value) || 0, t => { btn.textContent = t; });
          api.closeModal();
          api.toast('기록을 올렸습니다.');
          api.go('read', { id });
        } catch (ex) {
          err.textContent = api.errMsg(ex);
          btn.disabled = false;
          btn.textContent = '올리기';
        }
      });
    });
  }
  async function upload(raws, opts, au, progress) {
    progress('정리하는 중…');
    const { body, meta } = await buildBody(raws, opts);
    const json = new TextEncoder().encode(JSON.stringify(body));
    const z = canZip();
    const data = z ? toB64(await gzip(json)) : JSON.stringify(body);
    const LEN = 30000;
    const parts = [];
    for (let i = 0; i < data.length; i += LEN) parts.push(data.slice(i, i + LEN));
    if (parts.length > 400) throw new Error('기록이 너무 큽니다. 올릴 탭을 줄이거나 나눠서 올려 주세요.');
    const s = await api.call('start', Object.assign(meta, { parts: parts.length, size: data.length, z: z ? 1 : 0 }), au);
    const step = s.put || 8;
    for (let i = 0; i < parts.length; i += step) {
      progress(`올리는 중… ${Math.round(i / parts.length * 100)}%`);
      await api.call('put', s.id, i, parts.slice(i, i + step));
    }
    progress('마무리하는 중…');
    const m = await api.call('finish', s.id);
    st.cache.set(s.id, { meta: m, body });
    return s.id;
  }

  // ───── 읽기 ─────
  async function loadBody(id, onProgress) {
    const meta = await api.call('get', id);
    const hit = st.cache.get(id);
    if (hit && hit.meta.parts === meta.parts && hit.meta.size === meta.size) { hit.meta = meta; return hit; }
    const parts = [];
    for (let i = 0; i < meta.parts; i += 20) {
      onProgress(Math.round(i / meta.parts * 100));
      const r = await api.call('parts', id, i, 20);
      parts.push(...r.parts);
    }
    const data = parts.join('');
    let body;
    if (meta.z) {
      if (typeof DecompressionStream === 'undefined') throw new Error('이 브라우저는 압축한 기록을 풀 수 없습니다. 최신 브라우저로 열어 주세요.');
      body = JSON.parse(new TextDecoder().decode(await gunzip(fromB64(data))));
    } else body = JSON.parse(data);
    if (!body || !Array.isArray(body.m)) throw new Error('기록을 읽지 못했습니다.');
    const out = { meta, body };
    st.cache.set(id, out);
    while (st.cache.size > 2) st.cache.delete(st.cache.keys().next().value);
    return out;
  }
  const PAGE = 300;
  async function renderRead(box, params) {
    const id = String(params.id || '');
    box.innerHTML = '<div class="loading tlg-loading">불러오는 중…</div>';
    let got;
    try {
      got = await loadBody(id, p => { const l = box.querySelector('.tlg-loading'); if (l) l.textContent = `불러오는 중… ${p}%`; });
    } catch (e) {
      box.innerHTML = api.emptyHTML(/삭제된/.test(api.errMsg(e)) ? '삭제된 기록입니다.' : '기록을 불러오지 못했습니다.', api.errMsg(e));
      return;
    }
    const R = { id, meta: got.meta, body: got.body, f: { tabs: new Set(), sp: -1, dice: false, noWhisper: false, q: '' }, shown: 0, list: [] };
    box.tlRead = R;
    api.setTitle(R.meta.title);
    drawRead(box, R);
  }
  function headHTML(R) {
    const m = R.meta;
    const me = api.me();
    const by = api.persona(m.by, 0);
    return `<div class="tlg-rhead">
      <h2 class="tlg-rtitle">${esc(m.title)}</h2>
      <p class="tlg-rmeta">${esc(metaLine(m))}${m.au ? ` · <span class="au-tag">${esc(api.auName(m.au))}</span>` : ''} · ${esc(by ? by.displayName : '')} 올림</p>
      ${m.memo ? `<p class="tlg-memo">${esc(m.memo).replace(/\n/g, '<br>')}</p>` : ''}
      <div class="tlg-rbtns">
        <button type="button" class="link-btn" data-x="edit">정보 수정</button>
        <button type="button" class="link-btn" data-x="txt">텍스트로 받기</button>
        ${me && m.by === me.id ? '<button type="button" class="link-btn danger" data-x="del">삭제</button>' : ''}
      </div>
    </div>`;
  }
  function drawRead(box, R) {
    const b = R.body;
    const tabCount = b.tabs.map(() => 0);
    b.m.forEach(x => tabCount[x.t]++);
    const spCount = b.sp.map(() => 0);
    b.m.forEach(x => { if (x.s >= 0) spCount[x.s]++; });
    const spOrder = b.sp.map((s, i) => i).filter(i => spCount[i] && !isSys(b.sp[i])).sort((x, y) => spCount[y] - spCount[x]);
    const hasWhisper = b.m.some(x => x.k === 'w');
    const hasDice = b.m.some(x => x.k === 'r' || x.ir || x.x.indexOf('＞') >= 0);
    box.innerHTML = `<div class="tlg-read">
      <div class="tlg-rhead-box">${headHTML(R)}</div>
      <div class="tlg-tools">
        ${b.tabs.length > 1 ? `<div class="tlg-chips" role="group" aria-label="탭">${b.tabs.map((t, i) =>
          `<button type="button" class="tlg-chip" data-tab="${i}" aria-pressed="false">${esc(t || '(탭 없음)')} <small>${nf(tabCount[i])}</small></button>`).join('')}</div>` : ''}
        <div class="tlg-filters">
          <input type="search" class="tlg-rq" placeholder="대사 찾기" aria-label="대사 찾기">
          ${spOrder.length > 1 ? `<select class="tlg-sp" aria-label="화자"><option value="-1">모든 화자</option>${spOrder.map(i =>
            `<option value="${i}">${esc(b.sp[i].n)} (${nf(spCount[i])})</option>`).join('')}</select>` : ''}
          ${hasDice ? '<label class="check tlg-dicechk"><input type="checkbox" class="tlg-dice"><span>주사위만</span></label>' : ''}
          ${hasWhisper ? '<label class="check"><input type="checkbox" class="tlg-nowh"><span>귓속말 숨기기</span></label>' : ''}
        </div>
        <p class="tlg-count" role="status"></p>
      </div>
      <div class="tlg-log" role="log" aria-label="기록"></div>
      <div class="tlg-more"></div>
    </div>`;
    // 프로필 그림을 못 불러오면(지운 그림, 로그인해야 보이는 그림) 첫 글자로
    box.querySelector('.tlg-log').addEventListener('error', e => {
      const img = e.target;
      if (!img || !img.classList || !img.classList.contains('tlg-av')) return;
      const sp = R.body.sp[+img.dataset.s];
      if (sp) img.outerHTML = letterAv(sp);
    }, true);
    const head = box.querySelector('.tlg-rhead-box');
    head.addEventListener('click', e => {
      const x = e.target.closest('[data-x]');
      if (!x) return;
      if (x.dataset.x === 'edit') openEdit(R, box);
      if (x.dataset.x === 'txt') downloadText(R);
      if (x.dataset.x === 'del') removeLog(R);
    });
    box.querySelectorAll('[data-tab]').forEach(c => c.addEventListener('click', () => {
      const i = +c.dataset.tab;
      if (R.f.tabs.has(i)) R.f.tabs.delete(i); else R.f.tabs.add(i);
      c.setAttribute('aria-pressed', String(R.f.tabs.has(i)));
      applyFilter(box, R);
    }));
    let qt = 0;
    box.querySelector('.tlg-rq').addEventListener('input', e => { clearTimeout(qt); qt = setTimeout(() => { R.f.q = e.target.value.trim(); applyFilter(box, R); }, 200); });
    const spSel = box.querySelector('.tlg-sp');
    if (spSel) spSel.addEventListener('change', () => { R.f.sp = +spSel.value; applyFilter(box, R); });
    const dice = box.querySelector('.tlg-dice');
    if (dice) dice.addEventListener('change', () => { R.f.dice = dice.checked; applyFilter(box, R); });
    const nowh = box.querySelector('.tlg-nowh');
    if (nowh) nowh.addEventListener('change', () => { R.f.noWhisper = nowh.checked; applyFilter(box, R); });
    applyFilter(box, R);
  }
  function applyFilter(box, R) {
    const f = R.f, b = R.body;
    const q = f.q.toLowerCase();
    R.list = [];
    for (let i = 0; i < b.m.length; i++) {
      const x = b.m[i];
      if (f.tabs.size && !f.tabs.has(x.t)) continue;
      if (f.sp >= 0 && x.s !== f.sp) continue;
      if (f.noWhisper && x.k === 'w') continue;
      if (f.dice && !(x.k === 'r' || x.ir || x.x.split('\n').some(isDiceLine))) continue;
      if (q) {
        const hay = (x.x.replace(IR_RE, '') + '\n' + (x.rv || '') + '\n' + (x.rf || '') + '\n' + (x.s >= 0 ? b.sp[x.s].n : '')).toLowerCase();
        if (hay.indexOf(q) < 0) continue;
      }
      R.list.push(i);
    }
    const filtered = f.tabs.size || f.sp >= 0 || f.dice || f.noWhisper || q;
    box.querySelector('.tlg-count').textContent = filtered ? `대사 ${nf(R.list.length)}개 / 전체 ${nf(b.m.length)}개` : `대사 ${nf(b.m.length)}개`;
    R.shown = 0;
    R.prev = null;
    const log = box.querySelector('.tlg-log');
    log.innerHTML = R.list.length ? '' : api.emptyHTML('조건에 맞는 대사가 없습니다.', '');
    more(box, R);
  }
  function more(box, R) {
    const log = box.querySelector('.tlg-log');
    const end = Math.min(R.list.length, R.shown + PAGE);
    let html = '';
    for (let j = R.shown; j < end; j++) {
      const x = R.body.m[R.list[j]];
      html += msgHTML(R, x, R.prev);
      R.prev = x;
    }
    log.insertAdjacentHTML('beforeend', html);
    R.shown = end;
    const m = box.querySelector('.tlg-more');
    if (R.io) R.io.disconnect();
    if (R.shown < R.list.length) {
      m.innerHTML = `<button type="button" class="btn tlg-morebtn">더 보기 (${nf(R.list.length - R.shown)}개 남음)</button>`;
      m.querySelector('button').addEventListener('click', () => more(box, R));
      if ('IntersectionObserver' in window) {
        R.io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting) && box.isConnected) more(box, R); }, { rootMargin: '900px 0px' });
        R.io.observe(m);
      }
    } else m.innerHTML = '';
  }

  // ───── 대사 그리기 ─────
  const safeColor = c => (HEX6.test(String(c || '')) ? c : '');
  function hl(s, q) {
    if (!q) return esc(s);
    const low = s.toLowerCase(), ql = q.toLowerCase();
    let i = 0, out = '', k;
    while ((k = low.indexOf(ql, i)) >= 0) { out += esc(s.slice(i, k)) + '<mark>' + esc(s.slice(k, k + q.length)) + '</mark>'; i = k + q.length; }
    return out + esc(s.slice(i));
  }
  /** 글 한 줄: 주소는 링크로, 찾는 말은 표시 */
  function inline(s, q) {
    const re = /https?:\/\/[^\s<>"'\uE000\uE001]+/g;
    let out = '', i = 0, m;
    while ((m = re.exec(s))) {
      out += hl(s.slice(i, m.index), q);
      out += `<a href="${esc(m[0])}" target="_blank" rel="noopener noreferrer nofollow">${hl(m[0], q)}</a>`;
      i = m.index + m[0].length;
    }
    return out + hl(s.slice(i), q);
  }
  function lineHTML(line, x, q) {
    if (isDiceLine(line)) {
      const d = splitDice(line);
      return `<span class="tlg-dline"><span class="tlg-dhead">${inline(d.head, q)}</span> ＞ <b class="tlg-dres tlg-o-${d.o || 'none'}">${hl(d.last, q)}</b></span>`;
    }
    return line.split(IR_RE).map((part, k) => {
      if (k % 2 === 0) return inline(part, q);
      const r = x.ir && x.ir[+part];
      return r ? `<span class="tlg-ir" title="${esc(r.f || '')}">${esc(r.v)}</span>` : '';
    }).join('');
  }
  function textHTML(x, q) {
    let h = x.x ? x.x.split('\n').map(l => lineHTML(l, x, q)).join('<br>') : '';
    if (x.rf) { // Roll20 굴림: 식 (눈) = 합
      h += `<span class="tlg-r20"><span class="tlg-dhead">${hl(x.rf || '', q)}</span>${x.rd ? ` <small>(${esc(x.rd)})</small>` : ''} = <b class="tlg-dres tlg-o-none">${hl(x.rv || '', q)}</b></span>`;
    } else if (x.rv) {
      const d = x.rv.indexOf('＞') >= 0 ? splitDice(x.rv) : { head: '', last: x.rv };
      h += `<span class="tlg-dline">${d.head ? `<span class="tlg-dhead">${hl(d.head, q)}</span> ＞ ` : ''}<b class="tlg-dres tlg-o-${esc(x.ro || outcomeOf(d.last) || 'none')}">${hl(d.last, q)}</b></span>`;
    }
    if (x.im) h += `<span class="tlg-ims">${x.im.filter(imgOk).map(u => `<img src="${esc(u)}" alt="" loading="lazy" referrerpolicy="no-referrer">`).join('')}</span>`;
    return h;
  }
  /** 그림이 없거나 못 불러올 때: 이름 첫 글자(괄호 같은 기호는 건너뜀) */
  const letterAv = sp => `<span class="tlg-av" style="--tlg-c:${esc(safeColor(sp.c) || hashColor(sp.n))}" aria-hidden="true">${esc(Array.from(sp.n).find(ch => /[\p{L}\p{N}]/u.test(ch)) || '?')}</span>`;
  function avatarHTML(R, s) {
    const sp = s >= 0 ? R.body.sp[s] : null;
    if (!sp) return '<span class="tlg-av tlg-av-none" aria-hidden="true"></span>';
    const u = sp.a >= 0 ? R.body.av[sp.a] : '';
    if (imgOk(u)) return `<img class="tlg-av" src="${esc(u)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-s="${s}">`;
    return letterAv(sp);
  }
  function msgHTML(R, x, prev) {
    const b = R.body, q = R.f.q;
    const sp = x.s >= 0 ? b.sp[x.s] : null;
    let pre = '';
    const newDay = x.ts && (!prev || !prev.ts || dayOf(prev.ts) !== dayOf(x.ts));
    if (newDay) pre = `<div class="tlg-day"><span>${esc(dayLong(x.ts))}</span></div>`;
    const sub = b.tabs.length > 1 && x.t > 0;
    // 탭 표시: 첫 탭(보통 메인)이 아닌 대사에만
    const tabTag = b.tabs.length > 1 && x.t > 0 ? `<span class="tlg-tab">${esc(b.tabs[x.t] || '')}</span>` : '';
    if (x.k === 'e') {
      return pre + `<div class="tlg-m tlg-e${sub ? ' tlg-sub' : ''}">${tabTag}${sp ? `<b style="color:${esc(safeColor(sp.c) || 'inherit')}">${hl(sp.n, q)}</b> ` : ''}${textHTML(x, q)}</div>`;
    }
    if (x.k === 'n' || (isSys(sp) && x.k !== 'w')) {
      return pre + `<div class="tlg-m tlg-n${sub ? ' tlg-sub' : ''}">${tabTag}${textHTML(x, q)}</div>`;
    }
    const cont = !newDay && prev && prev.s === x.s && prev.t === x.t && prev.k !== 'n' && prev.k !== 'e' && (prev.k === 'w') === (x.k === 'w') &&
      !(x.ts && prev.ts && x.ts - prev.ts > 600e3);
    const color = sp ? safeColor(sp.c) : '';
    const cls = ['tlg-m', 'tlg-s'];
    if (cont) cls.push('tlg-cont');
    if (sub) cls.push('tlg-sub');
    if (x.k === 'w') cls.push('tlg-w');
    if (x.k === 'r' || x.rv || x.rf) cls.push('tlg-roll');
    return pre + `<div class="${cls.join(' ')}"${color ? ` style="--tlg-c:${esc(color)}"` : ''}>
      ${cont ? '<span class="tlg-av-gap"></span>' : avatarHTML(R, x.s)}
      <div class="tlg-mb">${cont ? '' : `<p class="tlg-who"><b class="tlg-name">${sp ? hl(sp.n, q) : ''}</b>${x.k === 'w' ? '<span class="tlg-wtag">귓속말</span>' : ''}${tabTag}${x.ts ? `<time>${esc(hm(x.ts))}</time>` : ''}</p>`}
        <div class="tlg-text">${textHTML(x, q)}</div></div>
    </div>`;
  }

  // ───── 정보 수정·텍스트로 받기·삭제 ─────
  function openEdit(R, box) {
    const m = R.meta;
    api.openModal(api.modalHead('기록 정보 수정') + `<form class="stack modal-body tlg-edit" novalidate>
        <label>제목 <input name="title" maxlength="100" value="${esc(m.title)}" required></label>
        <label>구분 <select name="au">${auOptions(m.au || 0, false)}</select></label>
        <label>메모 <textarea name="memo" maxlength="1000" rows="3">${esc(m.memo || '')}</textarea></label>
        <p class="form-err" role="alert"></p>
        <div class="row"><button type="submit" class="btn btn-primary">저장</button><button type="button" class="btn" data-act="close">취소</button></div>
      </form>`, card => {
      const f = card.querySelector('.tlg-edit');
      f.addEventListener('submit', async e => {
        e.preventDefault();
        const b = f.querySelector('[type=submit]');
        b.disabled = true;
        try {
          R.meta = await api.call('edit', R.id, { title: f.elements.title.value, memo: f.elements.memo.value }, Number(f.elements.au.value) || 0);
          const hit = st.cache.get(R.id);
          if (hit) hit.meta = R.meta;
          api.closeModal();
          api.toast('기록 정보를 저장했습니다.');
          redrawHead(box, R);
        } catch (ex) { f.querySelector('.form-err').textContent = api.errMsg(ex); b.disabled = false; }
      });
    });
  }
  function redrawHead(box, R) {
    const h = box.querySelector('.tlg-rhead-box');
    if (h) h.innerHTML = headHTML(R);
    api.setTitle(R.meta.title);
  }
  function downloadText(R) {
    const b = R.body, m = R.meta;
    const lines = [m.title, metaLine(m), ''];
    if (m.memo) lines.push(m.memo, '');
    let day = '';
    for (const x of b.m) {
      if (x.ts && dayOf(x.ts) !== day) { day = dayOf(x.ts); lines.push('', `── ${dayLong(x.ts)} ──`); }
      const sp = x.s >= 0 ? b.sp[x.s] : null;
      const tab = b.tabs.length > 1 ? `[${b.tabs[x.t]}] ` : '';
      let text = x.x.replace(IR_RE, (_, i) => { const r = x.ir && x.ir[+i]; return r ? `[${r.v}]` : ''; });
      if (x.rf || x.rv) text += (text ? ' ' : '') + (x.rf ? `${x.rf}${x.rd ? ` (${x.rd})` : ''} = ${x.rv}` : x.rv);
      if (x.im) text += (text ? ' ' : '') + x.im.filter(u => /^https:/.test(u)).join(' ');
      const who = x.k === 'n' || isSys(sp) ? '' : (sp ? sp.n : '') + (x.k === 'w' ? '(귓속말)' : '') + (x.k === 'e' ? ' ' : ': ');
      const time = x.ts ? hm(x.ts) + ' ' : '';
      const body = text.split('\n');
      lines.push(time + tab + who + body[0]);
      body.slice(1).forEach(l => lines.push('    ' + l));
    }
    const name = m.title.replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'TRPG 기록';
    api.download(name + '.txt', lines.join('\n') + '\n', 'text/plain');
  }
  async function removeLog(R) {
    if (!(await api.confirm(`‘${R.meta.title}’ 기록을 삭제할까요? 되돌릴 수 없습니다.`, '삭제'))) return;
    try {
      let left = 1, rounds = 0;
      while (left > 0 && rounds++ < 60) left = (await api.call('remove', R.id)).left;
      st.cache.delete(R.id);
      api.toast('기록을 삭제했습니다.');
      api.go('list', {}, { replace: true });
    } catch (e) { api.toast(api.errMsg(e)); }
  }

  return {
    pages: {
      list: { title: 'TRPG 기록', render: renderList, refresh: async (box, params) => { if (box.querySelector('.tlg-page')) { const r = await api.call('list'); st.list = r.items || []; drawList(box, r.max); } else await renderList(box, params); } },
      read: {
        title: 'TRPG 기록',
        render: renderRead,
        // 상대가 정보를 바꾸거나 지웠을 때: 본문·거르기·스크롤은 그대로 두고 위쪽만
        refresh: async box => {
          const R = box.tlRead;
          if (!R) return;
          try { R.meta = await api.call('get', R.id); const hit = st.cache.get(R.id); if (hit) hit.meta = R.meta; redrawHead(box, R); } catch (e) {
            box.innerHTML = api.emptyHTML('삭제된 기록입니다.', '');
          }
        },
      },
    },
    menu: [{ page: 'list', label: 'TRPG 기록', icon: 'dice', desc: '코코포리아·Roll20 채팅 로그를 올려 두고 읽기' }],
    auLinks: [{ page: 'list', label: 'TRPG 기록' }],
  };
});
