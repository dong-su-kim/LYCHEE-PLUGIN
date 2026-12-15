// 인스타그램 형식(화면)
// 구분 설정의 '보기 방식'에서 이 형식을 고른 구분은
// - 타임라인·프로필: 첫 글은 사진 카드(머리·사진 넘기기·하트·캡션), 답글은 그 아래 댓글 줄로
// - 타래: 게시물 하나와 댓글 목록(답글의 답글은 그 댓글 아래로 들여서)
// 하트는 멤버가 누른 진짜 좋아요이고, 글쓴이가 좋아요 수를 정해 두면 그 숫자를 보여 줍니다.
lychee.plugin('insta', api => {
  const esc = api.esc;
  const IC = {
    heart: '<path d="M12 20.3s-7.4-4.5-9.4-9.1C1.3 8.2 3.3 4.6 6.9 4.6c2.1 0 3.6 1.1 5.1 3 1.5-1.9 3-3 5.1-3 3.6 0 5.6 3.6 4.3 6.6-2 4.6-9.4 9.1-9.4 9.1z"/>',
    comment: '<path d="M20.6 12a8.6 8.6 0 0 1-12.4 7.7L3.4 21l1.4-4.5A8.6 8.6 0 1 1 20.6 12z"/>',
    send: '<path d="M21.4 3 10.6 13.8M21.4 3 14.6 21l-4-7.2-7.2-4L21.4 3z"/>',
    save: '<path d="M18.6 20.8 12 15.6l-6.6 5.2V4.6c0-.8.7-1.4 1.4-1.4h10.4c.8 0 1.4.6 1.4 1.4z"/>',
    more: '<circle cx="5.5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="18.5" cy="12" r="1.4"/>',
    prev: '<path d="m14.5 6-6 6 6 6"/>',
    next: '<path d="m9.5 6 6 6-6 6"/>',
  };
  const svg = (name, cls) => `<svg class="ig-i${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" aria-hidden="true">${IC[name]}</svg>`;
  const idx = new Map();     // 글 번호 → 지금 보고 있는 사진 번호(다시 그려도 그대로)
  const opened = new Set();  // 캡션 '더 보기'를 펼친 글
  let swipe = null, swiped = 0, tap = null;

  // ── 좋아요 ──
  const meId = () => (api.me() ? api.me().id : 0);
  function likeOf(p) {
    const v = (p && p.ext && p.ext.insta) || {};
    const by = Array.isArray(v.by) ? v.by.map(Number) : [];
    return { by, n: v.n ? String(v.n) : '', mine: by.indexOf(meId()) >= 0 };
  }
  const likeText = l => (l.n ? `좋아요 ${l.n}개` : l.by.length ? `좋아요 ${l.by.length.toLocaleString('ko-KR')}개` : '');
  const isTemp = p => !p || p.pending || !(p.id > 0);

  // ── 작은 조각 ──
  const who = (p, cls) => {
    const u = api.persona(p.userId, p.au);
    return `<button type="button" class="ig-name${cls ? ' ' + cls : ''}" data-ig="profile" data-uid="${u.id}" data-au="${p.au || 0}">${esc(u.displayName)}</button>`;
  };
  const avatarBtn = (p, size) => {
    const u = api.persona(p.userId, p.au);
    return `<button type="button" class="ig-av" data-ig="profile" data-uid="${u.id}" data-au="${p.au || 0}" aria-label="${esc(u.displayName)} 프로필">${api.avatarHTML(u.id, p.au, size || 'sm')}</button>`;
  };
  const when = (ts, cls) => `<time class="${cls || 'ig-when'}" data-ts="${ts}" title="${esc(api.fullTime(ts))}">${esc(api.relTime(ts))}</time>`;
  const heartBtn = (p, small) => {
    const l = likeOf(p);
    return `<button type="button" class="ig-heart${small ? ' sm' : ''}" data-ig="like" data-id="${p.id}" aria-pressed="${l.mine}" aria-label="${l.mine ? '좋아요 취소' : '좋아요'}"${isTemp(p) ? ' disabled' : ''}>${svg('heart')}</button>`;
  };
  const badges = p => [p.editedAt ? '수정됨' : '', p.pub ? '공개' : '', p.imported ? '마스토돈에서 가져옴' : ''].filter(Boolean);
  const isLong = t => t.length > 140 || (t.match(/\n/g) || []).length > 2;

  /** 캡션·댓글 글: 내용 경고가 있으면 경고만 보이고 [펼치기]로 */
  function textPart(p, body, cw) {
    if (!cw) return body.trim() ? `<span class="ig-text">${api.renderText(body)}</span>` : '';
    const open = api.cwOpen(p.id);
    return `<span class="ig-cwline"><span class="ig-cwtag">CW</span>${esc(cw)}</span>` +
      `<button type="button" class="ig-cwtoggle" data-ig="cw" data-id="${p.id}" aria-expanded="${open}">${open ? '접기' : '펼치기'}</button>` +
      (body.trim() ? `<span class="ig-text ig-cwbody"${open ? '' : ' hidden'}>${api.renderText(body)}</span>` : '');
  }

  // ── 사진 넘기기 ──
  function mediaHTML(p, cw) {
    const list = (p.media || []).slice(0, 4);
    if (!list.length) return '';
    const n = list.length;
    const m0 = list[0];
    const ar = m0.w && m0.h ? Math.max(0.8, Math.min(1.91, m0.w / m0.h)) : 1;
    const i = Math.min(idx.get(p.id) || 0, n - 1);
    const cover = cw && !api.cwOpen(p.id);
    return `<div class="ig-media${cover ? ' is-cw' : ''}" data-id="${p.id}" data-n="${n}" style="--ar:${ar.toFixed(3)};--i:${i}">
      <div class="ig-track">${list.map((m, k) => `<button type="button" class="ig-slide" data-ig="media" data-id="${p.id}" data-i="${k}" aria-label="이미지 ${n > 1 ? `${k + 1}/${n} ` : ''}크게 보기(두 번 누르면 좋아요)"${k === i ? '' : ' tabindex="-1"'}>` +
        `<img src="${esc(api.thumbUrl(m))}" data-full="${esc(api.mediaUrl(m))}" alt="${esc(m.a || '')}" loading="lazy" decoding="async" referrerpolicy="no-referrer" draggable="false"></button>`).join('')}</div>
      ${n > 1 ? `<span class="ig-count" aria-hidden="true">${i + 1}/${n}</span>
        <button type="button" class="ig-nav prev" data-ig="step" data-d="-1" data-id="${p.id}" aria-label="이전 이미지"${i ? '' : ' hidden'}>${svg('prev')}</button>
        <button type="button" class="ig-nav next" data-ig="step" data-d="1" data-id="${p.id}" aria-label="다음 이미지"${i < n - 1 ? '' : ' hidden'}>${svg('next')}</button>` : ''}
      ${cover ? `<div class="ig-cover"><p><b>민감한 내용</b><span>${esc(cw)}</span></p><button type="button" class="ig-cover-btn" data-ig="cw" data-id="${p.id}">사진 보기</button></div>` : ''}
      <span class="ig-burst" aria-hidden="true">${svg('heart')}</span>
    </div>${n > 1 ? `<div class="ig-dots" data-id="${p.id}" aria-hidden="true">${list.map((m, k) => `<i${k === i ? ' class="on"' : ''}></i>`).join('')}</div>` : ''}`;
  }
  function showSlide(id, i) {
    document.querySelectorAll(`.ig-media[data-id="${id}"]`).forEach(box => {
      const n = Number(box.dataset.n) || 1;
      i = Math.max(0, Math.min(n - 1, i));
      box.style.setProperty('--i', i);
      const c = box.querySelector('.ig-count');
      if (c) c.textContent = `${i + 1}/${n}`;
      const pv = box.querySelector('.ig-nav.prev'), nx = box.querySelector('.ig-nav.next');
      if (pv) pv.hidden = i === 0;
      if (nx) nx.hidden = i === n - 1;
      box.querySelectorAll('.ig-slide').forEach((s, k) => { if (k === i) s.removeAttribute('tabindex'); else s.setAttribute('tabindex', '-1'); });
      const dots = box.parentElement && box.parentElement.querySelector(`.ig-dots[data-id="${id}"]`);
      if (dots) dots.querySelectorAll('i').forEach((d, k) => d.classList.toggle('on', k === i));
    });
    idx.set(id, i);
  }
  const step = (id, d) => showSlide(id, (idx.get(id) || 0) + d);

  // ── 게시물(첫 글) 카드 ──
  function postCard(p, opt) {
    const sp = api.splitCw(p);
    const l = likeOf(p);
    const media = mediaHTML(p, sp.cw);
    const lt = likeText(l);
    // 사진이 있는 글의 경고는 사진을 덮고, 캡션 글은 펼치면 함께 보임. 사진 없는 글은 캡션에 경고
    const cap = media && sp.cw
      ? `<span class="ig-cwline"><span class="ig-cwtag">CW</span>${esc(sp.cw)}</span>` +
        (sp.body.trim() ? `<span class="ig-text ig-cwbody"${api.cwOpen(p.id) ? '' : ' hidden'}>${api.renderText(sp.body)}</span>` : '')
      : textPart(p, sp.body, sp.cw);
    const long = !opt.full && !sp.cw && isLong(sp.body) && !opened.has(p.id);
    // 사진 없는 글: 글을 머리 바로 아래 본문으로(캡션처럼 이름을 앞에 붙이지 않음)
    const body = !media && cap ? `<div class="ig-body${long ? ' is-clamp' : ''}">${cap}</div>${long ? `<button type="button" class="ig-morecap" data-ig="morecap" data-id="${p.id}">더 보기</button>` : ''}` : '';
    const n = opt.full ? 0 : api.threadCount(p.id);
    const extra = badges(p);
    return `<div class="ig-post${opt.full ? ' is-full' : ''}" data-post-id="${p.id}">
      <header class="ig-head">${avatarBtn(p)}
        <div class="ig-who">${who(p)}${opt.showAu ? ` <span class="ig-au">${esc(api.auName(p.au))}</span>` : ''}</div>
        ${when(p.createdAt)}
        <button type="button" class="ig-more" data-ig="more" data-id="${p.id}" aria-label="게시물 메뉴">${svg('more')}</button>
      </header>
      ${media}${body}
      <div class="ig-bar">${heartBtn(p)}
        <button type="button" class="ig-btn" data-ig="comment" data-id="${p.id}" aria-label="댓글 달기">${svg('comment')}</button>
        <button type="button" class="ig-btn" data-ig="share" data-id="${p.id}" aria-label="공유">${svg('send')}</button>
        <span class="ig-gap"></span>
        <button type="button" class="ig-btn ig-save" data-ig="bookmark" data-id="${p.id}" aria-pressed="${api.isBookmarked(p.id)}" aria-label="북마크">${svg('save')}</button>
      </div>
      ${lt ? `<button type="button" class="ig-likes" data-ig="likers" data-id="${p.id}">${esc(lt)}</button>` : ''}
      ${media && cap ? `<div class="ig-cap${long ? ' is-clamp' : ''}">${who(p)} ${cap}</div>${long ? `<button type="button" class="ig-morecap" data-ig="morecap" data-id="${p.id}">더 보기</button>` : ''}` : ''}
      ${n ? `<button type="button" class="ig-allc" data-ig="thread" data-id="${p.id}">댓글 ${n.toLocaleString('ko-KR')}개 모두 보기</button>` : ''}
      ${extra.length ? `<p class="ig-flags">${extra.map(esc).join(' · ')}</p>` : ''}
    </div>`;
  }

  // ── 댓글 ──
  function commentHTML(p, o) {
    if (p.deleted) return `<div class="ig-c is-deleted" data-post-id="${p.id}"><p class="ig-gone">삭제된 댓글입니다.</p></div>`;
    const sp = api.splitCw(p);
    const l = likeOf(p);
    const lt = likeText(l);
    const at = o.parent ? `<button type="button" class="ig-at" data-ig="jump" data-id="${o.parent.id}">@${esc(api.persona(o.parent.userId, o.parent.au).displayName)}</button> ` : '';
    const pics = (p.media || []).slice(0, 4);
    const cls = ['ig-c'];
    if (o.target) cls.push('is-target');
    if (o.focus) cls.push('is-focus');
    if (p.pending) cls.push('is-pending');
    const meta = [];
    if (p.pending) meta.push('<span>게시 중…</span>');
    else {
      meta.push(when(p.createdAt, 'ig-cwhen'));
      if (lt) meta.push(`<button type="button" class="ig-link" data-ig="likers" data-id="${p.id}">${esc(lt)}</button>`);
      meta.push(`<button type="button" class="ig-link" data-ig="reply" data-id="${p.id}">답글 달기</button>`);
      if (o.feed) meta.push(`<button type="button" class="ig-link" data-ig="thread" data-id="${p.id}">게시물 보기</button>`);
      badges(p).forEach(b => meta.push(`<span>${esc(b)}</span>`));
      if (api.isMine(p)) meta.push(`<button type="button" class="ig-link" data-ig="edit" data-id="${p.id}">수정</button>`);
      if (api.canDelete(p)) meta.push(`<button type="button" class="ig-link" data-ig="delete" data-id="${p.id}">삭제</button>`);
    }
    return `<div class="${cls.join(' ')}" data-post-id="${p.id}">${avatarBtn(p, o.sub ? 'xs' : 'sm')}
      <div class="ig-cbody">
        <p class="ig-ctext">${who(p)} ${at}${textPart(p, sp.body, sp.cw)}</p>
        ${pics.length ? `<div class="ig-cpics"${sp.cw && !api.cwOpen(p.id) ? ' hidden' : ''}>${pics.map((m, k) => `<button type="button" class="ig-cpic" data-ig="media" data-id="${p.id}" data-i="${k}" aria-label="이미지 크게 보기"><img src="${esc(api.thumbUrl(m))}" data-full="${esc(api.mediaUrl(m))}" alt="${esc(m.a || '')}" loading="lazy" decoding="async" referrerpolicy="no-referrer"></button>`).join('')}</div>` : ''}
        <div class="ig-cmeta">${meta.join('')}</div>
      </div>
      ${p.pending ? '' : heartBtn(p, true)}
    </div>`;
  }

  /** 타래: 게시물 + 댓글(첫 글에 단 답글) + 그 아래 답글 */
  function threadHTML(posts, info) {
    const root = posts.find(p => p.id === info.rootId) || posts[0];
    const byId = new Map(posts.map(p => [p.id, p]));
    const topOf = p => {
      let cur = p, guard = 0;
      while (cur.replyToId && cur.replyToId !== root.id && byId.has(cur.replyToId) && guard++ < 1000) cur = byId.get(cur.replyToId);
      return cur;
    };
    const tops = [], subs = new Map();
    posts.forEach(p => {
      if (p === root) return;
      const t = topOf(p);
      if (t === p) tops.push(p);
      else { if (!subs.has(t.id)) subs.set(t.id, []); subs.get(t.id).push(p); }
    });
    const live = posts.filter(p => p !== root && !p.deleted && !p.pending).length;
    const head = root.deleted
      ? '<div class="ig-post is-gone"><p class="ig-gone">삭제된 게시물입니다.</p></div>'
      : postCard(root, { full: true });
    const one = (p, o) => commentHTML(p, Object.assign({ target: p.id === info.replyTo, focus: p.id === info.focusId && p.id !== root.id }, o));
    return `<div class="ig-thread">${head}
      <section class="ig-cs" aria-label="댓글">
        <h3 class="ig-cs-h">${live ? `댓글 ${live.toLocaleString('ko-KR')}개` : '아직 댓글이 없습니다.'}</h3>
        ${tops.map(t => `<div class="ig-cgroup">${one(t, {})}${(subs.get(t.id) || []).length
          ? `<div class="ig-sub">${subs.get(t.id).map(s => one(s, { sub: true, parent: byId.get(s.replyToId) })).join('')}</div>` : ''}</div>`).join('')}
      </section>
    </div>`;
  }

  // ── 창 ──
  function postMenu(id) {
    const p = api.post(id);
    if (!p) return;
    const inThread = !!document.querySelector(`#thread-list [data-post-id="${id}"]`);
    const items = [
      inThread ? null : ['thread', '게시물로 이동'],
      ['share', '공유'],
      ['bookmark', api.isBookmarked(id) ? '북마크 해제' : '북마크'],
      api.isMine(p) ? ['count', '좋아요 수 정하기'] : null,
      api.isMine(p) ? ['edit', '수정'] : null,
      api.canDelete(p) ? ['delete', '삭제'] : null,
    ].filter(Boolean);
    api.openModal(`${api.modalHead('게시물')}<div class="ig-menu">${items.map(([k, t]) =>
      `<button type="button" data-m="${k}"${k === 'delete' ? ' class="danger"' : ''}>${esc(t)}</button>`).join('')}</div>`, box => {
      box.addEventListener('click', e => {
        const b = e.target.closest('[data-m]');
        if (!b) return;
        const m = b.dataset.m;
        if (m === 'bookmark') { api.closeModal(); toggleSave(id); return; }
        if (m === 'count') { setCount(id); return; }
        api.postAction(m, id);
      });
    });
  }
  function likers(id) {
    const p = api.post(id);
    if (!p) return;
    const l = likeOf(p);
    const people = l.by.map(uid => api.persona(uid, p.au)).filter(u => u && u.displayName);
    api.openModal(`${api.modalHead('좋아요')}<div class="ig-likers">
      ${l.n ? `<p class="ig-note">게시물에는 글쓴이가 정한 ‘좋아요 ${esc(l.n)}개’로 보입니다.</p>` : ''}
      ${people.length ? `<ul>${people.map(u => `<li><button type="button" class="ig-liker" data-uid="${u.id}">${api.avatarHTML(u.id, p.au, 'sm')} <b>${esc(u.displayName)}</b> <small>@${esc(u.handle)}</small></button></li>`).join('')}</ul>`
        : '<p class="ig-note">아직 하트를 누른 멤버가 없습니다.</p>'}
    </div>`, box => {
      box.addEventListener('click', e => {
        const b = e.target.closest('.ig-liker');
        if (b) { api.closeModal(); api.openProfile(Number(b.dataset.uid), p.au); }
      });
    });
  }
  function setCount(id) {
    const p = api.post(id);
    if (!p) return;
    const l = likeOf(p);
    api.openModal(`${api.modalHead('좋아요 수 정하기')}<form class="ig-count-form" novalidate>
      <label>보여 줄 좋아요 수<input name="n" maxlength="14" inputmode="decimal" autocomplete="off" value="${esc(l.n)}" placeholder="예: 1.2만"></label>
      <p class="ig-note">숫자와 천·만·억, K·M·B를 쓸 수 있습니다. 비워 두면 멤버가 실제로 누른 수를 보여 줍니다.</p>
      <p class="ig-err" role="alert"></p>
      <div class="ig-row"><button type="submit" class="btn btn-primary">저장</button><button type="button" class="btn" data-ig-close>취소</button></div>
    </form>`, box => {
      const form = box.querySelector('form');
      const input = form.elements.n;
      input.focus();
      input.select();
      box.querySelector('[data-ig-close]').addEventListener('click', () => api.closeModal());
      form.addEventListener('submit', async e => {
        e.preventDefault();
        const btn = form.querySelector('[type=submit]');
        btn.disabled = true;
        try {
          const r = await api.call('setCount', id, input.value);
          api.applyPost(r);
          api.closeModal();
          api.toast(r.ext.insta.n ? `좋아요 수를 ${r.ext.insta.n}개로 보여 줍니다.` : '멤버가 누른 좋아요 수를 보여 줍니다.');
        } catch (ex) {
          form.querySelector('.ig-err').textContent = api.errMsg(ex);
          btn.disabled = false;
        }
      });
    });
  }

  // ── 하는 일 ──
  const pending = new Map(); // 하트를 누른 뒤 서버 답을 기다리는 글
  function paintLike(id, mine, l) {
    const lt = likeText(l);
    document.querySelectorAll(`[data-ig="like"][data-id="${id}"]`).forEach(b => {
      b.setAttribute('aria-pressed', String(mine));
      b.setAttribute('aria-label', mine ? '좋아요 취소' : '좋아요');
    });
    // 게시물 아래 '좋아요 n개' 줄은 바로 고쳐 둡니다(서버 답이 오면 다시 그려짐)
    document.querySelectorAll(`.ig-post[data-post-id="${id}"] > .ig-likes`).forEach(el => { el.textContent = lt; el.hidden = !lt; });
  }
  async function like(id, on, burst) {
    const p = api.post(id);
    if (!p || isTemp(p) || pending.has(id)) return;
    const l = likeOf(p);
    if (l.mine === on) { if (burst) pop(burst); return; }
    const guess = { by: on ? l.by.concat([meId()]) : l.by.filter(x => x !== meId()), n: l.n };
    paintLike(id, on, guess);
    if (burst) pop(burst);
    const t0 = Date.now();
    pending.set(id, true);
    try {
      const r = await api.call('like', id, on);
      // 하트 애니메이션이 끝난 뒤 다시 그림
      setTimeout(() => api.applyPost(r), Math.max(0, (burst ? 700 : 0) - (Date.now() - t0)));
    } catch (e) {
      paintLike(id, l.mine, l);
      api.toast(api.errMsg(e));
    } finally { pending.delete(id); }
  }
  function pop(media) {
    const b = media.querySelector('.ig-burst');
    if (!b) return;
    b.classList.remove('go');
    void b.offsetWidth;
    b.classList.add('go');
  }
  async function toggleSave(id) {
    const on = await api.bookmark(id);
    document.querySelectorAll(`[data-ig="bookmark"][data-id="${id}"]`).forEach(b => b.setAttribute('aria-pressed', String(on)));
  }
  function toggleCw(id, btn) {
    const open = !api.cwOpen(id);
    api.setCwOpen(id, open);
    const scope = btn.closest('.ig-post, .ig-c');
    if (!scope) return;
    scope.querySelectorAll('.ig-cwbody, .ig-cpics').forEach(x => { x.hidden = !open; });
    scope.querySelectorAll('[data-ig="cw"].ig-cwtoggle').forEach(b => { b.setAttribute('aria-expanded', String(open)); b.textContent = open ? '접기' : '펼치기'; });
    const media = scope.querySelector('.ig-media');
    if (media && open) { media.classList.remove('is-cw'); const c = media.querySelector('.ig-cover'); if (c) c.remove(); }
  }

  document.addEventListener('click', e => {
    const b = e.target.closest('[data-ig]');
    if (!b || !b.closest('.skin-insta, #thread-list[data-skin="insta"]')) return;
    const id = Number(b.dataset.id) || 0;
    switch (b.dataset.ig) {
      case 'profile': api.openProfile(Number(b.dataset.uid), Number(b.dataset.au) || 0); break;
      case 'like': like(id, b.getAttribute('aria-pressed') !== 'true'); break;
      // 타래에서는 입력칸으로(게시물에 댓글), 타임라인에서는 게시물(타래)을 엶
      case 'comment': api.postAction(b.closest('#thread-list') ? 'reply' : 'thread', id); break;
      case 'reply': api.postAction('reply', id); break;
      case 'thread': api.postAction('thread', id); break;
      case 'share': api.postAction('share', id); break;
      case 'edit': api.postAction('edit', id); break;
      case 'delete': api.postAction('delete', id); break;
      case 'jump': api.postAction('jump', id); break;
      case 'bookmark': toggleSave(id); break;
      case 'more': postMenu(id); break;
      case 'likers': likers(id); break;
      case 'cw': toggleCw(id, b); break;
      case 'step': step(id, Number(b.dataset.d) || 0); break;
      case 'morecap': {
        opened.add(id);
        const cap = b.previousElementSibling;
        if (cap) cap.classList.remove('is-clamp');
        b.remove();
        break;
      }
      case 'media': {
        if (Date.now() - swiped < 400) break; // 옆으로 민 것은 누른 것이 아님
        const media = b.closest('.ig-media');
        // 두 번 누르면 좋아요, 한 번이면 크게 보기
        if (tap && tap.id === id && Date.now() - tap.at < 300) {
          clearTimeout(tap.timer);
          tap = null;
          if (media) like(id, true, media);
          break;
        }
        if (!media) { api.openMedia(id, Number(b.dataset.i) || 0); break; }
        if (tap) clearTimeout(tap.timer);
        const i = Number(b.dataset.i) || 0;
        tap = { id, at: Date.now(), timer: setTimeout(() => { tap = null; api.openMedia(id, i); }, 300) };
        break;
      }
      default:
    }
  });
  // 휴대폰: 사진을 옆으로 밀어 넘기기
  document.addEventListener('pointerdown', e => {
    const m = e.target.closest && e.target.closest('.skin-insta .ig-media, #thread-list[data-skin="insta"] .ig-media');
    swipe = m && Number(m.dataset.n) > 1 ? { m, x: e.clientX, y: e.clientY } : null;
  });
  document.addEventListener('pointerup', e => {
    if (!swipe) return;
    const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) { swiped = Date.now(); step(Number(swipe.m.dataset.id), dx < 0 ? 1 : -1); }
    swipe = null;
  });
  document.addEventListener('pointercancel', () => { swipe = null; });

  return {
    skins: [{
      id: 'feed',
      name: '인스타그램 형식',
      desc: '글을 사진 카드로, 타래를 게시물과 댓글로 표시합니다. 하트로 좋아요를 누를 수 있습니다.',
      // 고른 댓글이 없으면 게시물(첫 글)에 댓글로
      replyTo: 'root',
      composer: { placeholder: '댓글 달기…', submit: '게시' },
      card(p, info) {
        if (!p.replyToId) return { html: postCard(p, { showAu: info.showAu }), cls: 'ig-root' };
        const root = api.post(p.rootId);
        const ru = root && !root.deleted ? api.persona(root.userId, root.au) : null;
        return {
          cls: 'ig-reply' + (p.replyToId !== p.rootId ? ' ig-nested' : ''),
          html: `<p class="ig-ctx">${ru ? `<b>${esc(ru.displayName)}</b> 님의 게시물에 단 댓글` : '게시물에 단 댓글'}</p>` +
            commentHTML(p, { feed: true, parent: null }),
        };
      },
      thread: (posts, info) => threadHTML(posts, info),
    }],
  };
});
