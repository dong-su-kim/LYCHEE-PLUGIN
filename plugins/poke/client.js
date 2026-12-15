// 콕 찌르기 플러그인(화면)
// [기타 기능]의 '콕 찌르기'에서 받은 콕 찌르기를 되찌르거나 지우고, 멤버를 콕 찌릅니다.
// 다른 사람의 프로필 탭 줄에 있는 [콕 찌르기]로도 바로 찌를 수 있습니다.
const MIN = 60000;

function ago(t) {
  const d = Date.now() - Number(t || 0);
  if (d < MIN) return '방금';
  if (d < 60 * MIN) return Math.floor(d / MIN) + '분 전';
  if (d < 24 * 60 * MIN) return Math.floor(d / (60 * MIN)) + '시간 전';
  if (d < 7 * 24 * 60 * MIN) return Math.floor(d / (24 * 60 * MIN)) + '일 전';
  const dt = new Date(Number(t));
  return `${dt.getFullYear()}. ${dt.getMonth() + 1}. ${dt.getDate()}.`;
}

lychee.plugin('poke', api => {
  const esc = api.esc;
  const st = { pairs: [], loaded: false, au: Number(api.local.get('au')) || 0 };

  const meId = () => (api.me() ? api.me().id : 0);
  const pairWith = uid => st.pairs.find(p => p.other === uid) || null;
  /** 나에게 와 있는(되찌르거나 지우지 않은) 콕 찌르기, 최근 것부터 */
  const pending = () => st.pairs.filter(p => p.to === meId() && !p.cleared).sort((a, b) => b.at - a.at);
  const canPoke = p => !p || p.cleared || p.to === meId();
  const nameOf = (uid, au) => api.persona(uid, au).displayName;
  const auLabel = au => (au ? `[${api.auName(au)}] ` : '');

  function put(view) {
    if (!view) return;
    st.pairs = st.pairs.filter(p => p.other !== view.other).concat([view]);
  }
  async function sync() {
    const r = await api.call('state');
    st.pairs = (r && r.pairs) || [];
    st.loaded = true;
    if (api.updateMenu) api.updateMenu();
  }
  /** 이 기기에서 아직 알려 주지 않은 콕 찌르기를 알려 줍니다(콕 찌르기 화면을 보고 있으면 그 화면이 보여 주므로 건너뜀) */
  function markSeen() {
    const pend = pending();
    const seen = Number(api.local.get('seen')) || 0;
    if (pend.length && pend[0].at > seen) api.local.set('seen', pend[0].at);
    return pend.filter(p => p.at > seen);
  }
  function announce(start) {
    const fresh = markSeen();
    if (!fresh.length || document.querySelector('.pk-page')) return;
    if (fresh.length === 1) {
      const p = fresh[0];
      api.toast(`${auLabel(p.au)}${nameOf(p.from, p.au)} 님이 ${p.n > 1 ? '되찔렀습니다' : '콕 찔렀습니다'}.`);
    } else {
      api.toast(`${start ? '받은 ' : ''}콕 찌르기 ${fresh.length}개가 와 있습니다.`);
    }
  }

  async function poke(uid, au) {
    const r = await api.call('poke', uid, au);
    put(r);
    if (api.updateMenu) api.updateMenu();
    api.toast(`${nameOf(uid, au)} 님을 ${r.n > 1 ? '되찔렀습니다' : '콕 찔렀습니다'}.`);
    return r;
  }

  // ── 화면 ──
  const rowHead = (uid, au) => `<button type="button" class="pk-who" data-pk-open="${uid}" data-au="${au}" aria-label="${esc(nameOf(uid, au))} 프로필">${api.avatarHTML(uid, au, 'sm')}</button>`;
  function gotRow(p) {
    const meta = [api.auName(p.au), ago(p.at), p.n > 1 ? `${p.n}번째 주고받는 중` : ''].filter(Boolean).join(' · ');
    const name = nameOf(p.from, p.au);
    return `<li class="pk-row is-got" data-uid="${p.other}">${rowHead(p.from, p.au)}
      <div class="pk-main"><b>${esc(name)} 님이 ${p.n > 1 ? '되찔렀습니다' : '콕 찔렀습니다'}</b><small>${esc(meta)}</small></div>
      <div class="pk-acts">
        <button type="button" class="btn btn-primary" data-pk="back" data-uid="${p.other}" data-au="${p.au}" aria-label="${esc(name)} 님 되찌르기">되찌르기</button>
        <button type="button" class="btn" data-pk="clear" data-uid="${p.other}" aria-label="${esc(name)} 님의 콕 찌르기 지우기">지우기</button>
      </div></li>`;
  }
  function memberRow(u, focus) {
    const p = pairWith(u.id);
    const mine = p && !p.cleared && p.from === meId();
    const name = nameOf(u.id, st.au);
    let meta = '';
    if (mine) meta = `${ago(p.at)} 콕 찔렀습니다 · 되찌르기를 기다리는 중`;
    else if (p && p.total) meta = `지금까지 ${p.total}번 찔렀습니다`;
    return `<li class="pk-row${focus ? ' is-focus' : ''}" data-uid="${u.id}">${rowHead(u.id, st.au)}
      <div class="pk-main"><b>${esc(name)}</b>${meta ? `<small>${esc(meta)}</small>` : ''}</div>
      <div class="pk-acts">${mine
        ? `<button type="button" class="btn" disabled>기다리는 중</button>`
        : `<button type="button" class="btn btn-primary" data-pk="poke" data-uid="${u.id}" aria-label="${esc(name)} 님 콕 찌르기">콕 찌르기</button>`}</div></li>`;
  }
  function draw(box, params) {
    const aus = api.aus();
    if (st.au && !aus.some(a => a.id === st.au)) st.au = 0;
    const got = pending();
    const gotIds = new Set(got.map(p => p.other));
    const others = api.members().filter(u => u.id !== meId() && !gotIds.has(u.id));
    const focus = Number(params && params.id) || 0;
    box.innerHTML = `<div class="pk-page">
      ${aus.length && others.length ? `<div class="pk-head"><label class="pk-au">이 구분의 이름으로 <select>${[{ id: 0, name: api.auName(0) }].concat(aus).map(a =>
        `<option value="${a.id}"${a.id === st.au ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label></div>` : ''}
      ${got.length ? `<h2 class="pk-sec">받은 콕 찌르기 <span class="pk-count">${got.length}</span></h2><ul class="pk-list">${got.map(gotRow).join('')}</ul>` : ''}
      ${others.length ? `<h2 class="pk-sec">멤버</h2><ul class="pk-list">${others.map(u => memberRow(u, u.id === focus)).join('')}</ul>`
        : got.length ? '' : api.emptyHTML('콕 찌를 멤버가 없습니다.', '가입 코드를 알려 주면 상대가 계정을 만들 수 있습니다.')}
      <p class="pk-help">콕 찌르면 상대에게 앱 알림이 갑니다. 상대가 되찌르거나 지울 때까지는 다시 찌를 수 없습니다.</p>
    </div>`;
    const sel = box.querySelector('.pk-au select');
    if (sel) sel.addEventListener('change', e => { st.au = Number(e.target.value) || 0; api.local.set('au', st.au); draw(box, params); });
    box.querySelectorAll('[data-pk-open]').forEach(b => b.addEventListener('click', () => api.openProfile(Number(b.dataset.pkOpen), Number(b.dataset.au) || 0)));
    box.querySelectorAll('[data-pk]').forEach(b => b.addEventListener('click', () => act(box, params, b)));
    const f = box.querySelector('.pk-row.is-focus');
    if (f && f.scrollIntoView) f.scrollIntoView({ block: 'center' });
  }
  async function act(box, params, b) {
    const uid = Number(b.dataset.uid);
    box.querySelectorAll('[data-pk]').forEach(x => { x.disabled = true; });
    try {
      if (b.dataset.pk === 'clear') {
        const ok = await api.confirm(`${nameOf(uid, (pairWith(uid) || {}).au || 0)} 님의 콕 찌르기를 지울까요? 상대에게는 알리지 않습니다.`, '지우기');
        if (!ok) { draw(box, params); return; }
        put(await api.call('clear', uid));
        if (api.updateMenu) api.updateMenu();
      } else {
        await poke(uid, b.dataset.pk === 'back' ? Number(b.dataset.au) || 0 : st.au);
      }
    } catch (e) { api.toast(api.errMsg(e)); }
    draw(box, params);
  }
  async function load(box, params) {
    await sync();
    markSeen(); // 화면을 열었으니 지금 와 있는 것은 본 것으로
    draw(box, params);
  }

  return {
    menu: [{ page: 'list', label: '콕 찌르기', icon: 'poke', desc: '멤버를 콕 찔러 부르기', badge: () => pending().length }],
    // 다른 사람의 프로필 탭 줄: 누르면 바로 찌릅니다(예전 리치에서는 콕 찌르기 화면이 열림)
    profileButtons: [{ page: 'list', label: '콕 찌르기', icon: 'poke', show: p => !p.mine, run: p => poke(Number(p.id), p.au) }],
    pages: {
      list: { title: () => '콕 찌르기', render: load, refresh: load },
    },
    // 로그인해 사이트를 연 직후, 그리고 누군가 찌르거나 지웠을 때
    async onChange(info) {
      await sync();
      announce(!!(info && info.start));
    },
  };
});
