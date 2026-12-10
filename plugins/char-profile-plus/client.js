// 프로필 확장판 플러그인(화면)
// 간단 프로필(char-profile)의 확장 칸을 채웁니다.
//   top: 테마곡(CD 모양 썸네일, 곡명·아티스트. 누르면 그 자리에서 작은 유튜브 플레이어로 재생)
//   body: 제목 붙은 글 칸들, 스테이터스(다각형 또는 막대그래프)
//   edit: 간단 프로필의 고치기 창 아래에 세 가지 입력 칸
lychee.plugin('char-profile-plus', api => {
  const esc = api.esc;
  const YT_RE = /^[A-Za-z0-9_-]{11}$/;
  const MAX_SECTIONS = 10, MAX_STATS = 10;
  // 같은 소개를 위·아래 칸에서 한 번만 받도록 잠깐 기억
  const memo = new Map();
  const keyStr = c => `${c.au}:${c.kind}:${c.key}`;
  const load = c => {
    const k = keyStr(c);
    let p = memo.get(k);
    if (!p) {
      p = api.call('get', c.au, c.kind, c.key);
      memo.set(k, p);
      setTimeout(() => memo.delete(k), 3000);
      p.catch(() => memo.delete(k));
    }
    return p;
  };

  // ── 테마곡 ──
  const songUrl = s => 'https://youtu.be/' + s.id + (s.start ? '?t=' + s.start : '');
  function songHTML(s) {
    return `<div class="cpp-song">
      <button type="button" class="cpp-disc" data-x="play" aria-label="테마곡 재생: ${esc(s.title || '테마곡')}">
        <img src="https://i.ytimg.com/vi/${esc(s.id)}/mqdefault.jpg" alt="" referrerpolicy="no-referrer" loading="lazy"><span class="cpp-hole"></span></button>
      <div class="cpp-song-text"><b>${esc(s.title || '테마곡')}</b>${s.artist ? `<span>${esc(s.artist)}</span>` : ''}</div>
      <button type="button" class="cpp-play" data-x="play" aria-label="재생"><span class="cpp-icon" aria-hidden="true"></span></button>
    </div>
    <div class="cpp-player" hidden></div>`;
  }
  function bindSong(box, s) {
    const wrap = box.querySelector('.cpp-song');
    const player = box.querySelector('.cpp-player');
    const stop = () => {
      player.innerHTML = '';
      player.hidden = true;
      player.removeAttribute('data-pl-busy');
      wrap.classList.remove('is-playing');
      box.querySelectorAll('[data-x="play"]').forEach(b => b.setAttribute('aria-label', b.classList.contains('cpp-play') ? '재생' : `테마곡 재생: ${s.title || '테마곡'}`));
    };
    box.querySelectorAll('[data-x="play"]').forEach(b => b.addEventListener('click', () => {
      if (wrap.classList.contains('is-playing')) { stop(); return; }
      // 유튜브 규정상 재생 중에는 플레이어를 가리지 않고 보여 줍니다(허용되는 가장 작은 크기)
      const src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(s.id)}?autoplay=1&playsinline=1&rel=0${s.start ? '&start=' + s.start : ''}`;
      player.innerHTML = `<iframe src="${esc(src)}" title="${esc((s.title || '테마곡') + (s.artist ? ' - ' + s.artist : ''))}" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe>`;
      player.hidden = false;
      player.setAttribute('data-pl-busy', ''); // 재생 중에는 상대가 고쳐도 화면을 다시 그리지 않음
      wrap.classList.add('is-playing');
      box.querySelectorAll('[data-x="play"]').forEach(x => x.setAttribute('aria-label', '정지'));
    }));
  }

  // ── 스테이터스 ──
  const fmt = v => (Math.round(v * 10) / 10).toLocaleString('ko-KR');
  function radarSVG(st, color) {
    const n = st.items.length, W = 340, H = 300, cx = W / 2, cy = H / 2 + 4, R = 100;
    const pt = (i, r) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / n; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; };
    const poly = r => st.items.map((_, i) => pt(i, r).map(x => x.toFixed(1)).join(',')).join(' ');
    const grid = [0.25, 0.5, 0.75, 1].map(f => `<polygon points="${poly(R * f)}" class="cpp-grid"/>`).join('');
    const axes = st.items.map((_, i) => { const [x, y] = pt(i, R); return `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" class="cpp-grid"/>`; }).join('');
    const vals = st.items.map((it, i) => pt(i, R * Math.min(1, it.v / st.max)));
    const shape = `<polygon points="${vals.map(p => p.map(x => x.toFixed(1)).join(',')).join(' ')}" class="cpp-shape"/>` +
      vals.map(([x, y]) => `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.5" class="cpp-dot"/>`).join('');
    const labels = st.items.map((it, i) => {
      const [x, y] = pt(i, R + 24);
      const anchor = Math.abs(x - cx) < 6 ? 'middle' : x > cx ? 'start' : 'end';
      return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${anchor}" class="cpp-label">${esc(it.k)}<tspan class="cpp-val" dx="5">${fmt(it.v)}</tspan></text>`;
    }).join('');
    return `<svg class="cpp-radar" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(st.items.map(it => `${it.k} ${fmt(it.v)}`).join(', '))} (최댓값 ${st.max})"${color ? ` style="--sc:${esc(color)}"` : ''}>${grid}${axes}${shape}${labels}</svg>`;
  }
  function barsHTML(st, color) {
    return `<div class="cpp-bars"${color ? ` style="--sc:${esc(color)}"` : ''}>${st.items.map(it => `<div class="cpp-bar">
        <span class="cpp-bar-k">${esc(it.k)}</span>
        <span class="cpp-bar-track" role="meter" aria-valuemin="0" aria-valuemax="${st.max}" aria-valuenow="${it.v}" aria-label="${esc(it.k)}"><span style="width:${Math.min(100, (it.v / st.max) * 100).toFixed(1)}%"></span></span>
        <span class="cpp-bar-v">${fmt(it.v)}<small>/${st.max}</small></span></div>`).join('')}</div>`;
  }
  function statsHTML(st, color) {
    const radar = st.style === 'radar' && st.items.length >= 3;
    return `<section class="cpp-stats"><h4 class="cpp-h">스테이터스</h4>${radar ? radarSVG(st, color) : barsHTML(st, color)}</section>`;
  }

  // ── 고치기 칸 ──
  const secHTML = (c, i) => `<div class="cpp-sec-row" data-i="${i}">
      <div class="cpp-sec-top"><input name="t" maxlength="20" value="${esc(c.t)}" placeholder="제목 (예: 성격, 과거사)" aria-label="글 칸 제목">
        <button type="button" class="icon-btn" data-x="up" aria-label="위로">↑</button><button type="button" class="icon-btn" data-x="down" aria-label="아래로">↓</button>
        <button type="button" class="icon-btn" data-x="rm" aria-label="이 글 칸 삭제">✕</button></div>
      <textarea class="field" name="b" rows="4" maxlength="3000" aria-label="글 칸 내용">${esc(c.b)}</textarea></div>`;
  const statHTML = it => `<div class="cpp-stat-row">
      <input name="k" maxlength="10" value="${esc(it.k)}" placeholder="이름 (예: 힘)" aria-label="스테이터스 이름">
      <input name="v" type="number" inputmode="decimal" min="0" step="any" value="${it.v === '' || it.v == null ? '' : esc(String(it.v))}" placeholder="값" aria-label="스테이터스 값">
      <button type="button" class="icon-btn" data-x="rm" aria-label="이 항목 삭제">✕</button></div>`;
  async function renderEdit(box, ctx) {
    let d = null;
    if (ctx.key) { try { d = await load(ctx); } catch (e) { d = null; } }
    d = d || {};
    const s = d.song || null;
    const st = d.stats || { style: 'radar', max: 100, items: [] };
    box.innerHTML = `<div class="cpp-edit"><fieldset class="fs cpp-fs"><legend>테마곡 <small>유튜브 영상 주소</small></legend>
        <input name="cpp-url" value="${s ? esc(songUrl(s)) : ''}" placeholder="https://youtu.be/…" inputmode="url" spellcheck="false" aria-label="유튜브 주소">
        <div class="cpp-two"><input name="cpp-title" maxlength="60" value="${esc(s ? s.title : '')}" placeholder="곡명" aria-label="곡명">
          <input name="cpp-artist" maxlength="40" value="${esc(s ? s.artist : '')}" placeholder="아티스트" aria-label="아티스트"></div>
      </fieldset>
      <fieldset class="fs cpp-fs"><legend>글 칸 <small>제목을 붙인 긴 글, ${MAX_SECTIONS}개까지</small></legend>
        <div class="cpp-secs">${(d.sections || []).map(secHTML).join('')}</div>
        <button type="button" class="btn" data-x="addsec">글 칸 추가</button>
      </fieldset>
      <fieldset class="fs cpp-fs"><legend>스테이터스 <small>${MAX_STATS}개까지</small></legend>
        <div class="cpp-style">
          <label class="check"><input type="radio" name="cpp-style" value="radar"${st.style !== 'bar' ? ' checked' : ''}><span>다각형 그래프 <small>3개 이상일 때</small></span></label>
          <label class="check"><input type="radio" name="cpp-style" value="bar"${st.style === 'bar' ? ' checked' : ''}><span>막대그래프</span></label>
        </div>
        <label class="cpp-max">최댓값 <input name="cpp-max" type="number" min="1" max="9999" step="1" value="${esc(String(st.max || 100))}"></label>
        <div class="cpp-stat-rows">${st.items.map(statHTML).join('')}</div>
        <button type="button" class="btn" data-x="addstat">항목 추가</button>
      </fieldset></div>`;
    const secs = box.querySelector('.cpp-secs');
    const stats = box.querySelector('.cpp-stat-rows');
    box.addEventListener('click', e => {
      const b = e.target.closest('[data-x]');
      if (!b) return;
      const row = b.closest('.cpp-sec-row, .cpp-stat-row');
      if (b.dataset.x === 'addsec') {
        if (secs.children.length >= MAX_SECTIONS) { api.toast(`글 칸은 ${MAX_SECTIONS}개까지 만들 수 있습니다.`); return; }
        secs.insertAdjacentHTML('beforeend', secHTML({ t: '', b: '' }, secs.children.length));
        secs.lastElementChild.querySelector('[name=t]').focus();
      } else if (b.dataset.x === 'addstat') {
        if (stats.children.length >= MAX_STATS) { api.toast(`스테이터스는 ${MAX_STATS}개까지 넣을 수 있습니다.`); return; }
        stats.insertAdjacentHTML('beforeend', statHTML({ k: '', v: '' }));
        stats.lastElementChild.querySelector('[name=k]').focus();
      } else if (b.dataset.x === 'rm' && row) row.remove();
      else if (b.dataset.x === 'up' && row && row.previousElementSibling) row.parentNode.insertBefore(row, row.previousElementSibling);
      else if (b.dataset.x === 'down' && row && row.nextElementSibling) row.parentNode.insertBefore(row.nextElementSibling, row);
    });
    const read = () => ({
      song: { url: box.querySelector('[name="cpp-url"]').value.trim(), title: box.querySelector('[name="cpp-title"]').value, artist: box.querySelector('[name="cpp-artist"]').value },
      sections: Array.from(secs.children).map(r => ({ t: r.querySelector('[name=t]').value, b: r.querySelector('[name=b]').value })),
      stats: {
        style: (box.querySelector('[name="cpp-style"]:checked') || {}).value || 'radar',
        max: box.querySelector('[name="cpp-max"]').value,
        items: Array.from(stats.children).map(r => ({ k: r.querySelector('[name=k]').value, v: r.querySelector('[name=v]').value })),
      },
    });
    return {
      /** 저장 전에 화면에서 먼저 확인(서버도 같은 검사를 합니다) */
      check() {
        const v = read();
        if (v.song.url && !/youtu\.?be|^[A-Za-z0-9_-]{11}$/.test(v.song.url)) throw new Error('유튜브 영상 주소를 확인해 주세요(youtube.com 또는 youtu.be 주소).');
        if (v.sections.some(c => !c.t.trim() && c.b.trim())) throw new Error('글 칸의 제목을 입력해 주세요.');
        const max = Number(v.stats.max);
        const items = v.stats.items.filter(i => i.k.trim() || i.v !== '');
        if (items.some(i => !i.k.trim())) throw new Error('스테이터스 항목의 이름을 입력해 주세요.');
        if (items.length && (!Number.isInteger(max) || max < 1 || max > 9999)) throw new Error('스테이터스 최댓값은 1~9999 사이의 정수로 입력해 주세요.');
        if (items.some(i => i.v === '' || Number(i.v) < 0 || Number(i.v) > max)) throw new Error(`스테이터스 값은 0~${max} 사이로 입력해 주세요.`);
      },
      async save(target) {
        memo.clear();
        await api.call('save', target.au, target.kind, target.key, read());
      },
    };
  }

  return {
    extends: {
      'char-profile': {
        top: {
          async render(box, ctx) {
            const d = await load(ctx);
            if (!d || !d.song) return false;
            box.innerHTML = songHTML(d.song);
            bindSong(box, d.song);
            return true;
          },
        },
        body: {
          async render(box, ctx) {
            const d = await load(ctx);
            if (!d || (!(d.sections && d.sections.length) && !d.stats)) return false;
            box.innerHTML = `<div class="cpp-body">${(d.sections || []).map(c => `<section class="cpp-sec"><h4 class="cpp-h">${esc(c.t)}</h4>${c.b ? `<div class="cp-text">${api.renderText(c.b)}</div>` : ''}</section>`).join('')}${
              d.stats ? statsHTML(d.stats, ctx.color || '') : ''}</div>`;
            return true;
          },
        },
        edit: { render: (box, ctx) => renderEdit(box, ctx) },
        removed: { run: ctx => api.call('remove', ctx.au, ctx.kind, ctx.key) },
      },
    },
  };
});
