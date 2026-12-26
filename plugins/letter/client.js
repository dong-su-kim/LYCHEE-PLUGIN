// 편지 형식(화면)
// - 타임라인: 우편은 봉투, 메신저는 한 줄 메시지
// - 타래: 우편은 편지지, 메신저는 말풍선. 도착한 순서로 놓임
// - 글쓰기: 우편 종류·위치·꾸미기를 고르는 창. 꾸미기는 테마로 저장
// - [기타 기능] > [보낸 편지]: 아직 도착하지 않은 편지와 도착 예정
lychee.plugin('letter', api => {
  const esc = api.esc;
  const KIND = { slow: '일반우편', fast: '빠른우편', msg: '메신저' };
  const DEF = { paper: '#ffffff', ink: '#222222', pat: 'none', patc: '#d5d8dd', pimg: '', env: '#eeeeee', eimg: '', stamp: '#8a8f98', simg: '', mark: 'circle', markc: '#444444', markt: '', mimg: '' };
  let fileBase = '/x/letter/f/';
  const useBase = b => { if (/^https?:\/\/[^\s"'<>()\\]+\/$/.test(String(b || ''))) fileBase = String(b); return fileBase; };
  const fileUrl = (name, base) => (/^[a-f0-9]{24}\.(png|jpg|webp|gif)$/.test(String(name || '')) ? useBase(base) + name : '');
  const color = (v, d) => (/^#[0-9a-f]{6}$/i.test(String(v || '')) ? v : d);
  const design = d => Object.assign({}, DEF, d || {});
  const letterOf = p => (p && p.ext && p.ext.letter && KIND[p.ext.letter.k] ? p.ext.letter : null);
  const pad = n => String(n).padStart(2, '0');
  const day = ts => { const d = new Date(ts); return `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}.`; };
  const when = ts => { const d = new Date(ts); return `${day(ts)} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const timeTag = ts => `<time data-ts="${Number(ts) || 0}" title="${esc(api.fullTime(ts))}">${esc(api.relTime(ts))}</time>`;
  const nameOf = p => api.persona(p.userId, p.au).displayName;
  const plain = p => { const t = api.postText(p); return t.cw ? '[CW] ' + t.cw : t.text; };

  // ── 글꼴: 이름별 기본 글꼴과 편지마다 고른 글꼴. 글꼴 기능이 없는 예전 리치에서는 고르는 칸이 나오지 않습니다 ──
  const hasFonts = typeof api.fonts === 'function' && typeof api.useFont === 'function';
  /** 편지에 입힐 글꼴의 CSS. 비었거나 제거된 글꼴이면 사이트의 글꼴 그대로 */
  const fontCss = key => { const css = hasFonts && key && key !== 'site' ? api.useFont(key) : ''; return css ? `font-family:${css};` : ''; };
  const fontName = key => { const f = key && hasFonts ? api.fonts().find(x => x.key === key) : null; return f ? f.name : '사이트의 본문 글꼴'; };
  const fontOpts = v => {
    const list = api.fonts(), one = f => `<option value="${esc(f.key)}"${f.key === v ? ' selected' : ''}>${esc(f.name)}</option>`;
    const added = list.filter(f => f.added), base = list.filter(f => !f.added);
    return added.length ? `<optgroup label="추가한 글꼴">${added.map(one).join('')}</optgroup><optgroup label="기본으로 있는 글꼴">${base.map(one).join('')}</optgroup>` : base.map(one).join('');
  };

  // ── 봉투·편지지·우체국 인 ──
  let arc = 0;
  const img = (url, cls) => `<img class="${cls}" src="${esc(url)}" alt="" loading="lazy" decoding="async">`;
  const bg = url => (url ? `background-image:url(&quot;${esc(url)}&quot;);` : '');
  function markHTML(d, base, ts) {
    const own = fileUrl(d.mimg, base);
    if (own) return `<span class="lt-mark">${img(own, 'lt-mark-img')}</span>`;
    // 일부인: 위쪽에 우체국 이름(원은 테두리를 따라 둥글게), 가운데 날짜, 오른쪽에 소인 줄
    const c = color(d.markc, DEF.markc), t = esc(d.markt), n = Array.from(d.markt).length;
    const x = new Date(ts), two = v => String(v).padStart(2, '0');
    const date = `<text x="50" y="54.5" font-size="12.5" font-weight="700">${two(x.getFullYear() % 100)}.${two(x.getMonth() + 1)}.${two(x.getDate())}</text><text x="50" y="${d.mark === 'square' ? 78 : 80}" font-size="9">${two(x.getHours())}:${two(x.getMinutes())}</text>`;
    const pid = 'lt-arc-' + (++arc);
    const fit = (size, room) => Math.min(size, room / Math.max(1, n));
    const ring = d.mark === 'square'
      ? `<path d="M5 8h90v84H5zM5 37h90M5 63h90"/>`
      : `<circle cx="50" cy="50" r="45"/><path d="M6.6 38h86.8M6.6 62h86.8"/>`;
    const name = !t ? '' : d.mark === 'square'
      ? `<text x="50" y="27" font-size="${fit(12, 80)}">${t}</text>`
      : `<path id="${pid}" d="M17.5 50a32.5 32.5 0 0 1 65 0" class="no"/><text font-size="${fit(11, 72)}"><textPath href="#${pid}" startOffset="50%">${t}</textPath></text>`;
    const tail = d.mark === 'wave' ? [26, 38, 50, 62, 74].map(y => `<path d="M${50 + Math.sqrt(2025 - (y - 50) ** 2) + 3} ${y}q9-7 18 0t18 0t18 0"/>`).join('') : '';
    return `<svg class="lt-mark${d.mark === 'wave' ? ' is-wave' : ''}" viewBox="0 0 ${d.mark === 'wave' ? 156 : 100} 100" style="color:${c}" aria-hidden="true">${ring}${name}${date}${tail}</svg>`;
  }
  function stampHTML(d, base) {
    const own = fileUrl(d.simg, base);
    return own ? `<span class="lt-stamp is-img">${img(own, 'lt-stamp-img')}</span>` : `<span class="lt-stamp" style="--st:${color(d.stamp, DEF.stamp)}"></span>`;
  }
  const dark = hex => { const n = parseInt(color(hex, '#ffffff').slice(1), 16); return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 < 140; };
  const envStyle = (d, base) => { const env = color(d.env, DEF.env); return `--env:${env};--envi:${dark(env) ? '#ffffff' : '#222222'};${bg(fileUrl(d.eimg, base))}`; };
  function envelopeHTML(L) {
    const d = design(L.d);
    return `<span class="lt-env" style="${envStyle(d, L.base)}${esc(fontCss(L.n))}">
      <span class="lt-from"><b>${esc(L.f)}</b>${L.fp ? `<span>${esc(L.fp)}</span>` : ''}</span>
      <span class="lt-post">${markHTML(d, L.base, L.s)}${stampHTML(d, L.base)}</span>
      <span class="lt-to"><b>${esc(L.t)}</b>${L.tp ? `<span>${esc(L.tp)}</span>` : ''}</span>
    </span>`;
  }
  function paperHTML(L, bodyHTML) {
    const d = design(L.d);
    const own = fileUrl(d.pimg, L.base);
    return `<div class="lt-paper pat-${own ? 'none' : esc(d.pat)}" style="--pp:${color(d.paper, DEF.paper)};--ink:${color(d.ink, DEF.ink)};--accent:${color(d.ink, DEF.ink)};--pc:${color(d.patc, DEF.patc)};${bg(own)}${esc(fontCss(L.n))}">
      ${L.t ? `<p class="lt-dear">${esc(L.t)}</p>` : ''}
      <div class="lt-body">${bodyHTML}</div>
      ${L.f ? `<p class="lt-sign">${esc(L.f)}</p>` : ''}
    </div>`;
  }

  // ── 타임라인 ──
  function card(p, info) {
    const L = letterOf(p);
    if (!L) return ''; // 편지 형식으로 바꾸기 전의 글은 기본 카드로
    const au = info.showAu ? `<span class="lt-au">${esc(api.auName(p.au))}</span>` : '';
    if (L.k === 'msg') {
      return { cls: 'lt-card lt-msgcard', html: `<div class="lt-head">${api.avatarHTML(p.userId, p.au, 'sm')}<b>${esc(nameOf(p))}</b>${au}<span class="lt-kind">${KIND.msg}</span>${timeTag(p.createdAt)}</div>
        <button type="button" class="lt-msgline" data-lt="open" data-id="${p.id}">${esc(plain(p).slice(0, 200))}</button>` };
    }
    return { cls: 'lt-card', html: `<div class="lt-head">${api.avatarHTML(p.userId, p.au, 'sm')}<b>${esc(nameOf(p))}</b>${au}<span class="lt-kind">${KIND[L.k]}</span>${timeTag(p.createdAt)}</div>
      <button type="button" class="lt-open" data-lt="open" data-id="${p.id}" aria-label="${esc(`${L.f} 님이 ${L.t} 님에게 보낸 편지 열기`)}">${envelopeHTML(L)}</button>` };
  }

  // ── 타래 ──
  const acts = p => `<div class="lt-acts">
      <button type="button" class="link-btn" data-lt="mark" data-id="${p.id}">${api.isBookmarked(p.id) ? '북마크 해제' : '북마크'}</button>
      ${api.canDelete(p) ? `<button type="button" class="link-btn" data-lt="del" data-id="${p.id}">삭제</button>` : ''}</div>`;
  function bodyOf(p) {
    const sp = api.splitCw(p);
    if (!sp.cw) return api.renderText(sp.body);
    const open = api.cwOpen(p.id);
    return `<p class="lt-cw">CW ${esc(sp.cw)} <button type="button" class="link-btn" data-lt="cw" data-id="${p.id}">${open ? '접기' : '펼치기'}</button></p>${open ? api.renderText(sp.body) : ''}`;
  }
  const picsOf = p => ((p.media || []).length && (!api.splitCw(p).cw || api.cwOpen(p.id))
    ? `<div class="lt-pics">${p.media.map((m, i) => `<button type="button" data-lt="pic" data-id="${p.id}" data-i="${i}" aria-label="이미지 크게 보기"><img src="${esc(api.thumbUrl(m))}" alt="${esc(m.a || '')}" loading="lazy" referrerpolicy="no-referrer"></button>`).join('')}</div>` : '');
  function thread(posts) {
    return `<div class="lt-thread">${posts.map(p => {
      if (p.deleted) return `<p class="lt-gone" data-post-id="${p.id}">삭제된 편지입니다.</p>`;
      const L = letterOf(p);
      if (!L || L.k === 'msg') {
        return `<div class="lt-msg${api.isMine(p) ? ' is-mine' : ''}" data-post-id="${p.id}">${api.avatarHTML(p.userId, p.au, 'sm')}
          <div class="lt-msgbox"><p class="lt-meta"><b>${esc(nameOf(p))}</b> ${timeTag(p.createdAt)}</p><div class="lt-bubble">${bodyOf(p)}${picsOf(p)}</div>${p.pending ? '' : acts(p)}</div></div>`;
      }
      const d = design(L.d);
      return `<section class="lt-letter" data-post-id="${p.id}">
        <div class="lt-lhead" style="${envStyle(d, L.base)}"><p class="lt-meta"><b>${esc(nameOf(p))}</b> <span class="lt-kind">${KIND[L.k]}</span><br>
          <span>보낸 날 ${esc(when(L.s))}</span><br><span>도착한 날 ${esc(when(p.createdAt))}</span></p>
          <span class="lt-post">${markHTML(d, L.base, L.s)}${stampHTML(d, L.base)}</span></div>
        ${paperHTML(L, bodyOf(p) + picsOf(p))}
        ${acts(p)}
      </section>`;
    }).join('')}
    <p class="lt-sentlink"><button type="button" class="link-btn" data-lt="sent">배송 중인 편지 보기</button></p></div>`;
  }
  document.addEventListener('click', async e => {
    const b = e.target.closest && e.target.closest('[data-lt]');
    if (!b) return;
    const id = Number(b.dataset.id), k = b.dataset.lt;
    if (k === 'open') api.openPost(id);
    else if (k === 'sent') api.go('sent');
    else if (k === 'del') api.postAction('delete', id);
    else if (k === 'pic') api.openMedia(id, Number(b.dataset.i) || 0);
    else if (k === 'cw') { api.setCwOpen(id, !api.cwOpen(id)); api.applyPost({ id }); }
    else if (k === 'mark') { await api.bookmark(id); b.textContent = api.isBookmarked(id) ? '북마크 해제' : '북마크'; }
  });

  // ── 시간 글자 ──
  const UNIT = [['m', '분', 1], ['h', '시간', 60], ['d', '일', 1440]];
  const toMin = (n, u) => { const x = Number(n); return String(n).trim() !== '' && x > 0 ? Math.round(x * UNIT.find(k => k[0] === u)[2]) : 0; };
  const dt = ts => { const d = new Date(ts); return `${d.getMonth() + 1}월 ${d.getDate()}일 ${d.getHours()}시`; };
  const etaText = eta => {
    if (!eta) return '';
    const [a, b] = eta;
    if (new Date(a).toDateString() === new Date(b).toDateString() && b - a < 6 * 3600e3) { const f = t => `${pad(new Date(t).getHours())}:${pad(new Date(t).getMinutes())}`; return `${new Date(a).getMonth() + 1}월 ${new Date(a).getDate()}일 ${f(a)} ~ ${f(b)}`; }
    return `${dt(a)} ~ ${dt(b)}`;
  };

  // ── 꾸미기 이미지: 긴 변을 줄여 webp(안 되면 png)로 ──
  async function shrink(file, max) {
    if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw new Error('png, jpg, webp, gif 이미지만 올릴 수 있습니다.');
    const url = URL.createObjectURL(file);
    try {
      const im = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('이미지를 읽지 못했습니다.')); i.src = url; });
      for (let side = max; side >= 200; side = Math.round(side * 0.75)) {
        const k = Math.min(1, side / Math.max(im.naturalWidth, im.naturalHeight));
        const cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(im.naturalWidth * k)); cv.height = Math.max(1, Math.round(im.naturalHeight * k));
        cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
        const out = cv.toDataURL('image/webp', 0.86);
        if (out.length * 0.75 < 500 * 1024) return out;
      }
      throw new Error('이미지가 너무 큽니다.');
    } finally { URL.revokeObjectURL(url); }
  }

  // ── 편지 쓰기 ──
  const opt = (v, t, cur) => `<option value="${esc(String(v))}"${String(v) === String(cur) ? ' selected' : ''}>${esc(t)}</option>`;
  function placeHTML(side, label, p) {
    return `<fieldset class="lt-place" data-side="${side}"><legend>${label}</legend>
      <div class="lt-row"><input name="${side}Place" maxlength="60" autocomplete="off" aria-label="${label}" value="${esc(p.name || '')}" placeholder="도시나 주소">
        <button type="button" class="btn" data-w="find">찾기</button></div>
      <p class="lt-note lt-picked" aria-live="polite"></p><div class="lt-found" hidden></div>
      <label class="check"><input type="checkbox" name="${side}Virtual"${p.virtual ? ' checked' : ''}><span>가상의 위치</span></label></fieldset>`;
  }
  const colorIn = (k, t, d) => `<label class="lt-color"><input type="color" name="d_${k}" value="${esc(d[k])}"><span>${t}</span></label>`;
  const imgIn = (k, t) => `<div class="lt-img" data-img="${k}"><span>${t}</span><label class="btn lt-file">이미지 올리기<input type="file" accept="image/png,image/jpeg,image/webp,image/gif"></label><button type="button" class="link-btn" data-w="noimg" hidden>빼기</button></div>`;
  function decoHTML(d) {
    return `<details class="lt-deco"><summary>꾸미기</summary>
      <div class="lt-themes"></div>
      <div class="lt-prev" aria-label="미리 보기"></div>
      <h4>편지지</h4><div class="lt-grid">${colorIn('paper', '종이', d)}${colorIn('ink', '글자', d)}${colorIn('patc', '무늬', d)}
        <label>무늬<select name="d_pat">${[['none', '없음'], ['lines', '줄'], ['grid', '모눈'], ['dots', '점']].map(x => opt(x[0], x[1], d.pat)).join('')}</select></label></div>${imgIn('pimg', '편지지 이미지')}
      <h4>봉투</h4><div class="lt-grid">${colorIn('env', '색', d)}</div>${imgIn('eimg', '봉투 이미지')}
      <h4>우표</h4><div class="lt-grid">${colorIn('stamp', '색', d)}</div>${imgIn('simg', '우표 이미지')}
      <h4>우체국 인</h4><div class="lt-grid">${colorIn('markc', '잉크', d)}
        <label>모양<select name="d_mark">${[['circle', '원'], ['square', '사각'], ['wave', '원과 물결']].map(x => opt(x[0], x[1], d.mark)).join('')}</select></label>
        <label>문구<input name="d_markt" maxlength="16" autocomplete="off" value="${esc(d.markt)}" placeholder="우체국 이름"></label></div>${imgIn('mimg', '우체국 인 이미지')}
      <div class="lt-row lt-save"><input name="themeName" maxlength="20" autocomplete="off" placeholder="테마 이름" aria-label="테마 이름"><button type="button" class="btn" data-w="savetheme">새 테마로 저장</button></div>
      <p class="lt-note">이미지는 주소를 아는 사람이면 로그인 없이 열 수 있습니다.</p>
    </details>`;
  }

  function write(o) {
    const au = Number(o.au) || 0;
    const me = api.me();
    if (!me) return;
    const parent = o.replyTo ? api.post(o.replyTo) : null;
    const PL = parent && letterOf(parent);
    const dkey = `draft.${au}.${o.rootId || 0}`;
    const saved = api.local.get(dkey) || {};
    const others = api.members().filter(m => m.id !== me.id);
    if (!others.length) { api.toast('편지를 받을 다른 멤버가 없습니다.'); return; }
    // 둘만 보는 타래의 답장은 받는 사람이 정해져 있음
    const fixed = !!(parent && parent.priv);
    const npcs = typeof api.npcs === 'function' ? api.npcs(au) : [];
    const myName = () => api.persona(me.id, au).displayName;
    const toDef = uid => api.persona(uid, au).displayName;
    // 답장이면 상대 편지의 이름과 위치를 뒤집어 채움(내 편지에 이어 쓰면 그대로)
    const mineP = parent && api.isMine(parent);
    let to = Number(saved.to) || (parent && parent.userId > 0 && !mineP ? parent.userId : 0);
    if (!others.some(m => m.id === to)) to = others[0].id;
    const last = api.local.get(`place.${au}`) || {};
    const S = {
      kind: KIND[saved.kind] ? saved.kind : 'slow',
      from: saved.from || last.from || { name: '' }, dest: saved.dest || last.dest || { name: '' },
      d: design(saved.d || api.local.get('design')), themes: [], busy: false,
    };
    const names = {
      f: saved.fromName != null ? saved.fromName : PL ? (mineP ? PL.f : PL.t) : myName(),
      t: saved.toName != null ? saved.toName : PL ? (mineP ? PL.t : PL.f) : parent && !mineP ? nameOf(parent) : toDef(to),
    };
    const text = o.text ? (saved.text ? saved.text + '\n\n' + o.text : o.text) : saved.text || '';
    let done = false, kept = false, box = null;
    const F = () => box.querySelector('form').elements;

    const readDesign = () => {
      const f = F();
      ['paper', 'ink', 'patc', 'pat', 'env', 'stamp', 'markc', 'mark'].forEach(k => { S.d[k] = f['d_' + k].value; });
      S.d.markt = f.d_markt.value.trim();
    };
    const keep = () => {
      if (done || !box || !box.querySelector('form')) return;
      const f = F();
      kept = true;
      api.local.set(dkey, { kind: S.kind, to: Number(f.to ? f.to.value : to), npc: f.npc ? f.npc.value : '', fromName: f.fromName.value, toName: f.toName.value, text: f.text.value,
        from: S.from, dest: S.dest, min: f.min.value, max: f.max.value, minu: f.minu.value, maxu: f.maxu.value, d: S.d, font: f.font ? f.font.value : '' });
    };
    // 기본 글꼴은 보내는 이름(내 구분 이름 또는 NPC)마다 따로
    let bases = {};
    const fontWho = () => { const v = F().npc ? F().npc.value : ''; return v ? 'n' + v : String(au); };
    const fontNow = () => (hasFonts ? F().font.value || bases[fontWho()] || '' : '');
    const paintFont = () => {
      if (!hasFonts) return;
      const f = F(), q = s => box.querySelector(s), base = bases[fontWho()] || '', n = npcs.find(x => 'n' + x.id === fontWho());
      q('.lt-font').hidden = S.kind === 'msg';
      f.font.options[0].textContent = `기본 글꼴 (${fontName(base)})`;
      q('[data-font-who]').textContent = `${n ? n.name : myName()}의 기본 글꼴`;
      q('[data-font-base]').value = api.fonts().some(x => x.key === base) ? base : '';
      q('[data-font-now]').textContent = fontName(fontNow());
      f.text.style.cssText = S.kind === 'msg' ? '' : fontCss(fontNow());
    };
    const virtual = () => S.from.virtual || S.dest.virtual;
    const paint = () => {
      const f = F(), q = s => box.querySelector(s);
      box.querySelectorAll('[data-kind]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.kind === S.kind)));
      const msg = S.kind === 'msg';
      q('.lt-mail').hidden = msg; q('.lt-deco').hidden = msg;
      q('.lt-span').hidden = !virtual();
      q('.lt-kindnote').textContent = msg ? '바로 도착합니다.' : virtual() ? '정한 시간 안에서 무작위로 도착합니다.' : '두 위치의 거리에 따라 정해진 시간 안에서 무작위로 도착합니다.';
      [['from', S.from], ['dest', S.dest]].forEach(([side, p]) => {
        const el = q(`.lt-place[data-side="${side}"]`);
        el.querySelector('.lt-picked').textContent = p.virtual ? '' : p.lat != null ? `선택함: ${p.label || p.name}` : '[찾기]로 위치를 선택해 주세요.';
        el.querySelector('[data-w="find"]').disabled = !!p.virtual;
      });
      const L = { s: Date.now(), f: f.fromName.value, t: f.toName.value, fp: S.from.name, tp: S.dest.name, d: S.d, n: fontNow(), base: fileBase };
      paintFont();
      q('.lt-prev').innerHTML = envelopeHTML(L) + paperHTML(L, '<p>본문</p>');
      box.querySelectorAll('.lt-img').forEach(el => { const on = !!S.d[el.dataset.img]; el.classList.toggle('is-on', on); el.querySelector('[data-w="noimg"]').hidden = !on; });
      q('.lt-count').textContent = `${f.text.value.length} / ${api.maxPost()}`;
    };
    const paintThemes = () => {
      const el = box && box.querySelector('.lt-themes');
      if (!el) return;
      el.innerHTML = S.themes.length ? `<h4>내 테마</h4><ul>${S.themes.map(t => `<li><button type="button" class="btn" data-w="theme" data-id="${esc(t.id)}">${esc(t.name)}</button>
        <button type="button" class="link-btn" data-w="over" data-id="${esc(t.id)}" aria-label="${esc(t.name)} 테마를 지금 모습으로 바꾸기">덮어쓰기</button>
        <button type="button" class="link-btn" data-w="deltheme" data-id="${esc(t.id)}" aria-label="${esc(t.name)} 테마 삭제">삭제</button></li>`).join('')}</ul>` : '';
    };
    const fillDesign = d => {
      S.d = design(d);
      const f = F();
      ['paper', 'ink', 'patc', 'pat', 'env', 'stamp', 'markc', 'mark', 'markt'].forEach(k => { f['d_' + k].value = S.d[k]; });
      paint(); keep();
    };
    const fail = e => { const el = box && box.querySelector('.lt-err'); if (el) el.textContent = e ? api.errMsg(e) : ''; };

    async function find(btn) {
      const el = btn.closest('.lt-place'), side = el.dataset.side;
      const out = el.querySelector('.lt-found');
      btn.disabled = true; fail();
      try {
        const r = await api.call('search', F()[side + 'Place'].value);
        if (!el.isConnected) return;
        out.hidden = false;
        out.innerHTML = r.items.length ? r.items.map((x, i) => `<button type="button" data-w="pick" data-i="${i}">${esc(x.name)}</button>`).join('') : '<p class="lt-note">찾은 위치가 없습니다.</p>';
        out._items = r.items;
      } catch (e) { fail(e); } finally { btn.disabled = false; }
    }
    async function send(btn) {
      if (S.busy) return;
      const f = F();
      readDesign();
      const npc = f.npc && f.npc.value ? { id: Number(f.npc.value) } : null;
      const name = p => ({ name: p.name, virtual: !!p.virtual, lat: p.lat, lon: p.lon });
      S.busy = btn.disabled = true; fail();
      try {
        const r = await api.call('send', {
          kind: S.kind, au, replyTo: o.replyTo || 0, to: fixed ? 0 : Number(f.to ? f.to.value : to), npc, text: f.text.value, fromName: f.fromName.value, toName: f.toName.value,
          from: name(S.from), dest: name(S.dest), min: toMin(f.min.value, f.minu.value), max: toMin(f.max.value, f.maxu.value), design: S.d, font: f.font ? f.font.value : '',
        });
        done = true;
        api.local.set(dkey, null);
        if (S.kind !== 'msg') { api.local.set(`place.${au}`, { from: S.from, dest: S.dest }); api.local.set('design', S.d); }
        api.closeModal();
        if (r.post) { api.addPost(r.post); api.toast('메시지를 보냈습니다.'); } else api.toast(`편지를 보냈습니다. 도착 예정: ${etaText(r.eta)}`);
      } catch (e) { S.busy = false; btn.disabled = false; fail(e); }
    }

    api.openModal(`${api.modalHead(parent ? '답장 쓰기' : '편지 쓰기')}<form class="lt-form" novalidate>
      <div class="lt-kinds" role="group" aria-label="우편 종류">${Object.keys(KIND).map(k => `<button type="button" data-kind="${k}">${KIND[k]}</button>`).join('')}</div>
      <p class="lt-note lt-kindnote"></p>
      ${!fixed && others.length > 1 ? `<label>받는 멤버<select name="to">${others.map(m => opt(m.id, api.persona(m.id, au).displayName, to)).join('')}</select></label>` : ''}
      ${npcs.length ? `<label>보내는 이름<select name="npc">${opt('', myName(), saved.npc || '')}${npcs.map(n => opt(n.id, n.name + ' (NPC)', saved.npc || '')).join('')}</select></label>` : ''}
      <div class="lt-row2"><label>보내는 사람<input name="fromName" maxlength="40" autocomplete="off" value="${esc(names.f)}"></label>
        <label>받는 사람<input name="toName" maxlength="40" autocomplete="off" value="${esc(names.t)}"></label></div>
      <div class="lt-mail"><div class="lt-row2">${placeHTML('from', '보내는 위치', S.from)}${placeHTML('dest', '받는 위치', S.dest)}</div>
        <div class="lt-span"><span>걸리는 시간</span>
          <input name="min" type="number" min="1" step="1" inputmode="numeric" aria-label="최소" placeholder="최소" value="${esc(saved.min || '')}"><select name="minu" aria-label="최소 단위">${UNIT.map(u => opt(u[0], u[1], saved.minu || 'd')).join('')}</select>
          <span>~</span><input name="max" type="number" min="1" step="1" inputmode="numeric" aria-label="최대" placeholder="최대" value="${esc(saved.max || '')}"><select name="maxu" aria-label="최대 단위">${UNIT.map(u => opt(u[0], u[1], saved.maxu || 'd')).join('')}</select></div></div>
      <label>내용<textarea name="text" rows="8" maxlength="${api.maxPost()}">${esc(text)}</textarea></label><p class="lt-note lt-count"></p>
      ${hasFonts ? `<details class="lt-font"><summary>글꼴: <span data-font-now></span></summary><div>
        <label><span>이 편지</span><select name="font"><option value=""></option>${opt('site', '사이트의 본문 글꼴', saved.font)}${fontOpts(saved.font)}</select></label>
        <label><span data-font-who></span><select data-font-base>${opt('', '사이트의 본문 글꼴', '')}${fontOpts('')}</select></label>
        <p class="lt-note">기본 글꼴은 바꾸면 바로 저장됩니다. 이미 보낸 편지의 글꼴은 바뀌지 않습니다.</p>
        <button type="button" class="link-btn" data-w="fonts">글꼴 추가</button></div></details>` : ''}
      ${decoHTML(S.d)}
      <p class="lt-err" role="alert"></p>
      <div class="lt-end"><button type="submit" class="btn btn-primary">보내기</button></div>
    </form>`, b => {
      box = b;
      const form = b.querySelector('form');
      form.addEventListener('submit', e => { e.preventDefault(); send(form.querySelector('[type=submit]')); });
      form.addEventListener('input', e => {
        const t = e.target, f = F();
        if (t.matches('[data-font-base]')) return; // 기본 글꼴은 change에서 저장
        ['from', 'dest'].forEach(side => {
          if (t === f[side + 'Place']) { S[side] = { name: t.value.trim(), virtual: f[side + 'Virtual'].checked }; b.querySelector(`.lt-place[data-side="${side}"] .lt-found`).hidden = true; } // 글자를 고치면 다시 찾아야 함
          if (t === f[side + 'Virtual']) S[side] = { name: f[side + 'Place'].value.trim(), virtual: t.checked };
        });
        if (t === f.to && f.toName.value === names.t) { names.t = toDef(Number(t.value)); f.toName.value = names.t; }
        if (t === f.npc) { const n = npcs.find(x => String(x.id) === t.value); f.fromName.value = n ? n.name : myName(); }
        if (t.type === 'file') return;
        readDesign(); paint(); keep();
      });
      form.addEventListener('keydown', e => { if (e.key === 'Enter' && /Place$/.test(e.target.name || '')) { e.preventDefault(); const x = e.target.closest('.lt-place').querySelector('[data-w="find"]'); if (!x.disabled) find(x); } });
      form.addEventListener('change', async e => {
        const t = e.target;
        if (t.matches('[data-font-base]')) {
          t.disabled = true; fail();
          try { bases = await api.call('setFont', fontWho(), t.value); api.toast('기본 글꼴을 저장했습니다.'); } catch (ex) { fail(ex); } finally { t.disabled = false; if (form.isConnected) paint(); }
          return;
        }
        if (t.type !== 'file' || !t.files[0]) return;
        const k = t.closest('.lt-img').dataset.img;
        const lab = t.closest('label');
        lab.classList.add('is-busy'); fail();
        try {
          const r = await api.call('upload', await shrink(t.files[0], k === 'pimg' || k === 'eimg' ? 1400 : 500));
          useBase(r.base);
          S.d[k] = r.name;
          if (form.isConnected) { paint(); keep(); }
        } catch (ex) { fail(ex); } finally { lab.classList.remove('is-busy'); t.value = ''; }
      });
      form.addEventListener('click', async e => {
        const kb = e.target.closest('[data-kind]');
        if (kb) { S.kind = kb.dataset.kind; paint(); keep(); return; }
        const w = e.target.closest('[data-w]');
        if (!w) return;
        const k = w.dataset.w;
        if (k === 'find') { find(w); return; }
        if (k === 'fonts') { keep(); api.closeModal(); api.openFonts(); return; }
        if (k === 'pick') {
          const el = w.closest('.lt-place'), out = el.querySelector('.lt-found');
          const x = out._items[Number(w.dataset.i)];
          const nm = F()[el.dataset.side + 'Place'].value.trim();
          S[el.dataset.side] = { name: nm, label: x.name, lat: x.lat, lon: x.lon };
          out.hidden = true; fail(); paint(); keep();
          return;
        }
        if (k === 'noimg') { S.d[w.closest('.lt-img').dataset.img] = ''; paint(); keep(); return; }
        const t = S.themes.find(x => x.id === w.dataset.id);
        if (k === 'theme' && t) { fillDesign(t.d); return; }
        w.disabled = true; fail();
        try {
          readDesign();
          if (k === 'savetheme') { const r = await api.call('saveTheme', { name: F().themeName.value, d: S.d }); S.themes = r.list; F().themeName.value = ''; api.toast('테마를 저장했습니다.'); }
          if (k === 'over' && t) { const r = await api.call('saveTheme', { id: t.id, name: t.name, d: S.d }); S.themes = r.list; api.toast(`‘${t.name}’ 테마를 지금 모습으로 바꿨습니다.`); }
          if (k === 'deltheme' && t) {
            if (w.dataset.sure !== '1') { w.dataset.sure = '1'; w.textContent = '한 번 더 누르면 삭제'; return; }
            S.themes = (await api.call('delTheme', t.id)).list;
          }
          paintThemes();
        } catch (ex) { fail(ex); } finally { w.disabled = false; }
      });
      paint();
      form.elements.text.focus();
      if (hasFonts) api.call('fonts').then(x => { bases = x; if (form.isConnected) paint(); }).catch(() => { /* 기본 글꼴을 못 받아도 쓸 수 있음 */ });
      api.call('themes').then(r => { useBase(r.base); S.themes = r.list; if (form.isConnected) { paintThemes(); paint(); } }).catch(() => { /* 테마 없이도 쓸 수 있음 */ });
    }, () => { if (kept && !done) api.toast('쓰던 편지를 이 기기에 저장했습니다.'); });
  }

  // ── 보낸 편지(아직 도착하지 않은 것) ──
  async function renderSent(box) {
    if (!box.firstChild) box.innerHTML = '<div class="loading">불러오는 중…</div>';
    const r = await api.call('sent');
    useBase(r.base);
    if (!box.isConnected) return;
    box.innerHTML = `<div class="lt-page"><p class="lt-note">아직 도착하지 않은 편지입니다. 도착하면 이 목록에서 빠지고 타래에 표시됩니다.</p>${r.items.length ? r.items.map(x => {
      const L = Object.assign({}, x.letter, { base: r.base });
      return `<article class="lt-out" data-id="${x.id}">${envelopeHTML(L)}
        <p class="lt-meta">${esc(api.auName(x.au))} · ${KIND[L.k]} · 보낸 날 ${esc(when(L.s))}<br>${x.fail ? `<b class="lt-err">배달하지 못했습니다. ${esc(x.fail)}</b>` : `<b>도착 예정 ${esc(etaText(x.eta))}</b>`}</p>
        <details><summary>내용 보기</summary>${paperHTML(L, api.renderText(x.content))}</details>
        <button type="button" class="btn" data-lose="${x.id}">분실을 기도하기</button></article>`;
    }).join('') : api.emptyHTML('배송 중인 편지가 없습니다.', '')}</div>`;
    box.querySelectorAll('[data-lose]').forEach(b => b.addEventListener('click', async () => {
      if (!(await api.confirm('발송한 편지가 분실 처리되도록 기도하겠습니까? 분실된 편지는 상대에게 도착하지 않고, 내용도 지워집니다.', '기도하기'))) return;
      try { await api.call('lose', Number(b.dataset.lose)); api.toast('편지가 분실 처리되었습니다.'); } catch (e) { api.toast(api.errMsg(e)); }
      if (box.isConnected) renderSent(box).catch(e => api.toast(api.errMsg(e)));
    }));
  }

  return {
    pages: { sent: { title: '보낸 편지', render: renderSent } },
    menu: [{ page: 'sent', label: '보낸 편지', icon: 'mail', desc: '배송 중인 편지와 도착 예정' }],
    skins: [{
      id: 'mail', name: '편지 형식', desc: '우편과 메신저로 주고받습니다. 우편은 시간이 지나야 도착하고, 두 사람만 볼 수 있습니다.',
      card, thread,
      write: { label: '편지 쓰기', replyLabel: '답장 쓰기', open: write },
    }],
  };
});
