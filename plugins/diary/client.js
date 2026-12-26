// 일기장 플러그인(화면)
// [기타 기능]의 '일기장', 또는 구분 화면의 구분 칸에서 엽니다. 이름과 사진은 쓴 사람의 구분별 프로필입니다.
// 목록(list)과 읽기(read) 두 화면이고, 쓰기는 창에서 합니다. 쓰던 내용은 저장할 때까지 이 기기에 남습니다.
// 장소가 있는 일기는 장소 보기 플러그인의 지도에도 올라갑니다(extends.places).

lychee.plugin('diary', api => {
  const esc = api.esc;
  const BODY_MAX = 10000, LINKS = 5;
  const st = { au: 0, items: [], who: 'all', order: api.local.get('order') === 'story' ? 'story' : 'new' };
  const svg = (cls, d) => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const LOCK_D = '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V8a4 4 0 018 0v2.5"/>';
  const PIN = svg('diary-ico', '<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0113 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>');
  const LOCK = svg('diary-ico', LOCK_D);
  const BOOK = svg('diary-ico', '<path d="M6 3.5h11.5v17H6a1.5 1.5 0 01-1.5-1.5V5A1.5 1.5 0 016 3.5z"/><path d="M8.5 3.5v17M11.5 8h3.5"/>');
  const MODES = { open: '공개', pw: '비밀번호', secret: '비공개' };
  const meId = () => (api.me() || {}).id;
  const nameOf = d => api.persona(d.uid, d.au).displayName;
  const whenOf = d => (d.year == null ? '' : `${d.era ? d.era + ' ' : ''}${d.year}년${d.month ? ` ${d.month}월` : ''}${d.month && d.day ? ` ${d.day}일` : ''}`);
  const modeTag = d => (d.mode === 'open' ? '' : `<span class="diary-tag">${LOCK}${MODES[d.mode]}</span>`);
  const timeTag = ts => `<time data-ts="${Number(ts)}" title="${esc(api.fullTime(ts))}">${esc(api.relTime(ts))}</time>`;

  // ── 목록 ──
  function sorted() {
    const list = st.items.filter(d => st.who === 'all' || d.uid === Number(st.who));
    if (st.order === 'new') return list.sort((a, b) => b.at - a.at);
    // 작중 날짜 순: 날짜가 없는 일기는 뒤에
    return list.sort((a, b) => ((a.year == null) - (b.year == null)) || ((a.year || 0) - (b.year || 0)) || (a.month - b.month) || (a.day - b.day) || (a.at - b.at));
  }
  const cardHTML = d => `<button type="button" class="diary-card" data-read="${esc(d.id)}">
      <span class="diary-by">${api.avatarHTML(d.uid, d.au, 'xs')}<b>${esc(nameOf(d))}</b>${modeTag(d)}${timeTag(d.at)}</span>
      ${whenOf(d) ? `<span class="diary-when">${esc(whenOf(d))}</span>` : ''}
      <span class="diary-title">${esc(d.title)}</span>
      ${d.locked ? '<span class="diary-excerpt is-locked">비밀번호를 입력하면 볼 수 있습니다.</span>' : `<span class="diary-excerpt">${esc(d.excerpt)}</span>`}
      ${d.place ? `<span class="diary-place">${PIN}${esc(d.place)}</span>` : ''}
    </button>`;
  async function renderList(box, params) {
    const aus = api.aus();
    let au = params.au != null ? params.au : Number(api.local.get('au')) || 0;
    if (au && !aus.some(a => a.id === au)) au = 0;
    if (au !== st.au) st.who = 'all';
    st.au = au;
    api.local.set('au', au);
    st.items = (await api.call('list', au)).items;
    drawList(box, aus);
  }
  function drawList(box, aus) {
    const list = sorted();
    const chip = (v, label) => `<button type="button" class="au-chip" data-who="${v}" aria-pressed="${String(st.who) === String(v)}">${label}</button>`;
    box.innerHTML = `<div class="diary-page">
      <div class="diary-head">
        <label class="diary-au">구분 <select>${[{ id: 0, name: api.auName(0) }].concat(aus).map(a =>
          `<option value="${a.id}"${a.id === st.au ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
        <div class="seg seg-sm" role="group" aria-label="정렬">
          <button type="button" data-order="new" aria-pressed="${st.order === 'new'}">최신 순</button>
          <button type="button" data-order="story" aria-pressed="${st.order === 'story'}">작중 날짜 순</button></div>
        <button type="button" class="btn btn-primary diary-add">일기 쓰기</button>
      </div>
      <div class="diary-filters" role="group" aria-label="쓴 사람으로 거르기">${chip('all', '전체')}${api.members().map(m =>
        chip(m.id, `${api.avatarHTML(m.id, st.au, 'xs')}${esc(api.persona(m.id, st.au).displayName)}`)).join('')}</div>
      ${list.length ? `<div class="diary-list">${list.map(cardHTML).join('')}</div>` : api.emptyHTML(st.items.length ? '이 조건에 맞는 일기가 없습니다.' : '아직 일기가 없습니다.', st.items.length ? '' : '[일기 쓰기]로 추가합니다.')}
    </div>`;
    box.querySelector('.diary-au select').addEventListener('change', e => api.go('list', { au: Number(e.target.value) }, { replace: true }));
    box.querySelectorAll('[data-order]').forEach(b => b.addEventListener('click', () => { st.order = b.dataset.order; api.local.set('order', st.order); drawList(box, aus); }));
    box.querySelectorAll('[data-who]').forEach(b => b.addEventListener('click', () => { st.who = b.dataset.who; drawList(box, aus); }));
    box.querySelectorAll('[data-read]').forEach(b => b.addEventListener('click', () => api.go('read', { au: st.au, id: b.dataset.read })));
    box.querySelector('.diary-add').addEventListener('click', () => openEdit(null, st.au));
  }

  // ── 읽기 ──
  async function renderRead(box, params) {
    const d = await api.call('read', params.au || 0, params.id);
    if (d.locked) drawLocked(box, d); else drawRead(box, d);
  }
  const headHTML = d => `<header class="diary-top">
      ${whenOf(d) ? `<p class="diary-when">${esc(whenOf(d))}</p>` : ''}
      <h2>${esc(d.title)}</h2>
      <p class="diary-by">${api.avatarHTML(d.uid, d.au, 'xs')}<b>${esc(nameOf(d))}</b>${d.au ? `<span>${esc(api.auName(d.au))}</span>` : ''}${modeTag(d)}${timeTag(d.at)}${d.editedAt ? '<span>수정됨</span>' : ''}</p>
    </header>`;
  const backHTML = '<button type="button" class="link-btn diary-back" data-x="list">일기 목록</button>';
  const bindBack = (box, d) => box.querySelector('[data-x="list"]').addEventListener('click', () => api.go('list', { au: d.au }));
  function drawLocked(box, d) {
    box.innerHTML = `<div class="diary-page">${backHTML}<article class="diary-paper is-locked">${headHTML(d)}
      <form class="diary-lock" novalidate>
        ${svg('diary-lock-ico', LOCK_D)}
        <p>비밀번호로 잠긴 일기입니다.</p>
        ${d.hint ? `<p class="diary-hint">힌트: ${esc(d.hint)}</p>` : ''}
        <div class="diary-lock-row"><input name="pw" type="text" maxlength="40" aria-label="비밀번호" autocomplete="off" autocapitalize="off" spellcheck="false"><button type="submit" class="btn btn-primary">열기</button></div>
        <p class="form-err" role="alert"></p>
      </form></article></div>`;
    bindBack(box, d);
    const f = box.querySelector('form');
    // 입력하는 동안에는 다른 일기가 바뀌어도 다시 그리지 않음
    f.elements.pw.addEventListener('input', () => f.toggleAttribute('data-pl-busy', !!f.elements.pw.value));
    f.addEventListener('submit', async e => {
      e.preventDefault();
      const err = f.querySelector('.form-err'), btn = f.querySelector('[type=submit]');
      err.textContent = '';
      btn.disabled = true;
      try { drawRead(box, await api.call('unlock', d.au, d.id, f.elements.pw.value)); }
      catch (ex) { err.textContent = api.errMsg(ex); f.elements.pw.select(); } finally { btn.disabled = false; }
    });
  }
  function drawRead(box, d) {
    const place = d.place || d.postPlace;
    box.innerHTML = `<div class="diary-page">${backHTML}<article class="diary-paper">${headHTML(d)}
      ${place ? `<p class="diary-place">${PIN}${esc(place)}</p>` : ''}
      <div class="diary-body">${api.renderText(d.body)}</div>
      ${d.posts.length ? `<section class="diary-posts"><h3>관련 글</h3>${d.posts.map(p => (p.gone ? '<p class="diary-gone">삭제되었거나 볼 수 없는 글</p>'
        : `<button type="button" data-post="${Number(p.id)}">${esc(p.text || '(본문 없는 글)')}</button>`)).join('')}</section>` : ''}
      ${d.uid === meId() ? '<footer class="diary-foot"><button type="button" class="link-btn" data-x="edit">수정</button><button type="button" class="link-btn danger" data-x="del">삭제</button></footer>' : ''}
    </article></div>`;
    bindBack(box, d);
    box.querySelectorAll('[data-post]').forEach(b => b.addEventListener('click', () => api.openPost(Number(b.dataset.post))));
    if (d.uid !== meId()) return;
    box.querySelector('[data-x="edit"]').addEventListener('click', () => openEdit(d, d.au));
    box.querySelector('[data-x="del"]').addEventListener('click', async () => {
      if (!(await api.confirm(`‘${d.title}’ 일기를 삭제할까요?`, '삭제'))) return;
      try { await api.call('remove', d.au, d.id); api.toast('일기를 삭제했습니다.'); api.go('list', { au: d.au }, { replace: true }); } catch (ex) { api.toast(api.errMsg(ex)); }
    });
  }

  // ── 쓰기 ──
  /** '123', '#/post/123', 'https://…/#/post/123' → 123. 알 수 없으면 0 */
  function postIdOf(v) {
    const m = v.match(/^(\d{1,9})$/) || v.match(/#\/post\/(\d{1,9})\/?$/) || v.match(/[?&]post=(\d{1,9})/);
    return m ? Number(m[1]) : 0;
  }
  const FIELDS = ['au', 'title', 'body', 'era', 'year', 'month', 'day', 'place', 'posts', 'mode', 'pw', 'hint'];
  function openEdit(old, au) {
    const draftKey = 'draft.' + (old ? old.id : 'new');
    const base = old ? Object.assign({}, old, { year: old.year == null ? '' : old.year, posts: old.posts.map(p => p.id).join('\n') })
      : { au, title: '', body: '', era: api.local.get('era.' + au) || '', year: '', month: 0, day: 0, place: '', posts: '', mode: 'open', pw: '', hint: '' };
    const draft = api.local.get(draftKey);
    const d = Object.assign({}, base, draft || {});
    const aus = [{ id: 0, name: api.auName(0) }].concat(api.aus());
    if (!aus.some(a => a.id === Number(d.au))) d.au = au;
    const opts = (n, unit, v) => Array.from({ length: n + 1 }, (_, i) => `<option value="${i}"${Number(v) === i ? ' selected' : ''}>${i ? i + unit : '없음'}</option>`).join('');
    api.openModal(api.modalHead(old ? '일기 수정' : '일기 쓰기') + `<form class="stack diary-form" novalidate>
      ${draft ? '<p class="hint-line">저장하지 않은 내용을 불러왔습니다. <button type="button" class="link-btn" data-x="reset">지우기</button></p>' : ''}
      <div class="diary-writer"><span class="diary-by" data-who-box></span>${old ? `<input type="hidden" name="au" value="${Number(d.au)}">`
        : `<label class="diary-au">구분 <select name="au">${aus.map(a => `<option value="${a.id}"${a.id === Number(d.au) ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>`}</div>
      <label>제목 <input name="title" maxlength="60" value="${esc(d.title)}"></label>
      <label>본문 <small>10,000자까지. 글처럼 **굵게**, __기울임__을 쓸 수 있습니다</small><textarea class="field" name="body" rows="10" maxlength="${BODY_MAX}">${esc(d.body)}</textarea></label>
      <fieldset class="fs"><legend>작중 날짜 <small>선택</small></legend><div class="diary-date">
        <label>수식어 <input name="era" maxlength="12" value="${esc(d.era)}"></label>
        <label>연도 <input name="year" type="number" inputmode="numeric" step="1" value="${esc(String(d.year))}"></label>
        <label>월 <select name="month">${opts(12, '월', d.month)}</select></label>
        <label>일 <select name="day">${opts(31, '일', d.day)}</select></label></div></fieldset>
      <label>장소 <small>선택. 비우면 관련 글이 있는 타래의 장소를 씁니다</small><input name="place" maxlength="40" value="${esc(d.place)}"></label>
      <label>관련 글 <small>선택. 글의 주소나 번호를 한 줄에 하나씩, ${LINKS}개까지</small><textarea class="field" name="posts" rows="2" spellcheck="false" autocomplete="off">${esc(d.posts)}</textarea></label>
      <fieldset class="fs"><legend>공개 범위</legend><div class="diary-modes">
        ${[['open', '모든 멤버가 봅니다'], ['pw', '비밀번호를 입력한 멤버가 봅니다. 제목과 작중 날짜는 보입니다'], ['secret', '나만 봅니다. 목록에도 표시되지 않습니다']].map(([v, desc]) =>
          `<label class="check"><input type="radio" name="mode" value="${v}"${d.mode === v ? ' checked' : ''}><span>${MODES[v]}<small>${desc}</small></span></label>`).join('')}</div></fieldset>
      <div class="diary-pw">
        <label>비밀번호 <small>40자까지</small><input name="pw" maxlength="40" value="${esc(d.pw || '')}" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
        <label>힌트 <small>선택. 비밀번호 입력 칸 위에 보입니다</small><input name="hint" maxlength="80" value="${esc(d.hint || '')}"></label>
      </div>
      <label class="check diary-notify"><input type="checkbox" name="notify" checked><span>멤버에게 앱 알림 보내기</span></label>
      <p class="form-err" role="alert"></p>
      <div class="row"><button type="submit" class="btn btn-primary">저장</button></div>
    </form>`, m => {
      const f = m.querySelector('form'), el = f.elements;
      const sync = () => {
        const p = { uid: meId(), au: Number(el.au.value) };
        f.querySelector('[data-who-box]').innerHTML = `${api.avatarHTML(p.uid, p.au, 'xs')}<b>${esc(nameOf(p))}</b>`;
        f.querySelector('.diary-pw').hidden = el.mode.value !== 'pw';
        f.querySelector('.diary-notify').hidden = el.mode.value === 'secret' || !!(old && old.mode !== 'secret');
      };
      sync();
      const read = () => Object.fromEntries(FIELDS.map(k => [k, el[k].value]));
      let saved = false;
      const keep = () => { if (!saved) api.local.set(draftKey, read()); };
      f.addEventListener('input', () => { sync(); keep(); });
      f.addEventListener('change', () => { sync(); keep(); });
      const reset = f.querySelector('[data-x="reset"]');
      if (reset) reset.addEventListener('click', () => { api.local.set(draftKey, null); openEdit(old, au); });
      f.addEventListener('submit', async e => {
        e.preventDefault();
        const v = read(), err = f.querySelector('.form-err'), btn = f.querySelector('[type=submit]');
        const fail = (msg, x) => { err.textContent = msg; if (x) x.focus(); };
        err.textContent = '';
        if (!v.title.trim()) return fail('제목을 입력해 주세요.', el.title);
        if (!v.body.trim()) return fail('본문을 입력해 주세요.', el.body);
        if (el.year.validity.badInput) return fail('연도는 숫자로 입력해 주세요.', el.year);
        if (Number(v.month) && v.year === '') return fail('월을 적으려면 연도를 입력해 주세요.', el.year);
        if (Number(v.day) && !Number(v.month)) return fail('일을 적으려면 월도 골라 주세요.', el.month);
        const posts = v.posts.split(/\s+/).filter(Boolean).map(postIdOf);
        if (posts.includes(0)) return fail('관련 글은 글 주소(#/post/번호가 든 주소)나 번호로 넣어 주세요.', el.posts);
        if (v.mode === 'pw' && !v.pw.trim()) return fail('비밀번호를 입력해 주세요.', el.pw);
        btn.disabled = true;
        try {
          const r = await api.call('save', Number(v.au), Object.assign(v, { id: old ? old.id : '', posts, notify: el.notify.checked }));
          saved = true;
          api.local.set(draftKey, null);
          if (r.year != null) api.local.set('era.' + r.au, r.era);
          api.closeModal();
          api.toast(old ? '일기를 수정했습니다.' : '일기를 저장했습니다.');
          api.go('read', { au: r.au, id: r.id }, { replace: !!old });
        } catch (ex) { err.textContent = api.errMsg(ex); } finally { btn.disabled = false; }
      });
    });
  }

  return {
    menu: [{ page: 'list', label: '일기장', icon: 'books', desc: '구분별 프로필로 쓰는 일기' }],
    auLinks: [{ page: 'list', label: '일기장' }],
    pages: {
      list: { title: () => '일기장', render: renderList },
      read: { title: () => '일기', render: renderRead },
    },
    // 관련 글 아래의 일기 표시(볼 수 있는 일기만 서버가 보냄)
    postExtra(post) {
      const list = (post.ext && post.ext.diary) || [];
      return list.length ? `<div class="diary-chips">${list.map(d =>
        `<button type="button" class="diary-chip" data-plugin-act="open" data-diary="${esc(d.id)}" data-au="${Number(d.au)}">${BOOK}<span>${esc(nameOf(d))}의 일기: ${esc(d.title)}</span>${d.mode === 'open' ? '' : LOCK}</button>`).join('')}</div>` : '';
    },
    actions: { open(el) { api.go('read', { au: Number(el.dataset.au), id: el.dataset.diary }); } },
    // 장소 보기 플러그인이 있으면 그 지도에 장소가 있는 일기를 더합니다(없어도 일기장은 그대로 동작)
    extends: {
      places: {
        events: { load: async ({ au }) => (await api.call('placed', au)).map(d => Object.assign(d, { kind: '일기', open: () => api.go('read', { au: d.au, id: d.id }) })) },
      },
    },
  };
});
