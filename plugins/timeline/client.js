// 연표 플러그인(화면)
// [더보기]·왼쪽 메뉴의 '연표', 또는 구분 화면의 구분 칸에서 엽니다. 구분마다 연표가 따로 있습니다.
// 연도(숫자)·월·일로 정렬하고, 연도 앞에는 구분의 기본 수식어(예: 제국력) 또는 사건마다 정한 수식어를 붙입니다.
// 타래 첫 글에 장소·날짜(연도)를 넣으면 그 타래도 사건으로 보입니다(관련 멤버는 타래에 글을 쓴 멤버, 고치면 그 글의 장소·날짜가 바뀜).
// 사건에도 장소를 넣을 수 있고, 비워 두면 관련 글이 든 타래의 장소를 씁니다. 장소가 있는 사건은 장소 보기 플러그인의 지도에도 올라갑니다(extends.places).

lychee.plugin('timeline', api => {
  const esc = api.esc;
  const st = { au: 0, era: '', entries: [], threads: [], filter: 'all', order: api.local.get('order') === 'desc' ? 'desc' : 'asc' };
  const PIN = '<svg class="tl-pin" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0113 0c0 5.4-6.5 11-6.5 11z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="10" r="2.3" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';
  const canEditThreads = () => typeof api.setPostEvent === 'function';
  /** 리치가 알려 준 타래 사건을 연표의 사건 모양으로 */
  const threadEntry = t => ({
    id: 'p' + t.postId, thread: true, postId: t.postId, era: t.era || '', year: t.year, month: t.month || 0, day: t.day || 0,
    title: t.title || t.excerpt || '(제목 없는 타래)', ownTitle: t.title || '', excerpt: t.excerpt || '', place: t.place || '', subtitle: '', content: '',
    members: t.members || [], at: t.at || 0,
  });
  const allEntries = () => st.entries.concat(st.threads.map(threadEntry));

  /** 직접 적은 장소, 없으면 관련 글이 든 타래의 장소 */
  const placeOf = e => e.place || e.postPlace || '';
  const eraOf = e => e.era || st.era;
  const whenLabel = e => `${eraOf(e) ? eraOf(e) + ' ' : ''}${e.year}년${e.month ? ` ${e.month}월` : ''}${e.month && e.day ? ` ${e.day}일` : ''}`;
  const yearLabel = e => `${eraOf(e) ? eraOf(e) + ' ' : ''}${e.year}년`;
  const members = () => api.members();
  /** 관련 멤버가 없거나 모두면 공통 사건 */
  const isCommon = e => !e.members || !e.members.length || members().every(m => e.members.indexOf(m.id) >= 0);
  const sorted = () => {
    const list = allEntries().filter(e => st.filter === 'all' ? true : st.filter === 'common' ? isCommon(e)
      : isCommon(e) || e.members.indexOf(Number(st.filter)) >= 0);
    list.sort((a, b) => (a.year - b.year) || ((a.month || 0) - (b.month || 0)) || ((a.day || 0) - (b.day || 0)) || ((a.at || 0) - (b.at || 0)));
    return st.order === 'desc' ? list.reverse() : list;
  };
  const whoHTML = e => (isCommon(e)
    ? '<span class="tl-common">공통</span>'
    : e.members.map(id => { const p = api.persona(id, st.au); return `<span class="tl-person">${api.avatarHTML(id, st.au, 'xs')}${esc(p.displayName)}</span>`; }).join(''));
  const entryHTML = e => `<article class="tl-ev${e.thread ? ' is-thread' : ''}" data-ev="${esc(e.id)}">
      <div class="tl-dot" aria-hidden="true"></div>
      <div class="tl-main">
        <p class="tl-when">${esc(whenLabel(e))}${e.thread ? '<span class="tl-kind">타래</span>' : ''}</p>
        <h4 class="tl-title">${esc(e.title)}</h4>
        ${placeOf(e) ? `<p class="tl-place">${PIN}${esc(placeOf(e))}</p>` : ''}
        ${e.subtitle ? `<p class="tl-sub">${esc(e.subtitle)}</p>` : ''}
        ${e.thread && e.ownTitle && e.excerpt ? `<p class="tl-excerpt">${esc(e.excerpt)}</p>` : ''}
        ${e.content ? `<div class="tl-text">${api.renderText(e.content)}</div>` : ''}
        <div class="tl-foot"><span class="tl-who">${whoHTML(e)}</span>
          ${e.postId ? `<button type="button" class="link-btn" data-open="${Number(e.postId)}">${e.thread ? '타래 보기' : '글 보기'}</button>` : ''}
          ${!e.thread || canEditThreads() ? `<button type="button" class="link-btn" data-edit="${esc(e.id)}">수정</button>` : ''}</div>
      </div>
    </article>`;
  function bodyHTML() {
    const list = sorted();
    if (!list.length) {
      return allEntries().length ? api.emptyHTML('이 조건에 맞는 사건이 없습니다.')
        : api.emptyHTML('아직 사건이 없습니다.', '[사건 추가]로 기록하거나, 새 타래를 쓸 때 [장소·날짜]에 연도까지 적으면 그 타래가 이곳에 올라옵니다.');
    }
    // 같은 연도(수식어 포함)끼리 묶어 머리글을 한 번만
    let html = '', cur = null;
    list.forEach(e => {
      const k = yearLabel(e);
      if (k !== cur) { if (cur !== null) html += '</section>'; html += `<section class="tl-year"><h3 class="tl-year-head">${esc(k)}</h3>`; cur = k; }
      html += entryHTML(e);
    });
    return html + '</section>';
  }

  async function load(box, params) {
    const aus = api.aus();
    let au = params.au != null ? params.au : Number(api.local.get('au')) || 0;
    if (au && !aus.some(a => a.id === au)) au = 0;
    if (au !== st.au) st.filter = 'all';
    st.au = au;
    api.local.set('au', au);
    const r = await api.call('list', au);
    st.era = r.era || '';
    st.entries = r.entries || [];
    st.threads = r.threads || [];
    const focus = params.id && allEntries().find(e => e.id === String(params.id));
    if (focus) st.filter = 'all'; // 거르기에 가려지지 않게
    draw(box, aus);
    if (focus) showEntry(box, focus.id);
  }
  /** 장소 보기의 지도에서 온 사건: 그 자리로 옮겨 잠깐 강조 */
  function showEntry(box, id) {
    const el = [...box.querySelectorAll('.tl-ev')].find(x => x.dataset.ev === id);
    if (!el) return;
    el.classList.add('is-focus');
    requestAnimationFrame(() => el.scrollIntoView({ block: 'center' }));
    setTimeout(() => el.classList.remove('is-focus'), 2400);
  }
  function draw(box, aus) {
    aus = aus || api.aus();
    const chip = (v, label) => `<button type="button" class="au-chip" data-filter="${esc(v)}" aria-pressed="${String(st.filter) === String(v)}">${label}</button>`;
    box.innerHTML = `<div class="tl-page">
      <div class="tl-head">
        <label class="tl-au">구분 <select>${[{ id: 0, name: api.auName(0) }].concat(aus).map(a =>
          `<option value="${a.id}"${a.id === st.au ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
        <span class="tl-era">기본 수식어 <b>${st.era ? esc(st.era) : '없음'}</b> <button type="button" class="link-btn" data-x="era">변경</button></span>
        <div class="seg seg-sm" role="group" aria-label="정렬">
          <button type="button" data-order="asc" aria-pressed="${st.order === 'asc'}">오래된 순</button>
          <button type="button" data-order="desc" aria-pressed="${st.order === 'desc'}">최신 순</button></div>
        <button type="button" class="btn btn-primary tl-add">사건 추가</button>
      </div>
      <div class="tl-filters" role="group" aria-label="관련 멤버로 거르기">${chip('all', '전체')}${chip('common', '공통')}${members().map(m =>
        chip(m.id, `${api.avatarHTML(m.id, st.au, 'xs')}${esc(api.persona(m.id, st.au).displayName)}`)).join('')}</div>
      <div class="tl-list">${bodyHTML()}</div>
    </div>`;
    box.querySelector('.tl-au select').addEventListener('change', e => api.go('list', { au: Number(e.target.value) }, { replace: true }));
    box.querySelectorAll('[data-order]').forEach(b => b.addEventListener('click', () => { st.order = b.dataset.order; api.local.set('order', st.order); draw(box, aus); }));
    box.querySelectorAll('[data-filter]').forEach(b => b.addEventListener('click', () => { st.filter = b.dataset.filter; draw(box, aus); }));
    box.querySelector('.tl-add').addEventListener('click', () => openEdit(box, null));
    box.querySelector('[data-x="era"]').addEventListener('click', () => openEra(box));
    box.querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => {
      const e = allEntries().find(x => x.id === b.dataset.edit);
      if (e && e.thread) openThreadEdit(box, e); else openEdit(box, e);
    }));
    box.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () => openPost(Number(b.dataset.open))));
  }

  function openEra(box) {
    api.openModal(api.modalHead('기본 수식어') + `<form class="stack" novalidate>
      <label>연도 앞에 붙일 말 <small>12자까지. 비워 두면 숫자만 표시합니다. 사건마다 따로 정할 수도 있습니다</small>
        <input name="era" maxlength="12" value="${esc(st.era)}"></label>
      <p class="form-err" role="alert"></p>
      <div class="row"><button type="submit" class="btn btn-primary">저장</button></div></form>`, m => {
      const f = m.querySelector('form');
      f.addEventListener('submit', async e => {
        e.preventDefault();
        try { await api.call('saveEra', st.au, f.elements.era.value); api.closeModal(); await load(box, { au: st.au }); }
        catch (ex) { f.querySelector('.form-err').textContent = api.errMsg(ex); }
      });
    });
  }

  function openEdit(box, ev) {
    const d = ev || { era: '', year: '', month: 0, day: 0, title: '', place: '', subtitle: '', content: '', members: [], postId: 0 };
    const months = ['없음'].concat(Array.from({ length: 12 }, (_, i) => `${i + 1}월`));
    const days = ['없음'].concat(Array.from({ length: 31 }, (_, i) => `${i + 1}일`));
    api.openModal(api.modalHead(ev ? '사건 수정' : '사건 추가') + `<form class="stack tl-form" novalidate>
      <div class="tl-date-row">
        <label>수식어 <small>비우면 ${st.era ? `‘${esc(st.era)}’` : '없음'}</small><input name="era" maxlength="12" value="${esc(d.era || '')}" placeholder="${esc(st.era)}"></label>
        <label>연도 <input name="year" type="number" inputmode="numeric" step="1" value="${esc(String(d.year))}" required></label>
        <label>월 <select name="month">${months.map((m, i) => `<option value="${i}"${Number(d.month) === i ? ' selected' : ''}>${m}</option>`).join('')}</select></label>
        <label>일 <select name="day">${days.map((m, i) => `<option value="${i}"${Number(d.day) === i ? ' selected' : ''}>${m}</option>`).join('')}</select></label>
      </div>
      <label>제목 <input name="title" maxlength="60" value="${esc(d.title)}"></label>
      <label>장소 <small>선택. 비우면 관련 글이 있는 타래의 장소를 씁니다</small><input name="place" maxlength="40" value="${esc(d.place || '')}" placeholder="${esc(d.postPlace || '')}"></label>
      <label>소제목 <small>선택</small><input name="subtitle" maxlength="80" value="${esc(d.subtitle || '')}"></label>
      <label>내용 <small>선택. 글처럼 **굵게**, __기울임__을 쓸 수 있습니다</small><textarea class="field" name="content" rows="5" maxlength="3000">${esc(d.content || '')}</textarea></label>
      <label>관련 글 <small>선택. 글의 주소(공유 링크)나 번호를 넣으면 ‘글 보기’로 열 수 있습니다</small><input name="post" value="${d.postId ? esc(String(d.postId)) : ''}" placeholder="예: https://…/#/post/123" spellcheck="false" autocomplete="off"></label>
      <fieldset class="fs"><legend>관련 멤버 <small>고르지 않거나 모두 고르면 공통 사건으로 표시됩니다</small></legend>
        <div class="tl-members">${members().map(m => `<label class="check"><input type="checkbox" name="m" value="${m.id}"${(d.members || []).indexOf(m.id) >= 0 ? ' checked' : ''}><span>${api.avatarHTML(m.id, st.au, 'xs')} ${esc(api.persona(m.id, st.au).displayName)}</span></label>`).join('')}</div>
      </fieldset>
      <p class="form-err" role="alert"></p>
      <div class="row"><button type="submit" class="btn btn-primary">저장</button>${ev ? '<button type="button" class="link-btn danger" data-x="del">삭제</button>' : ''}</div>
    </form>`, m => {
      const f = m.querySelector('form');
      const del = f.querySelector('[data-x="del"]');
      if (del) del.addEventListener('click', async () => {
        if (!(await api.confirm(`‘${ev.title}’ 사건을 삭제할까요?`, '삭제'))) return;
        try { await api.call('remove', st.au, ev.id); api.toast('사건을 삭제했습니다.'); await load(box, { au: st.au }); } catch (ex) { api.toast(api.errMsg(ex)); }
      });
      f.addEventListener('submit', async e => {
        e.preventDefault();
        const el = f.elements;
        const err = f.querySelector('.form-err');
        const btn = f.querySelector('[type=submit]');
        err.textContent = '';
        if (!el.title.value.trim()) { err.textContent = '사건 제목을 입력해 주세요.'; el.title.focus(); return; }
        if (el.year.value.trim() === '' || !Number.isInteger(Number(el.year.value))) { err.textContent = '연도는 숫자로 입력해 주세요.'; el.year.focus(); return; }
        if (Number(el.day.value) && !Number(el.month.value)) { err.textContent = '일을 적으려면 월도 골라 주세요.'; el.month.focus(); return; }
        const postId = postIdOf(el.post.value);
        if (postId < 0) { err.textContent = '관련 글은 글 주소(#/post/번호가 든 주소)나 번호로 넣어 주세요.'; el.post.focus(); return; }
        btn.disabled = true;
        try {
          await api.call('save', st.au, {
            id: ev ? ev.id : '', era: el.era.value, year: Number(el.year.value), month: Number(el.month.value), day: Number(el.day.value), postId,
            title: el.title.value, place: el.place.value, subtitle: el.subtitle.value, content: el.content.value,
            members: Array.from(f.querySelectorAll('input[name=m]:checked')).map(x => Number(x.value)),
          });
          api.closeModal();
          api.toast(ev ? '사건을 수정했습니다.' : '사건을 추가했습니다.');
          await load(box, { au: st.au });
        } catch (ex) { err.textContent = api.errMsg(ex); } finally { btn.disabled = false; }
      });
    });
  }

  /** '123', '#/post/123', 'https://…/#/post/123' → 123. 비우면 0, 알 수 없으면 -1 */
  function postIdOf(v) {
    v = String(v || '').trim();
    if (!v) return 0;
    const m = v.match(/^(\d{1,9})$/) || v.match(/#\/post\/(\d{1,9})\/?$/) || v.match(/[?&]post=(\d{1,9})/);
    return m ? Number(m[1]) : -1;
  }
  function openPost(id) {
    if (typeof api.openPost === 'function') api.openPost(id); else location.hash = '#/post/' + id;
  }

  /** 타래 첫 글의 장소·날짜를 바꾸고, 열려 있는 연표와 지도에 알림 */
  async function setThreadEvent(postId, ev) {
    await api.setPostEvent(postId, ev);
    await api.call('touched').catch(() => {}); // 글은 이미 바뀌었으므로 알리지 못해도 그대로
  }
  /** 타래 사건 고치기: 그 타래 첫 글의 장소·날짜가 바뀝니다(관련 멤버는 타래에 글을 쓴 멤버로 저절로) */
  function openThreadEdit(box, e) {
    const months = ['없음'].concat(Array.from({ length: 12 }, (_, i) => `${i + 1}월`));
    const days = ['없음'].concat(Array.from({ length: 31 }, (_, i) => `${i + 1}일`));
    api.openModal(api.modalHead('타래 사건 수정') + `<form class="stack tl-form" novalidate>
      <p class="hint-line">이 사건은 타래 첫 글의 장소·날짜에서 왔습니다. 고치면 그 글 위의 장소·날짜도 함께 바뀝니다.</p>
      <div class="tl-date-row">
        <label>수식어 <small>비우면 ${st.era ? `‘${esc(st.era)}’` : '없음'}</small><input name="era" maxlength="12" value="${esc(e.era || '')}" placeholder="${esc(st.era)}"></label>
        <label>연도 <input name="year" type="number" inputmode="numeric" step="1" value="${esc(String(e.year))}" required></label>
        <label>월 <select name="month">${months.map((m, i) => `<option value="${i}"${Number(e.month) === i ? ' selected' : ''}>${m}</option>`).join('')}</select></label>
        <label>일 <select name="day">${days.map((m, i) => `<option value="${i}"${Number(e.day) === i ? ' selected' : ''}>${m}</option>`).join('')}</select></label>
      </div>
      <label>사건 이름 <small>비우면 글 첫 줄</small><input name="title" maxlength="60" value="${esc(e.ownTitle)}" placeholder="${esc(e.excerpt)}"></label>
      <label>장소 <small>선택</small><input name="place" maxlength="40" value="${esc(e.place)}"></label>
      <p class="hint-line">관련 멤버: ${whoHTML(e)} <small>(타래에 글을 쓴 멤버)</small></p>
      <p class="form-err" role="alert"></p>
      <div class="row"><button type="submit" class="btn btn-primary">저장</button><button type="button" class="link-btn" data-x="open">타래 보기</button><button type="button" class="link-btn danger" data-x="del">연표에서 빼기</button></div>
    </form>`, m => {
      const f = m.querySelector('form');
      f.querySelector('[data-x="open"]').addEventListener('click', () => { api.closeModal(); openPost(e.postId); });
      f.querySelector('[data-x="del"]').addEventListener('click', async () => {
        if (!(await api.confirm('이 타래를 연표에서 뺄까요? 타래 첫 글의 장소·날짜도 함께 지워집니다.', '빼기'))) return;
        try { await setThreadEvent(e.postId, false); api.toast('연표에서 뺐습니다.'); await load(box, { au: st.au }); } catch (ex) { api.toast(api.errMsg(ex)); }
      });
      f.addEventListener('submit', async ev => {
        ev.preventDefault();
        const el = f.elements;
        const err = f.querySelector('.form-err');
        const btn = f.querySelector('[type=submit]');
        err.textContent = '';
        if (el.year.value.trim() === '' || !Number.isInteger(Number(el.year.value))) { err.textContent = '연도는 숫자로 입력해 주세요.'; el.year.focus(); return; }
        if (Number(el.day.value) && !Number(el.month.value)) { err.textContent = '일을 적으려면 월도 골라 주세요.'; el.month.focus(); return; }
        btn.disabled = true;
        try {
          await setThreadEvent(e.postId, { title: el.title.value, place: el.place.value, era: el.era.value, year: Number(el.year.value), month: Number(el.month.value), day: Number(el.day.value) });
          api.closeModal();
          api.toast('타래 사건을 수정했습니다.');
          await load(box, { au: st.au });
        } catch (ex) { err.textContent = api.errMsg(ex); } finally { btn.disabled = false; }
      });
    });
  }

  return {
    menu: [{ page: 'list', label: '연표', icon: 'timeline', desc: '구분마다 연도·월 순서의 사건' }],
    auLinks: [{ page: 'list', label: '연표' }],
    // 장소 보기 플러그인이 있으면 그 지도에 장소가 있는 사건을 더합니다(없어도 연표는 그대로 동작)
    extends: {
      places: {
        events: { load: async ({ au }) => (await api.call('placed', au)).map(e => Object.assign(e, { open: () => api.go('list', { au: e.au, id: e.id }) })) },
      },
    },
    pages: {
      list: {
        title: () => '연표',
        render: (box, params) => load(box, params),
        refresh: (box, params) => load(box, { au: params.au }),
      },
    },
  };
});
