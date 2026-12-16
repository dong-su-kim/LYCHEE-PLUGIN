// 장소 보기 플러그인(화면)
// [더보기]·왼쪽 메뉴의 '장소 보기', 또는 구분 화면의 구분 칸에서 엽니다. 타래 첫 글의 장소를 지도에 핀으로 모읍니다.
// - 장소 글자가 실제로 어디인지는 멤버가 정합니다: [찾기](OpenStreetMap에서 찾아 후보 중 고름), [지도에서 찍기], [실제 장소 아님]
// - 같은 장소 글자를 쓴 타래는 한 핀에 모입니다. 핀을 누르면 그 장소의 타래 목록, 누르면 타래로
// - 지도는 바깥 스크립트 없이 OpenStreetMap 지도 그림(타일)만 받아 그립니다(사이트 보안 설정이 바깥 스크립트를 막음)
lychee.plugin('places', api => {
  const esc = api.esc;
  const TILE = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  const HOME = { lat: 36.4, lon: 127.9, z: 6 }; // 핀이 없을 때: 한반도
  const st = { au: 'all', threads: [], spots: {}, sel: '', pick: null, map: null, box: null, open: { none: false } };

  // ── 작은 지도(웹 메르카토르 타일) ──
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
  function makeMap(el, onPick) {
    const m = { lat: HOME.lat, lon: HOME.lon, z: HOME.z, markers: [], tiles: new Map(), picking: false };
    el.innerHTML = `<div class="pm-tiles" aria-hidden="true"></div><div class="pm-pins"></div>
      <div class="pm-zoom"><button type="button" data-z="1" aria-label="확대">+</button><button type="button" data-z="-1" aria-label="축소">−</button><button type="button" data-z="fit" aria-label="핀 모두 보기" title="핀 모두 보기">⤢</button></div>
      <p class="pm-attr">지도 © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> 기여자</p>`;
    const tl = el.querySelector('.pm-tiles'), pl = el.querySelector('.pm-pins');
    const size = () => ({ w: el.clientWidth || 1, h: el.clientHeight || 1 });
    const topLeft = () => { const c = project(m.lat, m.lon, m.z), s = size(); return { x: c.x - s.w / 2, y: c.y - s.h / 2 }; };
    function draw() {
      const s = size(), o = topLeft(), n = Math.pow(2, m.z);
      const want = new Set();
      for (let ty = Math.floor(o.y / T); ty <= Math.floor((o.y + s.h) / T); ty++) {
        if (ty < 0 || ty >= n) continue;
        for (let tx = Math.floor(o.x / T); tx <= Math.floor((o.x + s.w) / T); tx++) {
          const wx = ((tx % n) + n) % n;
          const k = `${m.z}/${tx}/${ty}`;
          want.add(k);
          let img = m.tiles.get(k);
          if (!img) {
            img = new Image();
            img.alt = '';
            img.draggable = false;
            img.decoding = 'async';
            img.referrerPolicy = 'strict-origin-when-cross-origin'; // OpenStreetMap 타일 규칙: 출처(사이트 주소)를 보냄
            img.src = TILE.replace('{z}', m.z).replace('{x}', wx).replace('{y}', ty);
            m.tiles.set(k, img);
            tl.appendChild(img);
          }
          img.style.transform = `translate(${Math.round(tx * T - o.x)}px, ${Math.round(ty * T - o.y)}px)`;
        }
      }
      m.tiles.forEach((img, k) => { if (!want.has(k)) { img.remove(); m.tiles.delete(k); } });
      const w = world(m.z), c = project(m.lat, m.lon, m.z);
      m.markers.forEach(mk => {
        const p = project(mk.lat, mk.lon, m.z);
        let x = p.x;
        while (x - c.x > w / 2) x -= w; // 날짜 변경선 너머는 가까운 쪽으로
        while (c.x - x > w / 2) x += w;
        mk.el.style.transform = `translate(${Math.round(x - o.x)}px, ${Math.round(p.y - o.y)}px)`;
      });
    }
    function setView(lat, lon, z) {
      m.z = Math.max(2, Math.min(18, Math.round(z == null ? m.z : z)));
      m.lat = clampLat(lat);
      m.lon = ((lon + 540) % 360) - 180;
      draw();
    }
    /** 화면의 (px, py)를 그대로 둔 채 확대·축소 */
    function zoomAt(dz, px, py) {
      const s = size();
      if (px == null) { px = s.w / 2; py = s.h / 2; }
      const nz = Math.max(2, Math.min(18, m.z + dz));
      if (nz === m.z) return;
      const o = topLeft();
      const g = unproject(o.x + px, o.y + py, m.z);
      const q = project(g.lat, g.lon, nz);
      const c = unproject(q.x - px + s.w / 2, q.y - py + s.h / 2, nz);
      m.z = nz;
      setView(c.lat, c.lon, nz);
    }
    function fit(points) {
      if (!points.length) { setView(HOME.lat, HOME.lon, HOME.z); return; }
      if (points.length === 1) { setView(points[0].lat, points[0].lon, 13); return; }
      const s = size();
      let z = 18;
      for (; z > 2; z--) {
        const ps = points.map(p => project(p.lat, p.lon, z));
        const xs = ps.map(p => p.x), ys = ps.map(p => p.y);
        if (Math.max(...xs) - Math.min(...xs) <= s.w - 80 && Math.max(...ys) - Math.min(...ys) <= s.h - 90) break;
      }
      const ps = points.map(p => project(p.lat, p.lon, z));
      const cx = (Math.min(...ps.map(p => p.x)) + Math.max(...ps.map(p => p.x))) / 2;
      const cy = (Math.min(...ps.map(p => p.y)) + Math.max(...ps.map(p => p.y))) / 2;
      const c = unproject(cx, cy - 12, z);
      setView(c.lat, c.lon, z);
    }
    function setMarkers(list) {
      pl.innerHTML = '';
      m.markers = list.map(x => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'pm-pin' + (x.sel ? ' is-sel' : '');
        b.dataset.key = x.key;
        b.setAttribute('aria-label', `${x.place}: 타래 ${x.n}개`);
        b.title = x.place;
        b.innerHTML = `<span>${x.n > 1 ? x.n : ''}</span>`;
        pl.appendChild(b);
        return { lat: x.lat, lon: x.lon, el: b };
      });
      draw();
    }
    // 끌기·두 손가락 확대·휠·두 번 누르기
    const pts = new Map();
    let moved = 0, pinch = 0, lastTap = 0;
    el.addEventListener('pointerdown', e => {
      if (e.target.closest('button, a')) return;
      el.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      moved = 0;
      if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); }
    });
    el.addEventListener('pointermove', e => {
      const p = pts.get(e.pointerId);
      if (!p) return;
      if (pts.size === 1) {
        const dx = e.clientX - p.x, dy = e.clientY - p.y;
        moved += Math.abs(dx) + Math.abs(dy);
        const o = topLeft(), s = size();
        const c = unproject(o.x - dx + s.w / 2, o.y - dy + s.h / 2, m.z);
        p.x = e.clientX; p.y = e.clientY;
        setView(c.lat, c.lon, m.z);
      } else if (pts.size === 2) {
        p.x = e.clientX; p.y = e.clientY;
        moved += 10;
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        const r = el.getBoundingClientRect();
        if (pinch && (d / pinch > 1.6 || d / pinch < 0.62)) {
          zoomAt(d > pinch ? 1 : -1, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
          pinch = d;
        }
      }
    });
    const up = e => {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch = 0;
      if (pts.size || moved > 6) return;
      const r = el.getBoundingClientRect();
      const px = e.clientX - r.left, py = e.clientY - r.top;
      if (m.picking) { const o = topLeft(); onPick(unproject(o.x + px, o.y + py, m.z)); return; }
      const now = Date.now();
      if (now - lastTap < 320) { zoomAt(1, px, py); lastTap = 0; } else lastTap = now;
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', e => { pts.delete(e.pointerId); pinch = 0; });
    let wheelAt = 0;
    el.addEventListener('wheel', e => {
      e.preventDefault();
      const now = Date.now();
      if (now - wheelAt < 180 || !e.deltaY) return;
      wheelAt = now;
      const r = el.getBoundingClientRect();
      zoomAt(e.deltaY < 0 ? 1 : -1, e.clientX - r.left, e.clientY - r.top);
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
    if (typeof ResizeObserver === 'function') new ResizeObserver(() => draw()).observe(el);
    return {
      setView, fit, setMarkers, zoomAt,
      get view() { return { lat: m.lat, lon: m.lon, z: m.z }; },
      setPicking(on) { m.picking = !!on; el.classList.toggle('is-picking', !!on); },
    };
  }

  // ── 자료 ──
  /** 장소별로 묶기: [{ key, place, threads, spot }] */
  function places() {
    const by = new Map();
    st.threads.forEach(t => {
      if (!by.has(t.key)) by.set(t.key, { key: t.key, place: t.place, threads: [], spot: st.spots[t.key] || null });
      by.get(t.key).threads.push(t);
    });
    const list = [...by.values()];
    list.forEach(g => g.threads.sort((a, b) => (b.at || 0) - (a.at || 0)));
    return list.sort((a, b) => a.place.localeCompare(b.place, 'ko'));
  }
  const onMap = () => places().filter(g => g.spot && !g.spot.none);
  const whenOf = t => (t.year == null ? '' : `${t.era ? t.era + ' ' : ''}${t.year}년${t.month ? ` ${t.month}월` : ''}${t.month && t.day ? ` ${t.day}일` : ''}`);
  const titleOf = t => t.title || t.excerpt || '(제목 없는 타래)';
  const PIN = '<svg class="pm-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0113 0c0 5.4-6.5 11-6.5 11z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="10" r="2.3" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';

  function threadsHTML(g) {
    return `<ul class="pm-threads">${g.threads.map(t => `<li><button type="button" class="pm-thread" data-open="${Number(t.postId)}">
      <b>${esc(titleOf(t))}</b>
      <small>${[whenOf(t), st.au === 'all' ? api.auName(t.au) : '', t.members && t.members.length ? t.members.map(id => api.persona(id, t.au).displayName).join(', ') : ''].filter(Boolean).map(esc).join(' · ')}</small>
    </button></li>`).join('')}</ul>`;
  }
  function cardHTML() {
    const g = places().find(x => x.key === st.sel && x.spot && !x.spot.none);
    if (!g) return '';
    return `<div class="pm-card" role="region" aria-label="${esc(g.place)}">
      <div class="pm-card-head"><h3>${PIN}${esc(g.place)}</h3><button type="button" class="pm-x" data-x="unsel" aria-label="닫기">×</button></div>
      ${g.spot.label ? `<p class="pm-label">${esc(g.spot.label)}</p>` : ''}
      ${threadsHTML(g)}
      <div class="pm-card-acts"><button type="button" class="link-btn" data-find="${esc(g.key)}">위치 바꾸기</button><button type="button" class="link-btn" data-unpin="${esc(g.key)}">지도에서 빼기</button></div>
    </div>`;
  }
  function sideHTML() {
    const all = places();
    const mapped = all.filter(g => g.spot && !g.spot.none);
    const todo = all.filter(g => !g.spot);
    const none = all.filter(g => g.spot && g.spot.none);
    if (!all.length) {
      return api.emptyHTML('장소가 있는 타래가 없습니다.', '새 타래를 쓸 때 [장소·날짜]에 장소를 적으면 이곳에 모입니다. 실제 지명이면 지도에 올릴 수 있습니다.');
    }
    return `${todo.length ? `<section class="pm-sec"><h3>지도에 아직 없는 장소 <small>${todo.length}</small></h3>
        <p class="hint-line">실제 지명이면 [찾기]로 위치를 고르거나 지도에서 직접 찍으세요. 가상의 장소는 [실제 장소 아님]으로 목록에서 접어 둡니다.</p>
        <ul class="pm-list">${todo.map(g => `<li class="pm-row"><div class="pm-row-main"><b>${esc(g.place)}</b><small>타래 ${g.threads.length}개 · ${esc(titleOf(g.threads[0]))}</small></div>
          <div class="pm-row-acts"><button type="button" class="btn pm-small" data-find="${esc(g.key)}">찾기</button><button type="button" class="link-btn" data-pick="${esc(g.key)}">지도에서 찍기</button><button type="button" class="link-btn" data-none="${esc(g.key)}">실제 장소 아님</button></div></li>`).join('')}</ul></section>` : ''}
      ${mapped.length ? `<section class="pm-sec"><h3>지도에 있는 장소 <small>${mapped.length}</small></h3>
        <ul class="pm-list">${mapped.map(g => `<li class="pm-row${g.key === st.sel ? ' is-sel' : ''}"><button type="button" class="pm-row-main pm-go" data-go="${esc(g.key)}"><b>${PIN}${esc(g.place)}</b><small>타래 ${g.threads.length}개${g.spot.label ? ' · ' + esc(g.spot.label) : ''}</small></button></li>`).join('')}</ul></section>` : ''}
      ${none.length ? `<details class="pm-sec pm-none"${st.open.none ? ' open' : ''}><summary>실제 장소가 아닌 것 <small>${none.length}</small></summary>
        <ul class="pm-list">${none.map(g => `<li class="pm-row"><div class="pm-row-main"><b>${esc(g.place)}</b><small>타래 ${g.threads.length}개</small></div>
          <div class="pm-row-acts"><button type="button" class="link-btn" data-unpin="${esc(g.key)}">되돌리기</button></div></li>`).join('')}</ul></details>` : ''}`;
  }
  function paint(fit) {
    const box = st.box;
    if (!box || !box.isConnected) return;
    const mapped = onMap();
    st.map.setMarkers(mapped.map(g => ({ key: g.key, place: g.place, n: g.threads.length, lat: g.spot.lat, lon: g.spot.lon, sel: g.key === st.sel })));
    if (fit) st.map.fit(mapped.map(g => g.spot));
    box.querySelector('.pm-cardwrap').innerHTML = cardHTML();
    box.querySelector('.pm-side').innerHTML = sideHTML();
    const sum = box.querySelector('.pm-sum');
    if (sum) sum.textContent = st.threads.length ? `지도에 ${mapped.length}곳 · 장소가 있는 타래 ${st.threads.length}개` : '';
  }
  async function fetchList() {
    const r = await api.call('list', st.au);
    st.threads = r.threads || [];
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
        if (st.sel && b.dataset.go && x && x.spot) st.map.setView(x.spot.lat, x.spot.lon, Math.max(st.map.view.z, 12));
        paint(false);
        if (st.sel) { const c = box.querySelector('.pm-card'); if (c && c.scrollIntoView) c.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
        return;
      }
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
        if (x.spot && !x.spot.none && !(await api.confirm(`‘${x.place}’을(를) 지도에서 뺄까요? 타래의 장소 글자는 그대로이고, 다시 찾아 올릴 수 있습니다.`, '빼기'))) return;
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
      if (focus && r && r.key) { st.sel = r.key; st.map.setView(spot.lat, spot.lon, Math.max(st.map.view.z, 12)); }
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
      <label>찾을 말 <small>장소 글자 그대로 찾지 못하면 도시·동네 이름으로 바꿔 보세요</small>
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
    menu: [{ page: 'map', label: '장소 보기', icon: 'pin', desc: '타래의 장소를 지도에' }],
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
