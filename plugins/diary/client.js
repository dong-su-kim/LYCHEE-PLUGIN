// 일기장 플러그인(화면)
// [기타 기능]의 '일기장', 또는 구분 화면의 구분 칸에서 엽니다. 이름과 사진은 쓴 사람의 구분별 프로필입니다.
// 목록(list)과 읽기(read) 두 화면이고, 쓰기는 창에서 합니다. 쓰던 내용은 저장할 때까지 이 기기에 남습니다.
// 장소가 있는 일기는 장소 보기 플러그인의 지도에도 올라갑니다(extends.places).

lychee.plugin('diary', api => {
  const esc = api.esc;
  const BODY_MAX = 10000, LINKS = 5;
  const st = { au: 0, items: [], who: 'all', order: api.local.get('order') === 'story' ? 'story' : 'new' };
  const MODES = { open: '공개', pw: '비밀번호', secret: '비공개' };
  const meId = () => (api.me() || {}).id;
  const nameOf = d => api.persona(d.uid, d.au).displayName;
  const whenOf = d => (d.year == null ? '' : `${d.era ? d.era + ' ' : ''}${d.year}년${d.month ? ` ${d.month}월` : ''}${d.month && d.day ? ` ${d.day}일` : ''}`);
  const modeText = d => (d.mode === 'open' ? '' : `<span>${MODES[d.mode]}</span>`);
  const placeOf = d => d.place || d.postPlace || '';

  // ── 글꼴: 구분별 기본 글꼴과 일기마다 고른 글꼴. 글꼴 기능이 없는 예전 리치에서는 고르는 칸이 나오지 않습니다 ──
  const hasFonts = typeof api.fonts === 'function' && typeof api.useFont === 'function';
  /** 지면(또는 쓰기 칸)에 글꼴을 입힙니다. key가 비었거나 제거된 글꼴이면 사이트의 글꼴 그대로 */
  function wearFont(el, key) {
    const css = hasFonts && key && key !== 'site' ? api.useFont(key) : '';
    ['--font-body', '--font-display'].forEach(v => (css ? el.style.setProperty(v, css) : el.style.removeProperty(v)));
  }
  const fontName = key => { const f = key && hasFonts ? api.fonts().find(x => x.key === key) : null; return f ? f.name : '사이트의 본문 글꼴'; };
  const fontOpts = v => {
    const list = api.fonts(), opt = f => `<option value="${esc(f.key)}"${f.key === v ? ' selected' : ''}>${esc(f.name)}</option>`;
    const added = list.filter(f => f.added), base = list.filter(f => !f.added);
    return added.length ? `<optgroup label="추가한 글꼴">${added.map(opt).join('')}</optgroup><optgroup label="기본으로 있는 글꼴">${base.map(opt).join('')}</optgroup>` : base.map(opt).join('');
  };

  // ── 목록: 일기장의 차례처럼, 왼쪽에 날짜 · 오른쪽에 제목. 최신 순은 쓴 달, 작중 날짜 순은 작중 연도로 묶습니다 ──
  function sorted() {
    const list = st.items.filter(d => st.who === 'all' || d.uid === Number(st.who));
    if (st.order === 'new') return list.sort((a, b) => b.at - a.at);
    // 작중 날짜 순: 날짜가 없는 일기는 뒤에
    return list.sort((a, b) => ((a.year == null) - (b.year == null)) || ((a.year || 0) - (b.year || 0)) || (a.month - b.month) || (a.day - b.day) || (a.at - b.at));
  }
  function groupOf(d) {
    if (st.order === 'new') { const t = new Date(d.at); return `${t.getFullYear()}년 ${t.getMonth() + 1}월`; }
    return d.year == null ? '작중 날짜 없음' : `${d.era ? d.era + ' ' : ''}${d.year}년`;
  }
  function dayOf(d) {
    if (st.order === 'new') return new Date(d.at).getDate() + '일';
    return d.month ? `${d.month}월${d.day ? ` ${d.day}일` : ''}` : '';
  }
  /** showDay: 바로 위 일기와 날짜가 같으면 되풀이하지 않음 */
  const rowHTML = (d, showDay) => `<button type="button" class="diary-row" data-read="${esc(d.id)}">
      <span class="diary-day">${showDay ? esc(dayOf(d)) : ''}</span>
      <span class="diary-main">
        <span class="diary-title">${esc(d.title)}</span>
        ${d.locked ? '' : `<span class="diary-excerpt">${esc(d.excerpt)}</span>`}
        <span class="diary-meta"><span>${esc(nameOf(d))}</span>${st.order === 'new' && whenOf(d) ? `<span>${esc(whenOf(d))}</span>` : ''}${d.place ? `<span>${esc(d.place)}</span>` : ''}${d.locked ? '<span>비밀번호로 잠김</span>' : modeText(d)}</span>
      </span>
    </button>`;
  function rowsHTML(list) {
    let html = '', cur = null, day = null;
    list.forEach(d => {
      const g = groupOf(d);
      if (g !== cur) { html += `<h3 class="diary-group">${esc(g)}</h3>`; cur = g; day = null; }
      html += rowHTML(d, dayOf(d) !== day);
      day = dayOf(d);
    });
    return html;
  }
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
    const pick = (name, label, opts, v) => `<select name="${name}" aria-label="${label}">${opts.map(([k, t]) => `<option value="${esc(k)}"${String(k) === String(v) ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
    box.innerHTML = `<div class="diary-page">
      <div class="diary-head">
        ${pick('au', '구분', [[0, api.auName(0)]].concat(aus.map(a => [a.id, a.name])), st.au)}
        ${pick('who', '쓴 사람', [['all', '모두']].concat(api.members().map(m => [m.id, api.persona(m.id, st.au).displayName])), st.who)}
        ${pick('order', '정렬', [['new', '최신 순'], ['story', '작중 날짜 순']], st.order)}
        <button type="button" class="btn btn-primary diary-add">일기 쓰기</button>
      </div>
      ${list.length ? `<div class="diary-list">${rowsHTML(list)}</div>` : api.emptyHTML(st.items.length ? '이 조건에 맞는 일기가 없습니다.' : '아직 일기가 없습니다.', st.items.length ? '' : '[일기 쓰기]로 추가합니다.')}
    </div>`;
    const on = (name, fn) => box.querySelector(`.diary-head [name=${name}]`).addEventListener('change', e => fn(e.target.value));
    on('au', v => api.go('list', { au: Number(v) }, { replace: true }));
    on('who', v => { st.who = v; drawList(box, aus); });
    on('order', v => { st.order = v; api.local.set('order', v); drawList(box, aus); });
    box.querySelectorAll('[data-read]').forEach(b => b.addEventListener('click', () => api.go('read', { au: st.au, id: b.dataset.read })));
    box.querySelector('.diary-add').addEventListener('click', () => openEdit(null, st.au));
  }

  // ── 읽기 ──
  async function renderRead(box, params) {
    const d = await api.call('read', params.au || 0, params.id);
    if (d.locked) drawLocked(box, d); else drawRead(box, d);
  }
  /** 지면 머리: 날짜와 장소를 적는 줄, 그 아래 제목 */
  const headHTML = d => `<header class="diary-top">
      ${whenOf(d) || placeOf(d) ? `<p class="diary-line"><span>${esc(whenOf(d))}</span><span>${esc(placeOf(d))}</span></p>` : ''}
      <h2>${esc(d.title)}</h2>
    </header>`;
  /** 지면 끝: 쓴 사람의 이름. 사이트에 올린 때와 공개 범위는 그 아래 작게 */
  const signHTML = d => `<p class="diary-sign">${api.avatarHTML(d.uid, d.au, 'xs')}<b>${esc(nameOf(d))}</b></p>`;
  const infoHTML = d => `<span class="diary-meta">${d.au ? `<span>${esc(api.auName(d.au))}</span>` : ''}<span>${esc(api.fullTime(d.at))}${d.editedAt ? ' (수정됨)' : ''}</span>${modeText(d)}</span>`;
  const backHTML = '<button type="button" class="link-btn" data-x="list">목록</button>';
  const bindBack = (box, d) => box.querySelector('[data-x="list"]').addEventListener('click', () => api.go('list', { au: d.au }));
  function drawLocked(box, d) {
    box.innerHTML = `<div class="diary-page"><article class="diary-paper is-locked">${headHTML(d)}
      <div class="diary-blank">
        <form class="diary-lock" novalidate>
          <label><span>비밀번호</span><input name="pw" type="text" maxlength="40" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
          <button type="submit">열기</button>
          ${d.hint ? `<p class="diary-hint">힌트: ${esc(d.hint)}</p>` : ''}
          <p class="form-err" role="alert"></p>
        </form>
      </div>
      ${signHTML(d)}
    </article><footer class="diary-foot">${infoHTML(d)}${backHTML}</footer></div>`;
    bindBack(box, d);
    wearFont(box.querySelector('.diary-paper'), d.showFont);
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
    box.innerHTML = `<div class="diary-page"><article class="diary-paper">${headHTML(d)}
      <div class="diary-body">${api.renderText(d.body)}</div>
      ${signHTML(d)}
    </article>
    ${d.posts.length ? `<section class="diary-posts"><h3>관련 글</h3>${d.posts.map(p => (p.gone ? '<p>삭제되었거나 볼 수 없는 글</p>'
      : `<button type="button" data-post="${Number(p.id)}">${esc(p.text || '(본문 없는 글)')}</button>`)).join('')}</section>` : ''}
    <footer class="diary-foot">${infoHTML(d)}${backHTML}${d.uid === meId() ? '<button type="button" class="link-btn" data-x="edit">수정</button><button type="button" class="link-btn danger" data-x="del">삭제</button>' : ''}</footer></div>`;
    bindBack(box, d);
    wearFont(box.querySelector('.diary-paper'), d.showFont);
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
  const FIELDS = ['au', 'title', 'body', 'era', 'year', 'month', 'day', 'place', 'posts', 'mode', 'pw', 'hint'].concat(hasFonts ? ['font'] : []);
  function openEdit(old, au) {
    const draftKey = 'draft.' + (old ? old.id : 'new');
    const base = old ? Object.assign({}, old, { year: old.year == null ? '' : old.year, posts: old.posts.map(p => p.id).join('\n') })
      : { au, title: '', body: '', era: api.local.get('era.' + au) || '', year: '', month: 0, day: 0, place: '', posts: '', mode: 'open', pw: '', hint: '', font: '' };
    const draft = api.local.get(draftKey);
    const d = Object.assign({}, base, draft || {});
    const aus = [{ id: 0, name: api.auName(0) }].concat(api.aus());
    if (!aus.some(a => a.id === Number(d.au))) d.au = au;
    const opts = (n, unit, v) => Array.from({ length: n + 1 }, (_, i) => `<option value="${i}"${Number(v) === i ? ' selected' : ''}>${i ? i + unit : '없음'}</option>`).join('');
    let saved = false, kept = false; // kept: 이 창에서 쓰다가 저장하지 않은 내용이 이 기기에 남아 있음
    api.openModal(api.modalHead(old ? '일기 수정' : '일기 쓰기') + `<form class="stack diary-form" novalidate>
      ${draft ? '<p class="hint-line">저장하지 않은 내용을 불러왔습니다. <button type="button" class="link-btn" data-x="reset">지우기</button></p>' : ''}
      <div class="diary-writer"><span class="diary-sign" data-who-box></span>${old ? `<input type="hidden" name="au" value="${Number(d.au)}">`
        : `<label class="diary-au">구분 <select name="au">${aus.map(a => `<option value="${a.id}"${a.id === Number(d.au) ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>`}</div>
      <div class="diary-write">
      <label>제목 <input name="title" maxlength="60" value="${esc(d.title)}"></label>
      <label>본문 <small>10,000자까지. 글처럼 **굵게**, __기울임__을 쓸 수 있습니다</small><textarea class="field" name="body" rows="10" maxlength="${BODY_MAX}">${esc(d.body)}</textarea></label>
      </div>
      ${hasFonts ? `<details class="diary-font"><summary>글꼴: <span data-font-now></span></summary><div>
        <label>이 일기 <select name="font"></select></label>
        <label><span data-font-who></span> <select data-font-base></select></label>
        <p class="hint-line">기본 글꼴은 바꾸면 바로 저장되고, 글꼴을 따로 고르지 않은 이 구분의 내 일기에 모두 적용됩니다.</p>
        <button type="button" class="link-btn" data-x="fonts">글꼴 추가</button></div></details>` : ''}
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
        syncFont();
      };
      // 글꼴: 고르는 칸은 접어 두고, 접힌 줄에는 지금 쓰는 글꼴만 보입니다
      let bases = {};
      const syncFont = () => {
        if (!hasFonts) return;
        const base = bases[el.au.value] || '', v = el.font.value;
        el.font.options[0].textContent = `기본 글꼴 (${fontName(base)})`;
        f.querySelector('[data-font-who]').textContent = `${nameOf({ uid: meId(), au: Number(el.au.value) })}의 기본 글꼴`;
        f.querySelector('[data-font-base]').value = api.fonts().some(x => x.key === base) ? base : '';
        f.querySelector('[data-font-now]').textContent = fontName(v || base);
        wearFont(f.querySelector('.diary-write'), v || base);
      };
      if (hasFonts) {
        const known = api.fonts().some(x => x.key === d.font) || d.font === 'site';
        const baseSel = f.querySelector('[data-font-base]');
        el.font.innerHTML = `<option value=""></option><option value="site"${d.font === 'site' ? ' selected' : ''}>사이트의 본문 글꼴</option>${fontOpts(known ? d.font : '')}`;
        baseSel.innerHTML = `<option value="">사이트의 본문 글꼴</option>${fontOpts('')}`;
        baseSel.addEventListener('change', async e => {
          e.stopPropagation(); // 일기의 내용이 아니라서 쓰던 내용으로 남기지 않음
          baseSel.disabled = true;
          try { bases = await api.call('setFont', Number(el.au.value), baseSel.value); api.toast('기본 글꼴을 저장했습니다.'); }
          catch (ex) { api.toast(api.errMsg(ex)); } finally { baseSel.disabled = false; syncFont(); }
        });
        baseSel.addEventListener('input', e => e.stopPropagation());
        f.querySelector('[data-x="fonts"]').addEventListener('click', () => { api.closeModal(); api.openFonts(); });
        api.call('fonts').then(x => { bases = x; syncFont(); }).catch(() => {}); // 못 받아도 일기는 쓸 수 있음
      }
      sync();
      const read = () => Object.fromEntries(FIELDS.map(k => [k, el[k].value]));
      const keep = () => {
        if (saved) return;
        const v = read();
        // 구분만 바꿨거나 쓴 것을 모두 되돌렸으면 남길 내용이 없음
        kept = FIELDS.some(k => k !== 'au' && String(v[k]) !== String(base[k] == null ? '' : base[k]));
        api.local.set(draftKey, kept ? v : null);
      };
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
    }, () => { if (kept && !saved) api.toast('쓰던 일기를 이 기기에 저장했습니다.'); });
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
      return list.length ? `<div class="diary-refs">${list.map(d =>
        `<button type="button" class="diary-ref" data-plugin-act="open" data-diary="${esc(d.id)}" data-au="${Number(d.au)}">일기 <b>${esc(d.title)}</b> <span>${esc(nameOf(d))}${d.mode === 'open' ? '' : ', ' + MODES[d.mode]}</span></button>`).join('')}</div>` : '';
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
