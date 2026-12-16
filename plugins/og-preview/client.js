// 공개 링크 미리보기·발췌 공유 플러그인(화면)
// - 공유 창의 '발췌 이미지': 리디북스의 '이미지로 공유'처럼 본문을 드래그해 고르고(글에서 바로 고르면 뜨는 단추로도) 배경·글꼴·크기·비율을 정해
//   정사각·세로·스토리·가로 이미지로 저장하거나 공유합니다(누구나, 어느 글이든. 이미지는 이 기기에서만 만듦)
// - 공유 창의 'SNS 미리보기': 공개 링크의 미리보기 방식(기본값·이미지형·발췌형). 글쓴이는 발췌 이미지 화면에서
//   꾸민 모양을 [SNS 미리보기로]로 그대로 카드에 쓸 수 있습니다
// - 발췌형 카드는 글쓴이의 브라우저가 그려서 올립니다(공개 링크를 켤 때, 글을 고친 뒤 공유 창을 열 때)
// - 설정 → 플러그인: 사이트 기본 방식과 카드 색
lychee.plugin('og-preview', api => {
  const MODE_NAME = { image: '이미지형', excerpt: '발췌형' };
  const esc = api.esc;
  const busy = new Set(); // 카드를 그리는 중인 글
  const RATIOS = {
    square: { w: 1080, h: 1080, label: '정사각', note: '1:1' },
    portrait: { w: 1080, h: 1350, label: '세로', note: '4:5' },
    story: { w: 1080, h: 1920, label: '스토리', note: '9:16' },
    wide: { w: 1200, h: 630, label: 'SNS 카드', note: '1.91:1' },
  };
  const SWATCHES = [
    ['종이', '#f3ede2'], ['먹', '#1f1d24'], ['밤하늘', '#1e2b47'], ['숲', '#2e4a3b'],
    ['장미', '#b4475e'], ['라벤더', '#d4c8ea'], ['하늘', '#cfe2ec'], ['모래', '#e5d1b5'],
  ];
  const FONTS = { body: '본문 글꼴', ui: '화면 글꼴', display: '제목 글꼴' };
  const SIZE_K = [0.038, 0.045, 0.053, 0.062, 0.072]; // 글자 크기 1~5(그림 폭에 대한 비율)
  const QUOTE_MAX = 400;

  /** 이 글의 미리보기에 카드가 필요한지(이미지형이어도 사진이 없거나 열람 주의 글이면 카드) */
  const needsCard = (post, mode) => {
    const t = api.postText(post);
    return mode === 'excerpt' || !(post.media && post.media.length) || !!t.cw;
  };

  // ── 글자·그림 도우미 ──
  let fontsReady = null;
  function fontsOf() {
    if (fontsReady) return fontsReady;
    const css = getComputedStyle(document.documentElement);
    const f = {
      body: css.getPropertyValue('--font-body').trim() || 'serif',
      ui: css.getPropertyValue('--font-ui').trim() || 'sans-serif',
      display: css.getPropertyValue('--font-display').trim() || css.getPropertyValue('--font-body').trim() || 'serif',
    };
    fontsReady = Promise.race([
      Promise.all(['body', 'display'].map(k => document.fonts.load(`400 44px ${f[k]}`, '가“')).concat([document.fonts.load(`600 40px ${f.ui}`, '가')])),
      new Promise(res => setTimeout(res, 2500)),
    ]).catch(() => { /* 기본 글꼴로 */ }).then(() => f);
    return fontsReady;
  }
  /** 글자를 폭에 맞춰 줄로 나눔. 띄어쓰기에서 먼저 나누고, 한 단어가 너무 길면 글자 단위로. max줄을 넘으면 …로 자름 */
  function lines(g, text, width, max) {
    const out = [];
    const paras = String(text).replace(/\r/g, '').split(/\n+/).map(s => s.replace(/[ \t]+/g, ' ').trim()).filter(Boolean);
    let cut = false;
    for (const para of paras) {
      let cur = '';
      for (const word of para.split(' ')) {
        const tryLine = cur ? cur + ' ' + word : word;
        if (g.measureText(tryLine).width <= width) { cur = tryLine; continue; }
        if (cur) { out.push(cur); cur = ''; }
        if (g.measureText(word).width <= width) { cur = word; continue; }
        for (const ch of Array.from(word)) {
          if (g.measureText(cur + ch).width > width && cur) { out.push(cur); cur = ch; } else cur += ch;
        }
      }
      if (cur) out.push(cur);
      if (out.length > max) { cut = true; break; }
    }
    if (out.length > max) { out.length = max; cut = true; }
    if (cut && out.length) {
      let last = out[out.length - 1];
      while (last && g.measureText(last + '…').width > width) last = Array.from(last).slice(0, -1).join('');
      out[out.length - 1] = last.replace(/\s+$/, '') + '…';
    }
    return { lines: out, cut };
  }
  function roundRect(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }
  function hexRgb(h) { const n = parseInt(String(h || '#000000').slice(1), 16) || 0; return [n >> 16, (n >> 8) & 255, n & 255]; }
  /** 배경에 잘 보이는 글자색 */
  function inkFor(hex) {
    const [r, g, b] = hexRgb(hex).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.32 ? '#231f22' : '#fbf8f3';
  }
  function hslHex(h, s, l) {
    s /= 100; l /= 100;
    const k = n => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
    const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return '#' + [f(0), f(8), f(4)].map(x => Math.round(x * 255).toString(16).padStart(2, '0')).join('');
  }
  const absUrl = u => { try { return new URL(u, location.href).href; } catch (e) { return ''; } };
  const imgCache = new Map();
  function loadImg(url) {
    if (!url) return Promise.resolve(null);
    if (!imgCache.has(url)) imgCache.set(url, api.loadImage(url).catch(() => null));
    return imgCache.get(url);
  }
  function drawCover(g, img, w, h) {
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const k = Math.max(w / iw, h / ih);
    g.drawImage(img, (w - iw * k) / 2, (h - ih * k) / 2, iw * k, ih * k);
  }

  /**
   * 발췌 이미지(=발췌형 카드) 그리기
   * o: { w, h, quote, label(열람 주의 등), who: persona, auName, site, bg: { color, img }, ink, font, size(1~5), align, show: { au, site, avatar } }
   * 돌려주는 것: { cv, cut(글이 길어 잘렸는지) }
   */
  async function drawExcerpt(o) {
    const f = await fontsOf();
    const W = o.w, H = o.h, wide = W / H > 1.4;
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const g = cv.getContext('2d');
    // 배경: 사진은 어둡게 깔고, 색은 그대로
    if (o.bg.img) {
      g.fillStyle = '#16131c';
      g.fillRect(0, 0, W, H);
      drawCover(g, o.bg.img, W, H);
      const grad = g.createLinearGradient(0, 0, 0, H);
      grad.addColorStop(0, 'rgba(16,13,22,0.42)');
      grad.addColorStop(1, 'rgba(16,13,22,0.62)');
      g.fillStyle = grad;
      g.fillRect(0, 0, W, H);
    } else {
      g.fillStyle = o.bg.color;
      g.fillRect(0, 0, W, H);
    }
    const ink = o.ink || (o.bg.img ? '#fbf8f3' : inkFor(o.bg.color));
    const family = f[o.font] || f.body;
    const center = o.align === 'center';
    const pad = Math.round(wide ? H * 0.13 : W * 0.1);
    const tx = center ? W / 2 : pad, tw = W - pad * 2;
    g.textBaseline = 'alphabetic';
    g.fillStyle = ink;

    // 아래 정보: (인장) 이름 / 구분 이름, 오른쪽 아래 사이트 이름. 어느 것이든 끌 수 있음
    const nameSize = Math.round(wide ? H * 0.048 : W * 0.036);
    const subSize = Math.round(nameSize * 0.8);
    const showAv = o.show.avatar !== false;
    const avatar = showAv && o.who.avatarUrl ? await loadImg(o.who.avatarUrl) : null;
    const AV = Math.round(nameSize * 2.3);
    const rows = []; // [글, 크기, 굵기, 진하기]
    if (o.show.name !== false && o.who.displayName) rows.push([o.who.displayName, nameSize, 600, 1]);
    if (o.show.au !== false && o.auName) rows.push(rows.length ? [o.auName, subSize, 400, 0.66] : [o.auName, nameSize, 500, 1]);
    const textH = rows.reduce((h, r, i) => h + (i ? r[1] * 1.35 : r[1]), 0);
    const footH = Math.max(showAv ? AV : 0, textH);
    const footY = H - pad - footH; // 아래 정보의 위쪽(없으면 0높이)
    const widths = rows.map(r => { g.font = `${r[2]} ${r[1]}px ${f.ui}`; return g.measureText(r[0]).width; });
    const groupW = (showAv ? AV + (rows.length ? nameSize * 0.6 : 0) : 0) + Math.max(0, ...widths);
    let fx = center ? (W - groupW) / 2 : pad;
    if (showAv) {
      const ay = footY + (footH - AV) / 2;
      g.save();
      g.beginPath();
      g.arc(fx + AV / 2, ay + AV / 2, AV / 2, 0, Math.PI * 2);
      g.closePath();
      g.clip();
      if (avatar) {
        const iw = avatar.naturalWidth || avatar.width, ih = avatar.naturalHeight || avatar.height, k = Math.max(AV / iw, AV / ih);
        g.drawImage(avatar, fx + (AV - iw * k) / 2, ay + (AV - ih * k) / 2, iw * k, ih * k);
      } else {
        g.fillStyle = o.who.color || '#8456c2';
        g.fillRect(fx, ay, AV, AV);
        g.fillStyle = '#fff';
        g.font = `700 ${Math.round(AV * 0.44)}px ${f.ui}`;
        g.textAlign = 'center';
        g.fillText(Array.from(o.who.displayName || '?')[0], fx + AV / 2, ay + AV * 0.64);
      }
      g.restore();
      fx += AV + nameSize * 0.6;
    }
    g.fillStyle = ink;
    g.textAlign = 'left';
    let ly = footY + (footH - textH) / 2, lastY = H - pad;
    rows.forEach((r, i) => {
      ly += (i ? r[1] * 0.35 : 0) + r[1] * 0.86;
      g.globalAlpha = r[3];
      g.font = `${r[2]} ${r[1]}px ${f.ui}`;
      g.fillText(r[0], fx, ly);
      ly += r[1] * 0.14;
      lastY = ly - r[1] * 0.14;
    });
    g.globalAlpha = 1;
    if (o.show.site !== false && o.site) {
      g.globalAlpha = 0.5;
      g.font = `500 ${subSize}px ${f.ui}`;
      if (center) {
        g.textAlign = 'center';
        g.fillText(o.site, W / 2, footH ? H - Math.round(pad * 0.42) : H - pad);
      } else {
        g.textAlign = 'right';
        g.fillText(o.site, W - pad, rows.length ? lastY : H - pad);
      }
      g.globalAlpha = 1;
    }

    // 위: 큰 따옴표 또는 딱지(열람 주의)
    let top = pad;
    g.textAlign = center ? 'center' : 'left';
    if (o.label) {
      const ls = Math.round(subSize * 1.05);
      g.font = `600 ${ls}px ${f.ui}`;
      const lw = g.measureText(o.label).width + ls * 1.4, lh = ls * 1.9;
      const lx = center ? (W - lw) / 2 : pad;
      g.strokeStyle = ink;
      g.lineWidth = Math.max(2, ls * 0.08);
      roundRect(g, lx, top, lw, lh, lh / 2);
      g.stroke();
      g.textAlign = 'left';
      g.fillText(o.label, lx + ls * 0.7, top + lh * 0.68);
      g.textAlign = center ? 'center' : 'left';
      top += lh + ls;
    } else if (o.quote && !/^["“'‘「『(]/.test(o.quote)) { // 글이 따옴표로 시작하면 큰 따옴표는 빼서 겹치지 않게
      const qs = Math.round(Math.min(W, H * 1.4) * (wide ? 0.12 : 0.15));
      g.globalAlpha = 0.3;
      g.font = `700 ${qs}px ${f.display}`;
      g.fillText('“', tx - (center ? 0 : qs * 0.04), top + qs * 0.72);
      g.globalAlpha = 1;
      top += Math.round(qs * 0.62);
    }

    // 본문: 고른 크기에서 시작해 칸에 다 들어갈 때까지 줄임(가장 작은 크기에서도 넘치면 …로 자름)
    const bottom = footH ? footY - Math.round(pad * (wide ? 0.35 : 0.55)) : H - pad - (o.show.site !== false && o.site ? subSize * 2 : 0);
    const area = Math.max(10, bottom - top);
    const text = o.quote || '';
    let size = Math.round(W * SIZE_K[(o.size || 3) - 1] * (wide ? 0.95 : 1));
    const minSize = Math.round(W * (wide ? 0.03 : 0.034));
    let res = null, lh = 0;
    for (;;) {
      g.font = `400 ${size}px ${family}`;
      lh = Math.round(size * 1.62);
      const max = Math.max(1, Math.floor(area / lh));
      res = lines(g, text, tw, max);
      if (!res.cut || size <= minSize) break;
      size = Math.max(minSize, Math.round(size * 0.92));
    }
    const blockH = res.lines.length * lh;
    let y = top + Math.max(0, (area - blockH) / 2) + size;
    if (wide || o.label) y = top + size; // 가로 카드·딱지 글은 위에서부터
    g.fillStyle = ink;
    res.lines.forEach(l => { g.fillText(l, tx, y); y += lh; });
    return { cv, cut: res.cut };
  }

  // ── 문장 나누기·고르기 ──
  /** 본문을 문장으로: [{ t, p(문단 번호) }] */
  function sentences(text) {
    const out = [];
    String(text || '').replace(/\r/g, '').split(/\n+/).forEach((para, pi) => {
      const re = /[^.!?…。]+(?:[.!?…。]+["”’」』)\]]*)?|[.!?…。]+["”’」』)\]]*/g;
      let m;
      while ((m = re.exec(para))) {
        const t = m[0].replace(/\s+/g, ' ').trim();
        if (t) out.push({ t, p: pi });
      }
    });
    return out;
  }
  /** 고른 문장 잇기: 같은 문단은 띄어 쓰고, 문단이 바뀌면 줄을 바꾸고, 건너뛴 곳은 (…) */
  function compose(list, sel) {
    let s = '', prev = -1;
    sel.slice().sort((a, b) => a - b).forEach(i => {
      const it = list[i];
      if (!it) return;
      if (prev < 0) s = it.t;
      else if (i === prev + 1) s += (list[prev].p === it.p ? ' ' : '\n') + it.t;
      else s += ' (…) ' + it.t;
      prev = i;
    });
    return s;
  }
  // ── 드래그로 고르기(리디북스식): 본문 글자의 [처음, 끝] 위치 ──
  /** 고른 부분을 이미지에 넣을 글로: 줄 안의 띄어쓰기는 하나로, 문단은 줄바꿈 하나로 */
  function cleanQuote(v) {
    return String(v || '').replace(/\r/g, '').split(/\n+/).map(x => x.replace(/[ \t\u00a0]+/g, ' ').trim()).filter(Boolean).join('\n');
  }
  /** 처음 고를 부분: 앞 문장들 n자 안쪽(적어도 한 문장). 첫 문장이 한도를 넘으면 띄어쓰기에서 자름 */
  function firstRange(src, n) {
    const re = /[^.!?…。\n]+(?:[.!?…。]+["”’」』)\]]*)?/g;
    let m, end = 0;
    while ((m = re.exec(src))) {
      const e = m.index + m[0].length;
      if (end && Array.from(src.slice(0, e)).length > n) break;
      end = e;
      if (Array.from(src.slice(0, end)).length > n) break;
    }
    if (!end) end = src.length;
    if (Array.from(src.slice(0, end)).length > QUOTE_MAX) end = clampEnd(src, 0, 160);
    return [0, end];
  }
  /** start부터 n자(코드 포인트) 안쪽, 되도록 띄어쓰기에서 끝나는 위치 */
  function clampEnd(src, start, n) {
    const cps = Array.from(src.slice(start));
    if (cps.length <= n) return src.length;
    let end = start + cps.slice(0, n).join('').length;
    const sp = src.lastIndexOf(' ', end);
    if (sp > start + 10) end = sp;
    return end;
  }
  /** 본문(src)에서 글자 찾기: 띄어쓰기·줄바꿈 차이는 무시. 찾으면 [처음, 끝] */
  function findIn(src, text) {
    const want = cleanQuote(text).replace(/\s+/g, ' ');
    if (!want) return null;
    let flat = '';
    const map = [];
    for (let i = 0; i < src.length; i++) {
      const ch = /\s/.test(src[i]) ? ' ' : src[i];
      if (ch === ' ' && flat.endsWith(' ')) continue;
      flat += ch;
      map.push(i);
    }
    const at = flat.indexOf(want);
    if (at < 0) return null;
    return [map[at], map[at + want.length - 1] + 1];
  }
  /** 처음부터 n자 안쪽까지의 문장(적어도 한 문장) */
  function firstSel(list, n) {
    const sel = [];
    let len = 0;
    for (let i = 0; i < list.length; i++) {
      if (sel.length && len + list[i].t.length > n) break;
      sel.push(i);
      len += list[i].t.length + 1;
    }
    return sel;
  }
  /** 저장해 둔 발췌가 지금 글에도 그대로 있는지(글을 고쳐 없어진 문장이 있으면 처음 문장들로) */
  function quoteStillThere(quote, text) {
    const flat = String(text || '').replace(/\s+/g, ' ');
    return !!quote && quote.split(/\s*\(…\)\s*|\n/).every(part => !part.trim() || flat.includes(part.replace(/\s+/g, ' ').trim()));
  }
  const whoOf = post => {
    const p = api.persona(post.userId, post.au);
    return { displayName: p.displayName, color: p.color, avatarUrl: p.avatarUrl ? absUrl(p.avatarUrl) : '' };
  };

  // ── SNS 미리보기 카드(발췌형) ──
  /** 카드 그림판. st: 이 링크의 상태({ cfg, design }) */
  async function drawCard(post, st) {
    const t = api.postText(post);
    const cfg = st.cfg, d = st.design;
    const base = {
      w: RATIOS.wide.w, h: RATIOS.wide.h, who: whoOf(post), auName: post.au ? api.auName(post.au) : '', site: api.siteTitle ? api.siteTitle() : '',
      font: 'body', size: 3, align: 'left', show: { avatar: true, name: true, au: true, site: true },
    };
    if (d && !t.cw) {
      // 글쓴이가 발췌 공유 화면에서 꾸민 모양
      const list = sentences(t.text);
      const quote = quoteStillThere(d.quote, t.text) ? d.quote : compose(list, firstSel(list, 140));
      let bg = { color: d.bg.kind === 'char' ? (base.who.color || cfg.bg) : d.bg.color };
      if (d.bg.kind === 'media' && post.media && post.media[d.bg.i]) {
        const img = await loadImg(absUrl(api.mediaUrl(post.media[d.bg.i])));
        if (img) bg = { img };
      }
      return (await drawExcerpt(Object.assign(base, { quote, bg, font: d.font, size: d.size, align: d.align, show: d.show }))).cv;
    }
    if (t.cw) return (await drawExcerpt(Object.assign(base, { quote: t.cw, label: '열람 주의', bg: { color: cfg.bg }, ink: cfg.ink }))).cv;
    if (!t.text.trim()) {
      const img = post.media && post.media[0] ? await loadImg(absUrl(api.mediaUrl(post.media[0]))) : null;
      return (await drawExcerpt(Object.assign(base, { quote: `사진 ${(post.media || []).length}장`, bg: img ? { img } : { color: cfg.bg }, ink: img ? '' : cfg.ink }))).cv;
    }
    const list = sentences(t.text);
    return (await drawExcerpt(Object.assign(base, { quote: compose(list, firstSel(list, 140)), bg: { color: cfg.bg }, ink: cfg.ink }))).cv;
  }
  /** 올릴 파일: PNG(글자가 또렷함), 너무 크면 JPEG로 */
  async function cardData(cv) {
    const png = cv.toDataURL('image/png');
    if (png.length < 600 * 1024) return png;
    return cv.toDataURL('image/jpeg', 0.9);
  }

  // ── 발췌 공유 화면 ──
  /** pick: 글에서 드래그해 고른 글자(있으면 그 부분으로 시작) */
  function openEditor(post, mine, pick) {
    const t = api.postText(post);
    const src = String(t.text || '').replace(/\r/g, '');
    if (!src.trim()) { api.toast('글자가 없는 글은 발췌 이미지를 만들 수 없습니다.'); return; }
    const who = whoOf(post);
    const saved = (() => { try { return JSON.parse(api.local.get('xs') || '{}'); } catch (e) { return {}; } })();
    const picked = pick ? findIn(src, pick) : null;
    const ed = {
      range: picked || firstRange(src, 120), // 고른 부분(본문 글자 위치)
      free: !picked && pick ? cleanQuote(pick).slice(0, 2000) : '', // 본문에서 찾지 못한 고른 글자(그대로 씀)
      over: false, // 한도를 넘어 앞부분만 넣었는지

      bg: saved.bg && ['char', 'swatch', 'custom'].includes(saved.bg.kind) ? saved.bg : { kind: 'char' },
      hsl: saved.hsl || { h: 330, s: 42, l: 38 },
      font: FONTS[saved.font] ? saved.font : 'body',
      size: saved.size >= 1 && saved.size <= 5 ? saved.size : 3,
      align: saved.align === 'center' ? 'center' : 'left',
      ratio: RATIOS[saved.ratio] ? saved.ratio : 'square',
      show: Object.assign({ avatar: true, name: true, au: true, site: true }, saved.show || {}),
      tab: 'text', upload: null, mediaImg: null, cut: false,
    };
    const canSns = mine && post.pub;
    const remember = () => api.local.set('xs', JSON.stringify({ bg: ed.bg.kind === 'media' || ed.bg.kind === 'upload' ? { kind: 'char' } : ed.bg, hsl: ed.hsl, font: ed.font, size: ed.size, align: ed.align, ratio: ed.ratio, show: ed.show }));
    const bgColor = () => ed.bg.kind === 'char' ? (who.color || '#8456c2') : ed.bg.kind === 'custom' ? hslHex(ed.hsl.h, ed.hsl.s, ed.hsl.l) : ed.bg.color || SWATCHES[0][1];
    /** 고른 범위를 한도 안으로 */
    const setRange = (a, b) => {
      while (a < b && /\s/.test(src[a])) a++;
      while (b > a && /\s/.test(src[b - 1])) b--;
      if (b <= a) return false;
      const lim = clampEnd(src, a, QUOTE_MAX);
      ed.over = lim < b;
      ed.range = [a, Math.min(b, lim)];
      ed.free = '';
      return true;
    };
    if (ed.free && Array.from(ed.free).length > QUOTE_MAX) { ed.free = Array.from(ed.free).slice(0, QUOTE_MAX).join(''); ed.over = true; }
    if (picked) setRange(picked[0], picked[1]);
    const quote = () => ed.free || cleanQuote(src.slice(ed.range[0], ed.range[1]));
    const opts = ratio => {
      const r = RATIOS[ratio];
      const img = ed.bg.kind === 'upload' ? ed.upload : ed.bg.kind === 'media' ? ed.mediaImg : null;
      return {
        w: r.w, h: r.h, quote: quote(), who, auName: post.au ? api.auName(post.au) : '', site: api.siteTitle ? api.siteTitle() : '',
        bg: img ? { img } : { color: bgColor() }, font: ed.font, size: ed.size, align: ed.align, show: ed.show,
      };
    };
    let card, stage, renderSeq = 0, onSel = null;

    const tabsHTML = () => [['text', '문장'], ['bg', '배경'], ['type', '글자'], ['frame', '꾸밈']].map(([k, l]) =>
      `<button type="button" role="tab" class="oxs-tab" data-tab="${k}" aria-selected="${ed.tab === k}">${l}</button>`).join('');
    function panelHTML() {
      if (ed.tab === 'text') {
        const q = quote();
        const [a, b] = ed.range;
        return `<div class="oxs-meta"><span class="oxs-count">${Array.from(q).length}자</span><button type="button" class="link-btn" data-x="copy">텍스트 복사</button></div>
          ${t.cw ? '<p class="oxs-warn">열람 주의 글입니다. 고른 부분이 경고 없이 이미지에 들어갑니다.</p>' : ''}
          <p class="oxs-tip">넣을 부분을 드래그해 고르세요. 휴대폰은 글자를 길게 누른 뒤 양쪽 손잡이로 넓힙니다. ${QUOTE_MAX}자까지 들어갑니다.</p>
          <p class="oxs-over"${ed.over ? '' : ' hidden'}>${QUOTE_MAX}자를 넘어 앞부분만 넣었습니다.</p>
          ${ed.free ? `<p class="oxs-free">글에서 고른 부분: “${esc(ed.free)}”</p>` : ''}
          <div class="oxs-src" tabindex="0" aria-label="본문. 이미지에 넣을 부분을 드래그해 고르세요">${ed.free ? esc(src) : `${esc(src.slice(0, a))}<mark class="oxs-mark">${esc(src.slice(a, b))}</mark>${esc(src.slice(b))}`}</div>`;
      }
      if (ed.tab === 'bg') {
        const dot = (kind, color, label, extra) => `<button type="button" class="oxs-dot${extra || ''}" data-bg="${kind}"${color ? ` data-color="${color}" style="--dot:${color}"` : ''} aria-pressed="${ed.bg.kind === kind && (!color || kind !== 'swatch' || ed.bg.color === color)}" aria-label="${esc(label)}" title="${esc(label)}"></button>`;
        const media = (post.media || []).slice(0, 4);
        return `<p class="oxs-sub">색</p>
          <div class="oxs-dots">${dot('char', who.color || '#8456c2', '캐릭터 색', ' is-char')}${SWATCHES.map(([n, c]) => dot('swatch', c, n)).join('')}${dot('custom', '', '직접 고르기', ' is-custom')}</div>
          ${ed.bg.kind === 'custom' ? `<div class="oxs-picker">
            <label><span>색상</span><input type="range" class="oxs-hue" min="0" max="359" value="${ed.hsl.h}" data-hsl="h"></label>
            <label><span>채도</span><input type="range" min="0" max="100" value="${ed.hsl.s}" data-hsl="s" style="--a:${hslHex(ed.hsl.h, 0, ed.hsl.l)};--b:${hslHex(ed.hsl.h, 100, ed.hsl.l)}"></label>
            <label><span>밝기</span><input type="range" min="6" max="94" value="${ed.hsl.l}" data-hsl="l" style="--a:${hslHex(ed.hsl.h, ed.hsl.s, 6)};--m:${hslHex(ed.hsl.h, ed.hsl.s, 50)};--b:${hslHex(ed.hsl.h, ed.hsl.s, 94)}"></label>
            <output class="oxs-hex">${bgColor()}</output>
          </div>` : ''}
          <p class="oxs-sub">사진</p>
          <div class="oxs-photos">${media.map((m, i) => `<button type="button" class="oxs-photo" data-bg="media" data-i="${i}" aria-pressed="${ed.bg.kind === 'media' && ed.bg.i === i}" aria-label="글의 사진 ${i + 1}"><img src="${esc(api.mediaUrl(m))}" alt="" referrerpolicy="no-referrer"></button>`).join('')}
            <label class="oxs-photo oxs-upload${ed.bg.kind === 'upload' ? ' is-on' : ''}"><input type="file" accept="image/*" hidden data-x="upload">${ed.upload ? `<img src="${esc(ed.upload.src)}" alt="">` : '<span>사진 올리기</span>'}</label>
          </div>
          <p class="hint-line">사진 위에는 글자가 잘 보이도록 어둡게 깔립니다. 올린 사진은 이 기기에서 이미지를 만들 때만 쓰고 사이트에 올리지 않습니다.</p>`;
      }
      if (ed.tab === 'type') {
        return `<p class="oxs-sub">글꼴</p>
          <div class="oxs-fonts">${Object.keys(FONTS).map(k => `<button type="button" class="oxs-font" data-font="${k}" aria-pressed="${ed.font === k}" style="font-family:var(--font-${k})"><b>가나다 Aa</b><small>${FONTS[k]}</small></button>`).join('')}</div>
          <p class="oxs-sub">크기</p>
          <label class="oxs-size"><span aria-hidden="true">가</span><input type="range" min="1" max="5" step="1" value="${ed.size}" data-x="size" aria-label="글자 크기"><span aria-hidden="true" class="big">가</span></label>
          ${ed.cut ? '<p class="oxs-warn">글이 길어 끝이 잘렸습니다. 문장을 줄이거나 글자를 작게, 비율을 세로로 바꿔 보세요.</p>' : ''}
          <p class="oxs-sub">정렬</p>
          <div class="oxs-seg">${[['left', '왼쪽'], ['center', '가운데']].map(([k, l]) => `<button type="button" data-align="${k}" aria-pressed="${ed.align === k}">${l}</button>`).join('')}</div>`;
      }
      return `<p class="oxs-sub">비율</p>
        <div class="oxs-ratios">${Object.keys(RATIOS).map(k => { const r = RATIOS[k]; return `<button type="button" class="oxs-ratio" data-ratio="${k}" aria-pressed="${ed.ratio === k}"><i style="aspect-ratio:${r.w}/${r.h}"></i><b>${r.label}</b><small>${r.note}</small></button>`; }).join('')}</div>
        <p class="oxs-sub">아래에 넣을 것</p>
        <div class="oxs-checks">${[['avatar', '인장'], ['name', '이름'], ['au', '구분 이름'], ['site', '사이트 이름']].map(([k, l]) =>
          `<label class="check"><input type="checkbox" data-show="${k}"${ed.show[k] ? ' checked' : ''}${k === 'au' && !post.au ? ' disabled' : ''}><span>${l}</span></label>`).join('')}</div>`;
    }
    function actsHTML() {
      const share = typeof navigator.canShare === 'function' && navigator.canShare({ files: [new File([''], 'a.png', { type: 'image/png' })] });
      return `${mine ? `<button type="button" class="btn" data-x="sns"${canSns ? '' : ' disabled'} title="${canSns ? '공개 링크를 SNS에 올렸을 때 보이는 미리보기를 이 모양으로' : '공개 링크를 켜면 SNS 미리보기 카드로도 쓸 수 있습니다'}">SNS 미리보기로</button>` : ''}
        <span class="oxs-gap"></span>
        ${share ? '<button type="button" class="btn" data-x="share">공유</button>' : ''}
        <button type="button" class="btn btn-primary" data-x="save">이미지 저장</button>`;
    }
    function paintPanel() {
      card.querySelector('.oxs-tabs').innerHTML = tabsHTML();
      card.querySelector('.oxs-panel').innerHTML = panelHTML();
    }
    async function render() {
      const seq = ++renderSeq;
      const r = await drawExcerpt(opts(ed.ratio));
      if (seq !== renderSeq || !stage.isConnected) return;
      r.cv.setAttribute('role', 'img');
      r.cv.setAttribute('aria-label', `발췌 이미지 미리 보기: ${quote()}`);
      stage.replaceChildren(r.cv);
      stage.style.setProperty('--ar', `${RATIOS[ed.ratio].w}/${RATIOS[ed.ratio].h}`);
      if (r.cut !== ed.cut) { ed.cut = r.cut; if (ed.tab === 'type') paintPanel(); }
    }
    const update = (panel) => { remember(); if (panel) paintPanel(); render(); };
    const fileName = () => `발췌 ${who.displayName} ${post.id}.png`.replace(/[\\/:*?"<>|]+/g, '');
    async function blob() {
      const r = await drawExcerpt(opts(ed.ratio));
      return new Promise(res => r.cv.toBlob(res, 'image/png'));
    }

    api.openModal(`${api.modalHead('발췌 공유')}<div class="oxs">
        <div class="oxs-stage"></div>
        <div class="oxs-side">
          <div class="oxs-tabs" role="tablist" aria-label="꾸미기">${tabsHTML()}</div>
          <div class="oxs-panel">${panelHTML()}</div>
        </div>
        <div class="oxs-acts">${actsHTML()}</div>
      </div>`, box => {
      card = box;
      stage = card.querySelector('.oxs-stage');
      render();
      // 드래그로 고르기: 고르는 동안은 글자 수와 미리 보기만 바꾸고(본문을 다시 그리면 고른 것이 풀림),
      // 고른 것이 풀리면(다른 곳을 누름) 고른 부분을 형광펜으로 다시 그립니다
      const offsetIn = (root, node, off) => { const r = document.createRange(); r.selectNodeContents(root); r.setEnd(node, off); return r.toString().length; };
      let selecting = false, selTimer = 0;
      const paintCount = () => {
        const c = card.querySelector('.oxs-count');
        if (c) c.textContent = `${Array.from(quote()).length}자`;
        const o = card.querySelector('.oxs-over');
        if (o) o.hidden = !ed.over;
      };
      onSel = () => {
        const srcEl = card.querySelector('.oxs-src');
        if (!srcEl || ed.tab !== 'text') return;
        const sel = document.getSelection();
        const inside = sel && sel.rangeCount && !sel.isCollapsed && srcEl.contains(sel.anchorNode) && srcEl.contains(sel.focusNode);
        if (inside) {
          const rg = sel.getRangeAt(0);
          if (!setRange(offsetIn(srcEl, rg.startContainer, rg.startOffset), offsetIn(srcEl, rg.endContainer, rg.endOffset))) return;
          selecting = true;
          srcEl.classList.add('is-selecting');
          paintCount();
          clearTimeout(selTimer);
          selTimer = setTimeout(render, 150);
        } else if (selecting) {
          selecting = false;
          paintPanel();
          render();
        }
      };
      document.addEventListener('selectionchange', onSel);
      card.addEventListener('click', async e => {
        const b = e.target.closest('button');
        if (!b || !card.contains(b) || b.disabled) return;
        if (b.dataset.tab) { ed.tab = b.dataset.tab; paintPanel(); return; }
        if (b.dataset.bg) {
          const kind = b.dataset.bg;
          if (kind === 'media') {
            const i = Number(b.dataset.i) || 0;
            b.classList.add('is-loading');
            const img = await loadImg(absUrl(api.mediaUrl(post.media[i])));
            b.classList.remove('is-loading');
            if (!img) { api.toast('이 사진은 이미지에 넣을 수 없습니다.'); return; }
            ed.mediaImg = img;
            ed.bg = { kind: 'media', i };
          } else if (kind === 'swatch') ed.bg = { kind, color: b.dataset.color };
          else ed.bg = { kind };
          update(true);
          return;
        }
        if (b.dataset.font) { ed.font = b.dataset.font; update(true); return; }
        if (b.dataset.align) { ed.align = b.dataset.align; update(true); return; }
        if (b.dataset.ratio) { ed.ratio = b.dataset.ratio; update(true); return; }
        const x = b.dataset.x;
        if (x === 'copy') {
          try { await navigator.clipboard.writeText(`“${quote()}”\n— ${who.displayName}`); api.toast('발췌한 문장을 복사했습니다.'); } catch (ex) { api.toast('복사하지 못했습니다.'); }
        } else if (x === 'save') {
          b.disabled = true;
          try { api.download(fileName(), await blob(), 'image/png'); api.toast('이미지를 저장했습니다.'); } finally { b.disabled = false; }
        } else if (x === 'share') {
          b.disabled = true;
          try {
            const file = new File([await blob()], fileName(), { type: 'image/png' });
            await navigator.share({ files: [file] });
          } catch (ex) { if (ex && ex.name !== 'AbortError') api.toast('공유하지 못했습니다. [이미지 저장]으로 내려받아 주세요.'); } finally { b.disabled = false; }
        } else if (x === 'sns') {
          b.disabled = true;
          try {
            const r = await drawExcerpt(opts('wide'));
            const design = {
              quote: quote(), font: ed.font, size: ed.size, align: ed.align, show: ed.show,
              bg: ed.bg.kind === 'media' ? { kind: 'media', i: ed.bg.i } : ed.bg.kind === 'upload' || ed.bg.kind === 'char' ? { kind: 'char' } : { kind: 'color', color: bgColor() },
            };
            const ns = await api.call('saveCard', post.id, await cardData(r.cv), design);
            api.toast('SNS 미리보기 카드를 이 모양으로 바꿨습니다.');
            // 공유 창으로 돌아가 바뀐 카드를 보여 줌
            if (ns && api.postAction) api.postAction('share', post.id); else api.closeModal();
          } catch (ex) { api.toast(api.errMsg(ex)); b.disabled = false; }
        }
      });
      card.addEventListener('input', e => {
        const el = e.target;
        if (el.dataset.hsl) {
          ed.hsl[el.dataset.hsl] = Number(el.value);
          const pk = card.querySelector('.oxs-picker');
          if (pk) {
            const s = pk.querySelector('[data-hsl="s"]'), l = pk.querySelector('[data-hsl="l"]');
            s.style.setProperty('--a', hslHex(ed.hsl.h, 0, ed.hsl.l)); s.style.setProperty('--b', hslHex(ed.hsl.h, 100, ed.hsl.l));
            l.style.setProperty('--a', hslHex(ed.hsl.h, ed.hsl.s, 6)); l.style.setProperty('--m', hslHex(ed.hsl.h, ed.hsl.s, 50)); l.style.setProperty('--b', hslHex(ed.hsl.h, ed.hsl.s, 94));
            pk.querySelector('.oxs-hex').textContent = bgColor();
            const dot = card.querySelector('.oxs-dot.is-custom');
            if (dot) dot.style.setProperty('--dot', bgColor());
          }
          update(false);
        } else if (el.dataset.x === 'size') { ed.size = Number(el.value); update(false); }
      });
      card.addEventListener('change', e => {
        const el = e.target;
        if (el.dataset.show) { ed.show[el.dataset.show] = el.checked; update(false); return; }
        if (el.dataset.x === 'upload' && el.files && el.files[0]) {
          const file = el.files[0];
          if (!/^image\//.test(file.type)) { api.toast('이미지 파일을 골라 주세요.'); return; }
          const img = new Image();
          img.onload = () => { ed.upload = img; ed.bg = { kind: 'upload' }; update(true); };
          img.onerror = () => api.toast('이미지를 읽지 못했습니다.');
          img.src = URL.createObjectURL(file);
        }
      });
    }, () => { if (onSel) document.removeEventListener('selectionchange', onSel); });
  }

  // ── 글에서 드래그하면 [이미지로 공유](리디북스식) ──
  // 한 글의 본문 안에서 글자를 고르면 고른 곳 아래에 단추가 뜨고, 누르면 고른 부분으로 발췌 공유 화면이 열립니다
  let fab = null, fabTimer = 0;
  function hideFab() { if (fab) fab.hidden = true; }
  function selInPost() {
    const sel = document.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const text = String(sel);
    if (!cleanQuote(text)) return null;
    const elOf = n => (n && n.nodeType === 1 ? n : n && n.parentElement);
    const a = elOf(sel.anchorNode), f = elOf(sel.focusNode);
    const box = a && a.closest('.post-text');
    if (!box || !f || f.closest('.post-text') !== box || box.closest('#modal, .compact')) return null;
    const art = box.closest('.post[data-id]');
    const post = art ? api.post(Number(art.dataset.id)) : null;
    if (!post || !(Number(post.id) > 0) || post.pending) return null;
    return { post, text, rect: sel.getRangeAt(0).getBoundingClientRect() };
  }
  function placeFab(s) {
    if (!fab) {
      fab = document.createElement('button');
      fab.type = 'button';
      fab.className = 'oxs-fab';
      fab.textContent = '고른 부분 이미지로 공유';
      fab.addEventListener('pointerdown', e => e.preventDefault()); // 누르는 순간 고른 것이 풀리지 않게
      fab.addEventListener('mousedown', e => e.preventDefault());
      fab.addEventListener('click', () => {
        const cur = selInPost();
        hideFab();
        if (!cur) return;
        const mine = typeof api.isMine === 'function' ? api.isMine(cur.post) : !!(api.me() && cur.post.userId === api.me().id);
        try { document.getSelection().removeAllRanges(); } catch (e) { /* 그대로 */ }
        openEditor(cur.post, mine, cur.text);
      });
      document.body.appendChild(fab);
    }
    fab.hidden = false;
    const w = fab.offsetWidth || 180, h = fab.offsetHeight || 36;
    const r = s.rect;
    let top = r.bottom + 10;
    if (top + h > innerHeight - 70) top = Math.max(8, r.top - h - 10); // 아래가 모자라면 위로(휴대폰 아래 메뉴 피함)
    const left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2));
    fab.style.top = Math.round(top) + 'px';
    fab.style.left = Math.round(left) + 'px';
  }
  document.addEventListener('selectionchange', () => {
    clearTimeout(fabTimer);
    fabTimer = setTimeout(() => { const s = selInPost(); if (s) placeFab(s); else hideFab(); }, 180);
  });
  window.addEventListener('scroll', () => { if (fab && !fab.hidden) { const s = selInPost(); if (s) placeFab(s); else hideFab(); } }, { passive: true, capture: true });

  // ── 공유 창 ──
  function thumbHTML(post, st, mode) {
    const t = api.postText(post);
    if (!needsCard(post, mode)) {
      return `<img class="ogp-thumb" alt="" src="${esc(api.mediaUrl(post.media[0]))}">`;
    }
    if (st.card && st.fresh) return `<img class="ogp-thumb" alt="" src="${esc(st.card)}">`;
    return `<div class="ogp-thumb ogp-empty">${t.cw ? '열람 주의' : '카드'}</div>`;
  }
  function hint(post, st, mode, mine, err) {
    if (err) return `카드를 만들지 못했습니다. ${esc(err)}`;
    const t = api.postText(post);
    if (!needsCard(post, mode)) return '글의 첫 사진이 미리보기로 표시됩니다.';
    const why = mode === 'image' ? (t.cw ? '열람 주의 글이라 사진 대신 ' : '사진이 없는 글이라 ') : '';
    if (busy.has(post.id)) return '미리보기 카드를 만드는 중입니다…';
    if (st.card && st.fresh) {
      if (st.design && !t.cw) return why + '발췌 공유에서 꾸민 카드가 표시됩니다.';
      return why + (t.cw ? '경고 문구와 글쓴이를 담은 카드가 표시됩니다.' : '본문 앞부분과 글쓴이를 담은 카드가 표시됩니다.');
    }
    return mine ? '카드를 아직 만들지 않았습니다.' : '글쓴이가 이 공유 창을 열면 카드가 만들어집니다. 그 전에는 글쓴이 프로필 사진이 작게 표시됩니다.';
  }
  function paint(box, post, st, mine, err) {
    const mode = st.mode || st.cfg.mode;
    box.innerHTML = `<div class="ogp">
      <p class="ogp-head">SNS 미리보기</p>
      <div class="ogp-row">
        ${thumbHTML(post, st, mode)}
        <div class="ogp-side">
          ${mine ? `<label class="ogp-mode"><span>방식</span><select data-ogp-mode aria-label="미리보기 방식">
              <option value=""${st.mode ? '' : ' selected'}>기본값(${MODE_NAME[st.cfg.mode]})</option>
              <option value="image"${st.mode === 'image' ? ' selected' : ''}>이미지형</option>
              <option value="excerpt"${st.mode === 'excerpt' ? ' selected' : ''}>발췌형</option>
            </select></label>` : `<p class="ogp-mode">방식: ${MODE_NAME[mode]}</p>`}
          <p class="hint-line" data-ogp-hint>${hint(post, st, mode, mine, err)}</p>
          ${mine && needsCard(post, mode) && !busy.has(post.id) && (err || st.card) ? `<div class="ogp-links"><button type="button" class="link-btn" data-ogp-redo>카드 다시 만들기</button>${st.design ? '<button type="button" class="link-btn" data-ogp-reset>기본 카드로</button>' : ''}</div>` : ''}
        </div>
      </div>
    </div>`;
    const sel = box.querySelector('[data-ogp-mode]');
    if (sel) sel.addEventListener('change', async () => {
      sel.disabled = true;
      try { await show(box, post, mine, await api.call('setMode', post.id, sel.value)); } catch (e) { api.toast(api.errMsg(e)); sel.disabled = false; }
    });
    const redo = box.querySelector('[data-ogp-redo]');
    if (redo) redo.addEventListener('click', () => make(box, post, mine, st));
    const reset = box.querySelector('[data-ogp-reset]');
    if (reset) reset.addEventListener('click', () => make(box, post, mine, Object.assign({}, st, { design: null }), true));
  }
  /** 카드 그려 올리기. reset: 꾸민 모양을 지우고 기본 카드로 */
  async function make(box, post, mine, st, reset) {
    if (busy.has(post.id)) return;
    busy.add(post.id);
    paint(box, post, st, mine);
    let err = '';
    try {
      const cv = await drawCard(post, st);
      st = await api.call('saveCard', post.id, await cardData(cv), reset ? 'reset' : null);
    } catch (e) { err = api.errMsg(e); }
    busy.delete(post.id);
    if (box.isConnected) paint(box, post, st, mine, err);
  }
  /** 상태를 받아 그리고, 글쓴이면 필요한 카드를 만듭니다 */
  async function show(box, post, mine, st) {
    const mode = st.mode || st.cfg.mode;
    paint(box, post, st, mine);
    if (mine && needsCard(post, mode) && !(st.card && st.fresh)) await make(box, post, mine, st);
  }

  return {
    share: {
      /** ctx: { post, mine, change: 'on' | 'off' | '' } */
      async render(box, ctx) {
        const post = ctx.post;
        if (!post.pub) {
          box.innerHTML = '';
          if (ctx.change === 'off' && ctx.mine) api.call('dropCard', post.id).catch(() => { /* 다음에 켤 때 새로 만듦 */ });
          return;
        }
        box.innerHTML = '<p class="hint-line">SNS 미리보기를 불러오는 중…</p>';
        try { await show(box, post, ctx.mine, await api.call('get', post.id)); } catch (e) { box.innerHTML = `<p class="hint-line">${esc(api.errMsg(e))}</p>`; }
      },
      /** 공개 링크 아래 칸: 발췌 이미지(누구나, 공개 링크와 상관없이) */
      section(box, ctx) {
        const post = ctx.post;
        if (!api.postText(post).text.trim()) { box.hidden = true; return; }
        box.hidden = false;
        box.innerHTML = `<h4>이미지로 공유 <small>고른 부분을 카드 이미지로</small></h4>
          <div class="ogp-xs">
            <p class="hint-line">배경·글꼴·크기·비율을 정해 저장하거나 다른 앱으로 보냅니다. 글에서 바로 드래그해 고르면 [고른 부분 이미지로 공유] 단추가 뜹니다.${ctx.mine ? ' 공개 링크를 켜면 SNS 미리보기 카드로도 쓸 수 있습니다.' : ''}</p>
            <button type="button" class="btn" data-ogp-xs>발췌 이미지 만들기</button>
          </div>`;
        box.querySelector('[data-ogp-xs]').addEventListener('click', () => openEditor(post, ctx.mine));
      },
    },
    settings: {
      async render(box) {
        box.innerHTML = '<p class="hint-line">불러오는 중…</p>';
        let cfg;
        try { cfg = await api.call('getCfg'); } catch (e) { box.innerHTML = `<p class="hint-line">${esc(api.errMsg(e))}</p>`; return; }
        box.innerHTML = `<form class="ogp-set" novalidate>
          <p class="ogp-head">기본 방식</p>
          <div class="ogp-modes">
            <label class="check"><input type="radio" name="mode" value="image"${cfg.mode === 'image' ? ' checked' : ''}><span>이미지형 <small>글의 첫 사진(사진이 없으면 발췌형)</small></span></label>
            <label class="check"><input type="radio" name="mode" value="excerpt"${cfg.mode === 'excerpt' ? ' checked' : ''}><span>발췌형 <small>본문 앞부분과 글쓴이를 담은 카드</small></span></label>
          </div>
          <p class="ogp-head">카드 색</p>
          <div class="ogp-colors">
            <label><input type="color" name="bg" value="${esc(cfg.bg)}"><span>배경</span></label>
            <label><input type="color" name="ink" value="${esc(cfg.ink)}"><span>글자</span></label>
            <div class="ogp-swatch" style="background:${esc(cfg.bg)};color:${esc(cfg.ink)}">가나다 Aa</div>
          </div>
          <p class="hint-line">글쓴이가 공유 창에서 링크마다 바꿀 수 있습니다. 카드 색은 새로 만드는 카드부터 적용됩니다.</p>
          <button class="btn" type="submit">저장</button>
        </form>`;
        const form = box.querySelector('form');
        const sw = box.querySelector('.ogp-swatch');
        form.addEventListener('input', () => { sw.style.background = form.elements.bg.value; sw.style.color = form.elements.ink.value; });
        form.addEventListener('submit', async e => {
          e.preventDefault();
          const b = form.querySelector('[type=submit]');
          b.disabled = true;
          try {
            await api.call('saveCfg', { mode: form.elements.mode.value, bg: form.elements.bg.value, ink: form.elements.ink.value });
            api.toast('공개 링크 미리보기 설정을 저장했습니다.');
          } catch (x) { api.toast(api.errMsg(x)); } finally { b.disabled = false; }
        });
      },
    },
  };
});
