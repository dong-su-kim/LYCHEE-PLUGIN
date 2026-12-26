// 간단 프로필 플러그인(화면)
// - 프로필 화면의 탭 줄에 [프로필] 단추: 누르면 그 사람의 프로필 페이지(그 구분에서의 카드, 본인만 고침)
// - '프로필 모음' 화면: 구분마다 멤버 카드와 별도 페이지(NPC 등, 두 사람 모두 고침)
// - 확장 칸: 다른 플러그인(예: 프로필 확장판)이 소개 페이지에 칸을 더할 수 있습니다
//   top(머리 아래), body(카드 아래), edit(고치기 창), removed(별도 페이지를 지웠을 때)
//   ctx: { au, kind: 'member' | 'page', key: 사람 번호나 페이지 id(글자), editable, name, color }

lychee.plugin('char-profile', api => {
  const esc = api.esc;
  const st = { au: 0 };

  /** 카드 본문: 이미지·소개 글·항목/내용 표 */
  const cardHTML = (c, head) => `<div class="cp-card${c.image ? ' has-img' : ''}">
      ${c.image ? `<img class="cp-img" src="${esc(c.image)}" alt="" referrerpolicy="no-referrer" loading="lazy">` : ''}
      <div class="cp-body">
        ${head || ''}
        ${c.text ? `<div class="cp-text">${api.renderText(c.text)}</div>` : ''}
        ${c.rows && c.rows.length ? `<table class="cp-table"><tbody>${c.rows.map(r => `<tr><th scope="row">${esc(r.k)}</th><td>${esc(r.v)}</td></tr>`).join('')}</tbody></table>` : ''}
      </div>
    </div>`;
  const auSelect = aus => `<label class="cp-au">구분 <select>${[{ id: 0, name: api.auName(0) }].concat(aus).map(a =>
    `<option value="${a.id}"${a.id === st.au ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>`;
  const pickAu = params => {
    const aus = api.aus();
    let au = params.au != null ? params.au : Number(api.local.get('au')) || 0;
    if (au && !aus.some(a => a.id === au)) au = 0;
    st.au = au;
    api.local.set('au', au);
    return aus;
  };
  /** 확장 칸 그리기: 무언가 그린 확장이 있으면 true */
  const exts = async (name, box, ctx) => (api.renderExtensions ? (await api.renderExtensions(name, box, ctx)).some(r => r.result) : false);

  // ── 프로필 페이지(프로필 탭 줄의 [프로필] 단추) ──
  async function renderCard(box, params) {
    const uid = Number(params.id) || 0;
    const aus = pickAu(params);
    const me = api.me();
    const mine = !!me && me.id === uid;
    const who = api.persona(uid, st.au);
    const c = await api.call('get', st.au, uid);
    const ctx = { au: st.au, kind: 'member', key: String(uid), editable: mine, name: who.displayName, color: who.color };
    box.innerHTML = `<div class="cp-page" style="--c:${esc(who.color)}">
      <div class="cp-person">${api.avatarHTML(uid, st.au, 'lg')}
        <div class="cp-person-name"><h3 class="cp-title">${esc(who.displayName)}</h3><span class="cp-handle">@${esc(who.handle)}</span></div>
        ${aus.length ? auSelect(aus) : ''}</div>
      <div class="cp-ext-top"></div>
      <div class="cp-main"></div>
      <div class="cp-ext-body"></div>
      ${mine ? `<div class="row cp-actions"><button type="button" class="btn" data-x="edit">${c ? '프로필 수정' : '프로필 작성'}</button></div>` : ''}
    </div>`;
    const sel = box.querySelector('.cp-au select');
    if (sel) sel.addEventListener('change', e => api.go('card', { au: Number(e.target.value), id: String(uid) }, { replace: true }));
    const main = box.querySelector('.cp-main');
    if (c) main.innerHTML = cardHTML(c);
    const [top, body] = await Promise.all([exts('top', box.querySelector('.cp-ext-top'), ctx), exts('body', box.querySelector('.cp-ext-body'), ctx)]);
    if (!c && !top && !body) {
      main.innerHTML = api.emptyHTML('아직 프로필이 없습니다.', mine ? '이미지, 소개 글, 항목·내용 표로 캐릭터 프로필을 작성할 수 있습니다.' : '');
    }
    const b = box.querySelector('[data-x="edit"]');
    if (b) b.addEventListener('click', () => openEdit({ kind: 'mine', au: st.au, data: c, ctx }, () => renderCard(box, params)));
  }

  // ── 프로필 모음 ──
  async function renderList(box, params) {
    const aus = pickAu(params);
    const r = await api.call('list', st.au);
    const people = api.members();
    box.innerHTML = `<div class="cp-page">
      <div class="cp-head">${auSelect(aus)}<button type="button" class="btn btn-primary" data-x="add">페이지 추가</button></div>
      <h3 class="cp-sec">멤버</h3>
      <div class="cp-grid">${people.map(u => {
        const p = api.persona(u.id, st.au);
        const c = r.members[u.id];
        return `<button type="button" class="cp-tile" data-uid="${u.id}">
          ${c && c.image ? `<img src="${esc(c.image)}" alt="" referrerpolicy="no-referrer" loading="lazy">` : `<span class="cp-tile-av">${api.avatarHTML(u.id, st.au, 'lg')}</span>`}
          <b>${esc(p.displayName)}</b><small>${c ? esc(tileSub(c)) : '아직 프로필이 없습니다'}</small></button>`;
      }).join('')}</div>
      <h3 class="cp-sec">별도 페이지</h3>
      ${r.pages.length ? `<div class="cp-grid">${r.pages.map(pg => `<button type="button" class="cp-tile" data-page="${esc(pg.id)}">
          ${pg.image ? `<img src="${esc(pg.image)}" alt="" referrerpolicy="no-referrer" loading="lazy">` : `<span class="cp-tile-av cp-initial">${esc(Array.from(pg.title)[0] || '')}</span>`}
          <b>${esc(pg.title)}</b><small>${esc(tileSub(pg))}</small></button>`).join('')}</div>`
        : '<p class="hint-line">NPC나 장소처럼 멤버가 아닌 것도 [페이지 추가]로 프로필 페이지를 만들 수 있습니다.</p>'}
    </div>`;
    box.querySelector('.cp-au select').addEventListener('change', e => api.go('list', { au: Number(e.target.value) }, { replace: true }));
    box.querySelector('[data-x="add"]').addEventListener('click', () => openEdit({ kind: 'page', au: st.au, data: null, ctx: { au: st.au, kind: 'page', key: '', editable: true, name: '', color: '' } },
      saved => api.go('view', { au: st.au, id: saved.id })));
    box.querySelectorAll('[data-uid]').forEach(b => b.addEventListener('click', () => api.go('card', { au: st.au, id: b.dataset.uid })));
    box.querySelectorAll('[data-page]').forEach(b => b.addEventListener('click', () => api.go('view', { au: st.au, id: b.dataset.page })));
  }
  const tileSub = c => (c.rows && c.rows.length ? c.rows.slice(0, 2).map(r => `${r.k} ${r.v}`).join(' · ') : String(c.text || '').split('\n')[0]).slice(0, 60);

  // ── 별도 페이지 하나 ──
  async function renderView(box, params) {
    pickAu(params);
    let pg;
    try { pg = await api.call('getPage', st.au, params.id); } catch (e) {
      // 상대가 막 지운 페이지(또는 지우는 중에 다시 그림)
      if (/삭제된 페이지/.test(api.errMsg(e))) { box.innerHTML = api.emptyHTML('삭제된 페이지입니다.', '프로필 모음에서 다른 페이지를 골라 주세요.'); return; }
      throw e;
    }
    api.setTitle(pg.title);
    const ctx = { au: st.au, kind: 'page', key: pg.id, editable: true, name: pg.title, color: '' };
    box.innerHTML = `<div class="cp-page">
      <div class="cp-ext-top"></div>
      ${cardHTML(pg, `<h3 class="cp-title">${esc(pg.title)}</h3><p class="cp-au-tag">${esc(api.auName(st.au))}</p>`)}
      <div class="cp-ext-body"></div>
      <div class="row cp-actions"><button type="button" class="btn" data-x="edit">수정</button><button type="button" class="link-btn danger" data-x="del">삭제</button></div></div>`;
    await Promise.all([exts('top', box.querySelector('.cp-ext-top'), ctx), exts('body', box.querySelector('.cp-ext-body'), ctx)]);
    box.querySelector('[data-x="edit"]').addEventListener('click', () => openEdit({ kind: 'page', au: st.au, data: pg, ctx }, () => renderView(box, params)));
    box.querySelector('[data-x="del"]').addEventListener('click', async () => {
      if (!(await api.confirm(`‘${pg.title}’ 페이지를 삭제할까요?`, '삭제'))) return;
      try {
        await api.call('removePage', st.au, pg.id);
        for (const ex of api.extensions ? api.extensions('removed') : []) { try { await ex.hook.run(ctx); } catch (e) { console.error(e); } }
        api.toast('페이지를 삭제했습니다.');
        api.back();
      } catch (ex) { api.toast(api.errMsg(ex)); }
    });
  }

  /** 고치기 창. t: { kind: 'mine'|'page', au, data, ctx } */
  function openEdit(t, done) {
    const d = t.data || { title: '', image: '', text: '', rows: [] };
    const rows = (d.rows && d.rows.length ? d.rows : [{ k: '', v: '' }]).map(r => Object.assign({}, r));
    const rowHTML = (r, i) => `<div class="cp-row" data-i="${i}">
        <input name="k" maxlength="20" value="${esc(r.k)}" placeholder="항목" aria-label="항목">
        <input name="v" maxlength="200" value="${esc(r.v)}" placeholder="내용" aria-label="내용">
        <button type="button" class="icon-btn" data-x="rm" aria-label="이 줄 삭제">✕</button></div>`;
    api.openModal(api.modalHead(t.kind === 'mine' ? '이 구분의 프로필' : t.data ? '페이지 수정' : '페이지 추가') + `<form class="stack cp-form" novalidate>
      ${t.kind === 'page' ? `<label>페이지 이름 <small>40자까지</small><input name="title" maxlength="40" value="${esc(d.title || '')}"></label>` : ''}
      <label>이미지 <small>업로드하거나 https:// 주소를 입력합니다</small><input name="image" value="${esc(d.image || '')}" placeholder="https://…" spellcheck="false"></label>
      <div class="row"><span class="btn file-btn">이미지 업로드<input type="file" accept="image/*" name="file"></span>
        <button type="button" class="link-btn" data-x="noimg">이미지 삭제</button></div>
      <label>소개 글 <small>선택. 10,000자까지. 글처럼 **굵게**, __기울임__을 쓸 수 있습니다</small><textarea class="field" name="text" rows="5" maxlength="10000">${esc(d.text || '')}</textarea></label>
      <fieldset class="fs"><legend>표 <small>항목·내용, 30줄까지</small></legend>
        <div class="cp-rows">${rows.map(rowHTML).join('')}</div>
        <button type="button" class="btn" data-x="addrow">줄 추가</button>
      </fieldset>
      <div class="cp-ext-edit"></div>
      <p class="form-err" role="alert"></p>
      <div class="row"><button type="submit" class="btn btn-primary">저장</button></div>
    </form>`, m => {
      const f = m.querySelector('form');
      const box = f.querySelector('.cp-rows');
      const extEdits = api.renderExtensions ? api.renderExtensions('edit', f.querySelector('.cp-ext-edit'), t.ctx) : Promise.resolve([]);
      const readRows = () => Array.from(box.querySelectorAll('.cp-row')).map(r => ({ k: r.querySelector('[name=k]').value.trim(), v: r.querySelector('[name=v]').value.trim() }));
      f.addEventListener('click', e => {
        const b = e.target.closest('[data-x]');
        if (!b) return;
        if (b.dataset.x === 'addrow') {
          if (box.children.length >= 30) { api.toast('표는 30줄까지 넣을 수 있습니다.'); return; }
          box.insertAdjacentHTML('beforeend', rowHTML({ k: '', v: '' }, box.children.length));
          box.lastElementChild.querySelector('[name=k]').focus();
        }
        if (b.dataset.x === 'rm') b.closest('.cp-row').remove();
        if (b.dataset.x === 'noimg') f.elements.image.value = '';
      });
      f.elements.file.addEventListener('change', async e => {
        const file = e.target.files && e.target.files[0];
        e.target.value = '';
        if (!file) return;
        const holder = f.querySelector('.file-btn');
        holder.firstChild.textContent = '업로드 중…';
        try { f.elements.image.value = await api.uploadImage(file, { kind: 'avatar', max: 1200 }); } catch (ex) { api.toast(api.errMsg(ex)); }
        finally { holder.firstChild.textContent = '이미지 업로드'; }
      });
      f.addEventListener('submit', async e => {
        e.preventDefault();
        const err = f.querySelector('.form-err');
        const btn = f.querySelector('[type=submit]');
        err.textContent = '';
        const card = { image: f.elements.image.value.trim(), text: f.elements.text.value, rows: readRows().filter(r => r.k || r.v) };
        btn.disabled = true;
        try {
          // 확장 칸의 값을 먼저 검사(틀린 값이 있으면 아무것도 저장하지 않음)
          const edits = (await extEdits).map(x => x.result).filter(x => x && typeof x.save === 'function');
          for (const x of edits) if (typeof x.check === 'function') x.check();
          let saved;
          if (t.kind === 'mine') saved = await api.call('saveMine', t.au, card);
          else saved = await api.call('savePage', t.au, Object.assign(card, { id: t.data ? t.data.id : '', title: f.elements.title.value }));
          const key = t.kind === 'mine' ? t.ctx.key : saved.id;
          for (const x of edits) await x.save({ au: t.au, kind: t.ctx.kind, key });
          api.closeModal();
          api.toast('저장했습니다.');
          if (done) done(saved);
        } catch (ex) { err.textContent = api.errMsg(ex); } finally { btn.disabled = false; }
      });
    });
  }

  return {
    menu: [{ page: 'list', label: '프로필 모음', icon: 'card', desc: '구분마다 멤버 소개와 NPC 같은 별도 페이지' }],
    auLinks: [{ page: 'list', label: '프로필 모음' }],
    // 프로필 탭 줄의 [프로필] 단추(예전 리치에서는 아래 profileTabs의 '프로필' 탭으로 보입니다)
    profileButtons: [{ page: 'card', label: '프로필' }],
    profileTabs: [{ id: 'card', label: '프로필', render: (box, p) => renderCard(box, { au: p.au == null ? 0 : p.au, id: String(p.uid) }) }],
    pages: {
      list: { title: () => '프로필 모음', render: renderList, refresh: renderList },
      view: { title: () => '프로필', render: renderView, refresh: renderView },
      card: { title: p => `${api.persona(Number(p.id) || 0, p.au || 0).displayName} 프로필`, profile: true, render: renderCard, refresh: renderCard },
    },
  };
});
