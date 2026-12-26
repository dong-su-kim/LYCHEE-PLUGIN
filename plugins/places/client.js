// 장소 보기 플러그인(화면)
// [더보기]·왼쪽 메뉴의 '장소 보기', 또는 구분 화면의 구분 칸에서 엽니다. 타래 첫 글의 장소와 연표 플러그인의 사건 장소를 지도에 핀으로 모읍니다.
// - 장소 글자가 실제로 어디인지는 멤버가 정합니다: [찾기](OpenStreetMap에서 찾아 후보 중 고름), [지도에서 찍기], [실제 장소 아님]
// - 같은 장소 글자를 쓴 타래·사건은 한 핀에 모입니다. 핀을 누르면 그 장소의 목록, 누르면 타래나 연표의 사건으로
// - 지도는 Natural Earth(공개 자료)의 땅·국경·나라 이름·주요 도시를 서버에서 한 번 받아(이 기기에 저장) SVG로 그립니다.
//   바깥 지도 그림(타일)을 받지 않아 가볍고, 색은 사이트 꾸미기(--bg·--surface·--ink·--accent …)를 따릅니다
lychee.plugin('places', api => {
  const esc = api.esc;
  const HOME = { lat: 36.4, lon: 127.9, z: 5.6 }; // 핀이 없을 때: 한반도
  const GEO_V = 1; // 지도 자료 판(서버 GEO.v와 같게. tools/places-geo.mjs가 맞춤)
  const MAXZ = 8;
  const st = { au: 'all', threads: [], events: [], spots: {}, sel: '', pick: null, map: null, box: null, open: { none: false } };

  // ── 작은 지도(웹 메르카토르, SVG) ──
  const T = 256;
  const clampLat = v => Math.max(-85.05, Math.min(85.05, v));
  const world = z => T * Math.pow(2, z);
  function project(lat, lon, z) {
    const s = Math.sin(clampLat(lat) * Math.PI / 180);
    const w = world(z);
    return { x: (lon + 180) / 360 * w, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * w };
  }
  function unproject(x, y, z) {
    const w = world(z);
    const lon = x / w * 360 - 180;
    const n = Math.PI - 2 * Math.PI * y / w;
    return { lat: 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))), lon: ((lon + 540) % 360) - 180 };
  }
  // 지도 자료: 이 기기에 저장해 둔 것 → 없거나 판이 다르면 서버에서
  let geoLoad = null;
  function loadGeo() {
    if (geoLoad) return geoLoad;
    const c = api.local.get('geo');
    if (c && c.v === GEO_V && c.hi && c.lo) return (geoLoad = Promise.resolve(c));
    geoLoad = api.call('geo').then(g => {
      if (!g || !g.lo) throw new Error('지도 자료가 없습니다.');
      try { api.local.set('geo', g); } catch (e) { /* 저장 공간이 모자라면 이번만 씀 */ }
      return g;
    }).catch(e => { geoLoad = null; throw e; });
    return geoLoad;
  }
  /** 글자 너비 어림(px): 한글·한자는 1em, 그 밖은 0.58em */
  const textW = (t, fs, track) => Array.from(t).reduce((w, ch) => w + (/[\u1100-\u11ff\u3000-\u9fff\uac00-\ud7af]/.test(ch) ? 1 : ch === ' ' ? 0.3 : 0.58) * fs + (track || 0), 0);
  let mapSeq = 0;
  function makeMap(el, onPick) {
    const m = { lat: HOME.lat, lon: HOME.lon, z: HOME.z, markers: [], picking: false, geo: null, lod: '' };
    const id = 'pm-geo-' + (++mapSeq);
    el.innerHTML = `<svg class="pm-svg" aria-hidden="true" focusable="false"><defs></defs><g class="pm-world"></g></svg>
      <div class="pm-labels" aria-hidden="true"></div><div class="pm-pins"></div>
      <div class="pm-zoom"><button type="button" data-z="1" aria-label="확대">+</button><button type="button" data-z="-1" aria-label="축소">−</button><button type="button" data-z="fit" aria-label="핀 모두 보기" title="핀 모두 보기">⤢</button></div>
      <p class="pm-attr">지도 자료 <a href="https://www.naturalearthdata.com" target="_blank" rel="noopener">Natural Earth</a></p>`;
    const svg = el.querySelector('.pm-svg'), wg = el.querySelector('.pm-world'), ll = el.querySelector('.pm-labels'), pl = el.querySelector('.pm-pins');
    const zoomBox = el.querySelector('.pm-zoom'), attrBox = el.querySelector('.pm-attr');
    const SVGNS = 'http://www.w3.org/2000/svg';
    const copies = [-1, 0, 1].map(k => { const u = document.createElementNS(SVGNS, 'use'); u.dataset.k = k; wg.appendChild(u); return u; });
    const size = () => ({ w: el.clientWidth || 1, h: el.clientHeight || 1 });
    const minZ = () => Math.max(1, Math.log2(size().w / T)); // 세계 한 바퀴가 지도 폭보다 좁아지지 않게
    const topLeft = () => { const c = project(m.lat, m.lon, m.z), s = size(); return { x: c.x - s.w / 2, y: c.y - s.h / 2 }; };
    function useGeo(g) {
      m.geo = g;
      const defs = svg.querySelector('defs');
      const grp = (lod, d) => `<g id="${id}-${lod}"><path class="pm-land" d="${d.land}"/><path class="pm-border" d="${d.border}"/>${d.disputed ? `<path class="pm-border pm-disputed" d="${d.disputed}"/>` : ''}</g>`;
      defs.innerHTML = grp('lo', g.lo) + grp('hi', g.hi);
      el.classList.add('has-geo');
      m.lod = '';
      draw();
    }
    // 이름 자리: 지도에 핀·이름이 겹치지 않게 앞에서부터 놓음
    const pool = new Map();
    function label(key, cls, text) {
      let e = pool.get(key);
      if (!e) { e = document.createElement('span'); e.className = cls; e.textContent = text; pool.set(key, e); ll.appendChild(e); }
      return e;
    }
    function layout(o, s) {
      const g = m.geo;
      const used = new Set();
      if (!g) { pool.forEach(e => { e.hidden = true; }); return; }
      const z = m.z, W = world(z), sc = W / g.q;
      const boxes = m.markers.map(mk => ({ x: mk.sx - 14, x2: mk.sx + 14, y: mk.sy - 36, y2: mk.sy + 2 }));
      // 확대 단추·출처 자리에는 이름을 두지 않음
      [zoomBox, attrBox].forEach(e => { if (e && e.offsetWidth) boxes.push({ x: e.offsetLeft - 4, x2: e.offsetLeft + e.offsetWidth + 4, y: e.offsetTop - 4, y2: e.offsetTop + e.offsetHeight + 4 }); });
      const free = b => b.x > 2 && b.x2 < s.w - 2 && b.y > 2 && b.y2 < s.h - 2 && !boxes.some(a => b.x < a.x2 && b.x2 > a.x && b.y < a.y2 && b.y2 > a.y);
      const screen = (gx, gy) => {
        let x = gx * sc - o.x;
        if (x < -W / 2) x += W; else if (x > s.w + W / 2) x -= W;
        while (x > s.w + 40) x -= W;
        while (x < -40) x += W;
        return { x, y: gy * sc - o.y };
      };
      let n = 0;
      const city = (c, i) => {
        if (n >= 70 || c[3] / 10 > z + 0.3) return;
        const p = screen(c[1], c[2]);
        if (p.x < -10 || p.x > s.w + 10 || p.y < -10 || p.y > s.h + 10) return;
        const cap = c[4] & 1, fs = cap ? 12.5 : 12, w = textW(c[0], fs) + 2, h = fs + 4;
        let b = { x: p.x - 4, x2: p.x + 8 + w, y: p.y - h / 2, y2: p.y + h / 2 }, side = 'r';
        if (!free(b)) { b = { x: p.x - 8 - w, x2: p.x + 4, y: p.y - h / 2, y2: p.y + h / 2 }; side = 'l'; if (!free(b)) return; }
        boxes.push(b);
        n++;
        const e = label('c' + i, 'pm-city' + (cap ? ' is-cap' : ''), c[0]);
        e.classList.toggle('is-left', side === 'l');
        e.style.transform = `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px)`;
        e.hidden = false;
        used.add(e);
      };
      g.cities.forEach((c, i) => { if (c[4] & 1) city(c, i); }); // 수도 먼저
      g.countries.forEach((c, i) => {
        if (n >= 70 || z < c[3] / 10 - 0.3 || z > c[4] / 10 + 0.5) return;
        const p = screen(c[1], c[2]);
        const w = textW(c[0], 11, 1.6) + 4, h = 15;
        const b = { x: p.x - w / 2, x2: p.x + w / 2, y: p.y - h / 2, y2: p.y + h / 2 };
        if (!free(b)) return;
        boxes.push(b);
        n++;
        const e = label('n' + i, 'pm-country', c[0]);
        e.style.transform = `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px)`;
        e.hidden = false;
        used.add(e);
      });
      g.cities.forEach((c, i) => { if (!(c[4] & 1)) city(c, i); });
      pool.forEach(e => { if (!used.has(e)) e.hidden = true; });
    }
    let raf = 0;
    const schedule = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); }); };
    function draw() {
      const s = size(), o = topLeft(), W = world(m.z);
      svg.setAttribute('viewBox', `0 0 ${s.w} ${s.h}`);
      if (m.geo) {
        const lod = m.z < 3.6 ? 'lo' : 'hi';
        if (lod !== m.lod) { m.lod = lod; copies.forEach(u => u.setAttribute('href', `#${id}-${lod}`)); }
        const sc = W / m.geo.q;
        wg.setAttribute('transform', `translate(${-o.x} ${-o.y}) scale(${sc})`);
        // 날짜 변경선 너머: 보이는 쪽만 그림
        copies.forEach(u => {
          const k = Number(u.dataset.k), x0 = k * W;
          const show = x0 < o.x + s.w && x0 + W > o.x;
          u.style.display = show ? '' : 'none';
          if (show) u.setAttribute('transform', `translate(${k * m.geo.q} 0)`);
        });
      }
      const c = project(m.lat, m.lon, m.z);
      m.markers.forEach(mk => {
        const p = project(mk.lat, mk.lon, m.z);
        let x = p.x;
        while (x - c.x > W / 2) x -= W; // 날짜 변경선 너머는 가까운 쪽으로
        while (c.x - x > W / 2) x += W;
        mk.sx = x - o.x; mk.sy = p.y - o.y;
        mk.el.style.transform = `translate(${Math.round(mk.sx)}px, ${Math.round(mk.sy)}px)`;
      });
      layout(o, s);
    }
    function setView(lat, lon, z) {
      m.z = Math.max(minZ(), Math.min(MAXZ, z == null ? m.z : z));
      // 위아래로 세계 밖(빈 곳)이 보이지 않게
      const s = size(), W = world(m.z);
      const c = project(lat, lon, m.z);
      const y = W <= s.h ? W / 2 : Math.max(s.h / 2, Math.min(W - s.h / 2, c.y));
      const g = unproject(c.x, y, m.z);
      m.lat = g.lat;
      m.lon = ((lon + 540) % 360) - 180;
      schedule();
    }
    /** 화면의 (px, py)를 그대로 둔 채 nz로 확대·축소 */
    function zoomTo(nz, px, py) {
      const s = size();
      if (px == null) { px = s.w / 2; py = s.h / 2; }
      nz = Math.max(minZ(), Math.min(MAXZ, nz));
      const o = topLeft();
      const g = unproject(o.x + px, o.y + py, m.z);
      const q = project(g.lat, g.lon, nz);
      const c = unproject(q.x - px + s.w / 2, q.y - py + s.h / 2, nz);
      setView(c.lat, c.lon, nz);
    }
    let anim = 0;
    function zoomAt(dz, px, py) {
      cancelAnimationFrame(anim);
      const z0 = m.z, z1 = Math.max(minZ(), Math.min(MAXZ, Math.round((m.z + dz) * 2) / 2));
      if (Math.abs(z1 - z0) < 0.01) return;
      const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reduce) { zoomTo(z1, px, py); return; }
      const t0 = performance.now();
      const step = now => {
        const t = Math.min(1, (now - t0) / 200), e = 1 - Math.pow(1 - t, 3);
        zoomTo(z0 + (z1 - z0) * e, px, py);
        if (t < 1) anim = requestAnimationFrame(step);
      };
      anim = requestAnimationFrame(step);
    }
    function fit(points) {
      if (!points.length) { setView(HOME.lat, HOME.lon, HOME.z); return; }
      if (points.length === 1) { setView(points[0].lat, points[0].lon, 6.5); return; }
      const s = size();
      const ps = points.map(p => project(p.lat, p.lon, 0));
      const xs = ps.map(p => p.x), ys = ps.map(p => p.y);
      const dx = Math.max(...xs) - Math.min(...xs), dy = Math.max(...ys) - Math.min(...ys);
      const z = Math.min(7, Math.log2(Math.min((s.w - 90) / Math.max(dx, 1e-6), (s.h - 100) / Math.max(dy, 1e-6))));
      const c = unproject((Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2, 0);
      setView(c.lat, c.lon, z);
      const p = project(c.lat, c.lon, m.z); // 핀 머리가 잘리지 않게 살짝 위로
      const g = unproject(p.x, p.y - 14, m.z);
      setView(g.lat, g.lon, m.z);
    }
    function setMarkers(list) {
      pl.innerHTML = '';
      m.markers = list.map(x => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'pm-pin' + (x.sel ? ' is-sel' : '');
        b.dataset.key = x.key;
        b.setAttribute('aria-label', `${x.place}: ${x.count}`);
        b.title = x.place;
        b.innerHTML = `<span>${x.n > 1 ? x.n : ''}</span>`;
        pl.appendChild(b);
        return { lat: x.lat, lon: x.lon, el: b, sx: 0, sy: 0 };
      });
      draw();
    }
    // 끌기·두 손가락 확대·휠·두 번 누르기
    const pts = new Map();
    let moved = 0, lastTap = 0, pinch = null;
    const mid = () => { const [a, b] = [...pts.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) }; };
    el.addEventListener('pointerdown', e => {
      if (e.target.closest('button, a')) return;
      el.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      moved = 0;
      cancelAnimationFrame(anim);
      if (pts.size === 2) { const q = mid(); pinch = { z: m.z, d: q.d || 1, x: q.x, y: q.y }; }
    });
    el.addEventListener('pointermove', e => {
      const p = pts.get(e.pointerId);
      if (!p) return;
      const r = el.getBoundingClientRect();
      if (pts.size === 1) {
        const dx = e.clientX - p.x, dy = e.clientY - p.y;
        moved += Math.abs(dx) + Math.abs(dy);
        const o = topLeft(), s = size();
        const c = unproject(o.x - dx + s.w / 2, o.y - dy + s.h / 2, m.z);
        p.x = e.clientX; p.y = e.clientY;
        setView(c.lat, c.lon, m.z);
      } else if (pts.size === 2 && pinch) {
        p.x = e.clientX; p.y = e.clientY;
        moved += 10;
        const q = mid();
        // 두 손가락 가운데를 따라 옮기고, 벌린 만큼 확대
        const o = topLeft(), s = size();
        const c = unproject(o.x - (q.x - pinch.x) + s.w / 2, o.y - (q.y - pinch.y) + s.h / 2, m.z);
        m.lat = clampLat(c.lat); m.lon = c.lon;
        pinch.x = q.x; pinch.y = q.y;
        zoomTo(pinch.z + Math.log2(q.d / pinch.d), q.x - r.left, q.y - r.top);
      }
    });
    const up = e => {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch = null;
      if (pts.size || moved > 6) return;
      const r = el.getBoundingClientRect();
      const px = e.clientX - r.left, py = e.clientY - r.top;
      if (m.picking) { const o = topLeft(); onPick(unproject(o.x + px, o.y + py, m.z)); return; }
      const now = Date.now();
      if (now - lastTap < 320) { zoomAt(1, px, py); lastTap = 0; } else lastTap = now;
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', e => { pts.delete(e.pointerId); pinch = null; });
    el.addEventListener('wheel', e => {
      e.preventDefault();
      if (!e.deltaY) return;
      cancelAnimationFrame(anim);
      const r = el.getBoundingClientRect();
      const d = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
      zoomTo(m.z - Math.max(-1, Math.min(1, d / 240)), e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });
    el.addEventListener('keydown', e => {
      const step = 80, o = topLeft(), s = size();
      const go = (dx, dy) => { const c = unproject(o.x + s.w / 2 + dx, o.y + s.h / 2 + dy, m.z); setView(c.lat, c.lon, m.z); e.preventDefault(); };
      if (e.key === 'ArrowLeft') go(-step, 0); else if (e.key === 'ArrowRight') go(step, 0);
      else if (e.key === 'ArrowUp') go(0, -step); else if (e.key === 'ArrowDown') go(0, step);
      else if (e.key === '+' || e.key === '=') { zoomAt(1); e.preventDefault(); } else if (e.key === '-') { zoomAt(-1); e.preventDefault(); }
    });
    el.querySelector('.pm-zoom').addEventListener('click', e => {
      const b = e.target.closest('[data-z]');
      if (!b) return;
      if (b.dataset.z === 'fit') fit(m.markers); else zoomAt(Number(b.dataset.z));
    });
    if (typeof ResizeObserver === 'function') new ResizeObserver(() => setView(m.lat, m.lon, m.z)).observe(el);
    loadGeo().then(g => { if (el.isConnected) useGeo(g); }).catch(() => {
      el.classList.add('no-geo');
      const p = document.createElement('p');
      p.className = 'pm-geo-err';
      p.textContent = '지도를 불러오지 못했습니다. 핀은 그대로 쓸 수 있습니다.';
      el.appendChild(p);
    });
    return {
      setView, fit, setMarkers, zoomAt,
      get view() { return { lat: m.lat, lon: m.lon, z: m.z }; },
      setPicking(on) { m.picking = !!on; el.classList.toggle('is-picking', !!on); },
    };
  }

  // ── 자료 ──
  /** 장소별로 묶기: [{ key, place, items, spot }]. items: 타래와 다른 플러그인이 더한 사건·일기(ev가 있음) */
  function places() {
    const by = new Map();
    st.threads.concat(st.events).forEach(t => {
      if (!by.has(t.key)) by.set(t.key, { key: t.key, place: t.place, items: [], spot: st.spots[t.key] || null });
      by.get(t.key).items.push(t);
    });
    const list = [...by.values()];
    list.forEach(g => g.items.sort((a, b) => (b.at || 0) - (a.at || 0)));
    return list.sort((a, b) => a.place.localeCompare(b.place, 'ko'));
  }
  const countOf = g => {
    const n = {};
    g.items.forEach(t => { const k = t.ev ? t.kind || '사건' : '타래'; n[k] = (n[k] || 0) + 1; });
    return Object.keys(n).sort((a, b) => (b === '타래') - (a === '타래')).map(k => `${k} ${n[k]}개`).join(' · ');
  };
  const onMap = () => places().filter(g => g.spot && !g.spot.none);
  const whenOf = t => (t.year == null ? '' : `${t.era ? t.era + ' ' : ''}${t.year}년${t.month ? ` ${t.month}월` : ''}${t.month && t.day ? ` ${t.day}일` : ''}`);
  const titleOf = t => t.title || t.excerpt || '(제목 없는 타래)';
  const PIN = '<svg class="pm-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0113 0c0 5.4-6.5 11-6.5 11z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="10" r="2.3" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';

  function itemsHTML(g) {
    return `<ul class="pm-threads">${g.items.map(t => `<li><button type="button" class="pm-thread" ${t.ev ? `data-event="${esc(t.ev)}"` : `data-open="${Number(t.postId)}"`}>
      <b>${esc(titleOf(t))}${t.ev ? `<span class="pm-kind">${esc(t.kind || '연표')}</span>` : ''}</b>
      <small>${[whenOf(t), st.au === 'all' ? api.auName(t.au) : '', t.members && t.members.length ? t.members.map(id => api.persona(id, t.au).displayName).join(', ') : ''].filter(Boolean).map(esc).join(' · ')}</small>
    </button></li>`).join('')}</ul>`;
  }
  function cardHTML() {
    const g = places().find(x => x.key === st.sel && x.spot && !x.spot.none);
    if (!g) return '';
    return `<div class="pm-card" role="region" aria-label="${esc(g.place)}">
      <div class="pm-card-head"><h3>${PIN}${esc(g.place)}</h3><button type="button" class="pm-x" data-x="unsel" aria-label="닫기">×</button></div>
      ${g.spot.label ? `<p class="pm-label">${esc(g.spot.label)}</p>` : ''}
      ${itemsHTML(g)}
      <div class="pm-card-acts"><button type="button" class="link-btn" data-find="${esc(g.key)}">위치 바꾸기</button><button type="button" class="link-btn" data-unpin="${esc(g.key)}">지도에서 빼기</button></div>
    </div>`;
  }
  function sideHTML() {
    const all = places();
    const mapped = all.filter(g => g.spot && !g.spot.none);
    const todo = all.filter(g => !g.spot);
    const none = all.filter(g => g.spot && g.spot.none);
    if (!all.length) {
      return api.emptyHTML('장소가 있는 타래, 사건, 일기가 없습니다.', '새 타래를 쓸 때 [장소·날짜]에 장소를 적거나 연표의 사건이나 일기에 장소를 넣으면 이곳에 모입니다. 실제 지명이면 지도에 올릴 수 있습니다.');
    }
    return `${todo.length ? `<section class="pm-sec"><h3>지도에 아직 없는 장소 <small>${todo.length}</small></h3>
        <p class="hint-line">실제 지명이면 [찾기]로 위치를 고르거나 지도에서 직접 찍으세요. 가상의 장소는 [실제 장소 아님]으로 목록에서 접어 둡니다.</p>
        <ul class="pm-list">${todo.map(g => `<li class="pm-row"><div class="pm-row-main"><b>${esc(g.place)}</b><small>${countOf(g)} · ${esc(titleOf(g.items[0]))}</small></div>
          <div class="pm-row-acts"><button type="button" class="btn pm-small" data-find="${esc(g.key)}">찾기</button><button type="button" class="link-btn" data-pick="${esc(g.key)}">지도에서 찍기</button><button type="button" class="link-btn" data-none="${esc(g.key)}">실제 장소 아님</button></div></li>`).join('')}</ul></section>` : ''}
      ${mapped.length ? `<section class="pm-sec"><h3>지도에 있는 장소 <small>${mapped.length}</small></h3>
        <ul class="pm-list">${mapped.map(g => `<li class="pm-row${g.key === st.sel ? ' is-sel' : ''}"><button type="button" class="pm-row-main pm-go" data-go="${esc(g.key)}"><b>${PIN}${esc(g.place)}</b><small>${countOf(g)}${g.spot.label ? ' · ' + esc(g.spot.label) : ''}</small></button></li>`).join('')}</ul></section>` : ''}
      ${none.length ? `<details class="pm-sec pm-none"${st.open.none ? ' open' : ''}><summary>실제 장소가 아닌 것 <small>${none.length}</small></summary>
        <ul class="pm-list">${none.map(g => `<li class="pm-row"><div class="pm-row-main"><b>${esc(g.place)}</b><small>${countOf(g)}</small></div>
          <div class="pm-row-acts"><button type="button" class="link-btn" data-unpin="${esc(g.key)}">되돌리기</button></div></li>`).join('')}</ul></details>` : ''}`;
  }
  function paint(fit) {
    const box = st.box;
    if (!box || !box.isConnected) return;
    const mapped = onMap();
    st.map.setMarkers(mapped.map(g => ({ key: g.key, place: g.place, n: g.items.length, count: countOf(g), lat: g.spot.lat, lon: g.spot.lon, sel: g.key === st.sel })));
    if (fit) st.map.fit(mapped.map(g => g.spot));
    box.querySelector('.pm-cardwrap').innerHTML = cardHTML();
    box.querySelector('.pm-side').innerHTML = sideHTML();
    const sum = box.querySelector('.pm-sum');
    if (sum) sum.textContent = st.threads.length || st.events.length ? `지도에 ${mapped.length}곳 · 장소가 있는 타래 ${st.threads.length}개${st.events.length ? ' · ' + countOf({ items: st.events }) : ''}` : '';
  }
  /** 다른 플러그인(연표·일기장)이 'events' 칸으로 더하는 장소가 있는 사건. kind가 있으면 사건 대신 그 이름(일기)으로 보입니다. 하나가 실패해도 지도는 그대로 보입니다 */
  async function extraEvents(au) {
    if (typeof api.extensions !== 'function') return [];
    const got = await Promise.all(api.extensions('events').map(async x => {
      try { return await x.hook.load({ au }); } catch (e) { console.warn('장소 보기: 사건을 받지 못했습니다(' + x.id + ')', e); return []; }
    }));
    return got.flat().filter(e => e && String(e.place || '').trim());
  }
  async function fetchList() {
    const au = st.au;
    const evs = await extraEvents(au);
    const names = [...new Set(evs.map(e => e.place))];
    const r = await api.call('list', au, names);
    const keyOf = new Map(names.map((n, i) => [n, (r.extraKeys || [])[i]]));
    st.threads = r.threads || [];
    st.events = evs.map((e, i) => Object.assign({}, e, { ev: 'e' + i, key: keyOf.get(e.place) })).filter(e => e.key);
    st.spots = r.spots || {};
    st.old = !!r.old;
  }

  async function render(box, params) {
    const aus = api.aus();
    let au = params && params.au != null && params.au !== '' ? params.au : api.local.get('au');
    au = au === 'all' || au == null || au === '' ? 'all' : Number(au) || 0;
    if (au !== 'all' && au && !aus.some(a => a.id === au)) au = 'all';
    st.au = au;
    st.sel = '';
    api.local.set('au', au);
    st.box = box;
    box.innerHTML = `<div class="pm-page">
      <div class="pm-head">
        <label class="pm-au">구분 <select>${[{ id: 'all', name: '모든 구분' }, { id: 0, name: api.auName(0) }].concat(aus).map(a =>
          `<option value="${a.id}"${String(a.id) === String(st.au) ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
        <span class="pm-sum"></span>
      </div>
      <div class="pm-pickbar" hidden><span></span><button type="button" class="btn pm-small" data-x="pick-cancel">취소</button></div>
      <div class="pm-map" tabindex="0" aria-label="장소 지도. 끌어서 옮기고, 휠·두 손가락·+와 −로 확대합니다."></div>
      <div class="pm-cardwrap"></div>
      <div class="pm-side"><div class="loading">불러오는 중…</div></div>
    </div>`;
    // 주소에는 구분 번호만 들어가므로 '모든 구분'은 기억해 두고 번호 없이 엽니다
    box.querySelector('.pm-au select').addEventListener('change', e => {
      const v = e.target.value;
      api.local.set('au', v);
      api.go('map', v === 'all' ? {} : { au: Number(v) }, { replace: true });
    });
    st.map = makeMap(box.querySelector('.pm-map'), spot => savePick(spot));
    bind(box);
    try { await fetchList(); } catch (e) { box.querySelector('.pm-side').innerHTML = api.emptyHTML(api.errMsg(e)); return; }
    if (st.old) box.querySelector('.pm-side').innerHTML = api.emptyHTML('리치를 업데이트해 주세요.', '이 플러그인은 장소만 있는 타래를 알려 주는 새 리치에서 동작합니다.');
    else paint(true);
  }
  async function refresh() {
    if (!st.box || !st.box.isConnected || st.pick) return;
    try { await fetchList(); paint(false); } catch (e) { /* 다음에 */ }
  }

  function bind(box) {
    box.addEventListener('click', async e => {
      const b = e.target.closest('button');
      if (!b || !box.contains(b)) return;
      const g = k => places().find(x => x.key === k);
      if (b.classList.contains('pm-pin') || b.dataset.go) {
        const k = b.dataset.key || b.dataset.go;
        st.sel = st.sel === k && b.classList.contains('pm-pin') ? '' : k;
        const x = g(k);
        if (st.sel && b.dataset.go && x && x.spot) st.map.setView(x.spot.lat, x.spot.lon, Math.max(st.map.view.z, 6));
        paint(false);
        if (st.sel) { const c = box.querySelector('.pm-card'); if (c && c.scrollIntoView) c.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
        return;
      }
      if (b.dataset.event) { const x = st.events.find(y => y.ev === b.dataset.event); if (x && typeof x.open === 'function') x.open(); return; }
      if (b.dataset.open) { api.openPost(Number(b.dataset.open)); return; }
      if (b.dataset.x === 'unsel') { st.sel = ''; paint(false); return; }
      if (b.dataset.find) { const x = g(b.dataset.find); if (x) openFind(x); return; }
      if (b.dataset.pick) { const x = g(b.dataset.pick); if (x) startPick(x); return; }
      if (b.dataset.x === 'pick-cancel') { stopPick(); return; }
      if (b.dataset.none) {
        const x = g(b.dataset.none);
        if (!x) return;
        await save(x.place, 'none', `‘${x.place}’을(를) 실제 장소가 아닌 것으로 접었습니다.`);
        return;
      }
      if (b.dataset.unpin) {
        const x = g(b.dataset.unpin);
        if (!x) return;
        if (x.spot && !x.spot.none && !(await api.confirm(`‘${x.place}’을(를) 지도에서 뺄까요? 타래·사건·일기의 장소 글자는 그대로이고, 다시 찾아 올릴 수 있습니다.`, '빼기'))) return;
        if (st.sel === x.key) st.sel = '';
        await save(x.place, null, x.spot && x.spot.none ? `‘${x.place}’을(를) 지도에 아직 없는 장소로 되돌렸습니다.` : `‘${x.place}’을(를) 지도에서 뺐습니다.`);
      }
    });
    box.addEventListener('toggle', e => { if (e.target.classList && e.target.classList.contains('pm-none')) st.open.none = e.target.open; }, true);
  }
  async function save(place, spot, msg, focus) {
    try {
      const r = await api.call('pin', place, spot);
      await fetchList();
      if (focus && r && r.key) { st.sel = r.key; st.map.setView(spot.lat, spot.lon, Math.max(st.map.view.z, 6)); }
      paint(false);
      if (msg) api.toast(msg);
      return true;
    } catch (e) { api.toast(api.errMsg(e)); return false; }
  }

  // ── 지도에서 직접 찍기 ──
  function startPick(g) {
    st.pick = g;
    st.map.setPicking(true);
    const bar = st.box.querySelector('.pm-pickbar');
    bar.querySelector('span').textContent = `‘${g.place}’의 위치를 지도에서 누르세요.`;
    bar.hidden = false;
    const m = st.box.querySelector('.pm-map');
    if (m.scrollIntoView) m.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    m.focus({ preventScroll: true });
  }
  function stopPick() {
    st.pick = null;
    if (!st.box) return;
    st.map.setPicking(false);
    st.box.querySelector('.pm-pickbar').hidden = true;
  }
  async function savePick(spot) {
    const g = st.pick;
    if (!g) return;
    stopPick();
    await save(g.place, { lat: spot.lat, lon: spot.lon, label: '' }, `‘${g.place}’을(를) 지도에 올렸습니다.`, true);
  }

  // ── 찾기(OpenStreetMap) ──
  function openFind(g) {
    api.openModal(api.modalHead(`‘${g.place}’ 위치 찾기`) + `<form class="stack pm-find" novalidate>
      <label>찾을 말 <small>장소 글자 그대로 찾지 못하면 도시·동네 이름으로 다시 찾을 수 있습니다</small>
        <span class="pm-find-row"><input name="q" maxlength="100" value="${esc(g.place)}" autocomplete="off"><button type="submit" class="btn">찾기</button></span></label>
      <div class="pm-results" aria-live="polite"></div>
      <p class="hint-line">장소 찾기는 OpenStreetMap(Nominatim)에 찾을 말만 보냅니다. 글 내용은 보내지 않습니다.</p>
      <div class="row"><button type="button" class="link-btn" data-x="pick">지도에서 직접 찍기</button><button type="button" class="link-btn" data-x="none">실제 장소 아님</button></div>
    </form>`, m => {
      const f = m.querySelector('form');
      const out = f.querySelector('.pm-results');
      let items = [];
      const run = async () => {
        const q = f.elements.q.value.trim();
        if (Array.from(q).length < 2) { out.innerHTML = '<p class="form-err">찾을 장소를 두 글자 이상 입력해 주세요.</p>'; return; }
        const btn = f.querySelector('[type=submit]');
        btn.disabled = true;
        out.innerHTML = '<div class="loading">찾는 중…</div>';
        try {
          items = (await api.call('search', q)).items || [];
          out.innerHTML = items.length
            ? `<p class="pm-sub">맞는 곳을 고르세요</p><ul class="pm-cands">${items.map((x, i) => `<li><button type="button" class="pm-cand" data-i="${i}"><b>${esc(x.name.split(',')[0])}</b><small>${esc(x.name)}</small></button></li>`).join('')}</ul>`
            : '<p class="hint-line">찾은 곳이 없습니다. 다른 말로 찾거나 지도에서 직접 찍어 주세요.</p>';
        } catch (ex) { out.innerHTML = `<p class="form-err">${esc(api.errMsg(ex))}</p>`; } finally { btn.disabled = false; }
      };
      f.addEventListener('submit', e => { e.preventDefault(); run(); });
      f.addEventListener('click', async e => {
        const b = e.target.closest('button');
        if (!b) return;
        if (b.classList.contains('pm-cand')) {
          const x = items[Number(b.dataset.i)];
          if (!x) return;
          b.disabled = true;
          api.closeModal();
          await save(g.place, { lat: x.lat, lon: x.lon, label: x.name }, `‘${g.place}’을(를) 지도에 올렸습니다.`, true);
        } else if (b.dataset.x === 'pick') { api.closeModal(); startPick(g); } else if (b.dataset.x === 'none') { api.closeModal(); await save(g.place, 'none', `‘${g.place}’을(를) 실제 장소가 아닌 것으로 접었습니다.`); }
      });
      run();
    });
  }

  return {
    menu: [{ page: 'map', label: '장소 보기', icon: 'pin', desc: '타래와 연표의 장소를 지도에' }],
    auLinks: [{ page: 'map', label: '장소 보기' }],
    pages: {
      map: {
        title: () => '장소 보기',
        render: (box, params) => render(box, params),
        refresh: () => refresh(),
      },
    },
  };
});
