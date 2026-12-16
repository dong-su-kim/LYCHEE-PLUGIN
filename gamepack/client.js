// 리치 게임팩(화면) — `node tools/gamepack.mjs build`가 게임팩마다 이 파일에 이름·태그를 넣어 만듭니다.
// 장면 글 아래 선택 단추, 글쓰기 칸의 [태그] 단추(명령 넣기), [기타 기능]의 게임 화면(소개·진행 중인 게임·만든 사람용 장면 지도)
const GP = /*@@META@@*/ { id: 'gamepack', name: '게임팩', tag: '게임' };

lychee.plugin(GP.id, api => {
  const esc = api.esc;
  const botAt = () => '@' + api.bot().handle;
  const cmd = w => `[${GP.tag}${w ? ' ' + w : ''}]`;
  let INFO = null;
  const info = async () => INFO || (INFO = await api.call('info'));

  /** 글쓰기 칸에 명령 넣기(봇을 부르지 않았으면 앞에 붙임) */
  function insertCmd(ta, w) {
    let text = cmd(w);
    const at = botAt();
    const has = new RegExp('(^|[^A-Za-z0-9_])' + at.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![A-Za-z0-9_])', 'i').test(ta.value);
    if (!has) text = at + ' ' + text;
    const a = ta.selectionStart, b = ta.selectionEnd;
    const before = ta.value.slice(0, a);
    ta.setRangeText((before && !/\s$/.test(before) ? ' ' : '') + text + ' ', a, b, 'end');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.focus();
  }
  /** 글쓰기 칸 아래 명령 고르기 */
  function openMenu(ta) {
    const form = ta.closest('form');
    if (!form) return;
    const old = form.querySelector('.gp-pop');
    if (old) { old.remove(); return; }
    const pop = document.createElement('div');
    pop.className = 'gp-pop';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', GP.name + ' 명령');
    const rows = [['시작', '이 타래에서 시작'], ['상태', '지금 장면과 고를 것 다시 보기'], ['다시', '처음부터 다시'], ['그만', '그만두기']];
    pop.innerHTML = `<div class="gp-pop-head"><b>${esc(GP.name)}</b><button type="button" class="link-btn" data-gp-pop="page">게임 설명</button><button type="button" class="gp-pop-x" data-gp-pop="close" aria-label="닫기">×</button></div>
      <ul class="gp-pop-list">${rows.map(([w, d]) => `<li><button type="button" data-gp-w="${w}"><code>${esc(cmd(w))}</code><span>${d}</span></button></li>`).join('')}</ul>
      <p class="gp-pop-note">선택지는 봇이 올린 장면 글 아래에서 고르거나 <code>${esc(cmd('1'))}</code>처럼 번호로 씁니다.</p>`;
    form.appendChild(pop);
    pop.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.gpW) { insertCmd(ta, b.dataset.gpW); pop.remove(); return; }
      if (b.dataset.gpPop === 'page') { pop.remove(); api.go('play', {}); return; }
      if (b.dataset.gpPop === 'close') pop.remove();
    });
    const first = pop.querySelector('[data-gp-w]');
    if (first) first.focus();
  }

  // ── 장면 글 아래: 지금 고를 수 있는 것 ──
  function postExtra(p) {
    const x = p.ext && p.ext[GP.id];
    if (!x || !x.cur) return '';
    if (x.ended) {
      return `<div class="gp-card gp-ended"><p class="gp-head"><span class="gp-name">${esc(GP.name)}</span> · 결말: ${esc(x.ended)}</p>
        <div class="gp-acts"><button type="button" class="gp-again" data-plugin-act="again">처음부터 다시 하기</button></div></div>`;
    }
    const list = Array.isArray(x.choices) ? x.choices : [];
    if (!list.length) return '';
    return `<div class="gp-card" role="group" aria-label="${esc(GP.name)} 선택지">
      <p class="gp-head"><span class="gp-name">${esc(GP.name)}</span>${x.scene ? ' · ' + esc(x.scene) : ''}</p>
      <div class="gp-choices">${list.map(c => `<button type="button" class="gp-choice" data-plugin-act="pick" data-n="${Number(c.n)}">
        <span class="gp-n" aria-hidden="true">${Number(c.n)}</span><span class="gp-l">${esc(c.label)}</span>${c.check ? `<span class="gp-chk">${esc(c.check)}</span>` : ''}</button>`).join('')}</div>
      <p class="gp-hint">고르면 답글 칸에 ${esc(cmd('번호'))}가 들어갑니다. 역극 글을 덧붙여 올리면 봇이 결과를 답합니다.</p>
    </div>`;
  }

  // ── 게임 화면 ──
  async function renderPage(box) {
    box.innerHTML = '<p class="hint-line">불러오는 중…</p>';
    let i, list;
    try { [i, list] = await Promise.all([info(), api.call('sessions')]); } catch (e) { box.innerHTML = `<p class="hint-line">${esc(api.errMsg(e))}</p>`; return; }
    const meta = [i.players && `인원 ${i.players}`, i.time && `시간 ${i.time}`, `장면 ${i.scenes}개 · 결말 ${i.endings}가지`, i.author && `만든 사람 ${i.author}`, `판 ${i.version}`].filter(Boolean);
    const live = list.filter(s => !s.ended), done = list.filter(s => s.ended);
    const card = s => `<li class="gp-sess">
        <div class="gp-sess-main">
          <p class="gp-sess-t">${esc(s.excerpt || '타래')}</p>
          <p class="gp-sess-m">${esc(api.auName(s.au))} · ${s.ended ? `결말: <b>${esc(s.ended)}</b>` : `<b>${esc(s.scene || '진행 중')}</b>`} · 선택 ${s.turn}번${s.players.length ? ' · ' + esc(s.players.join(', ')) : ''} · <time data-ts="${s.at}">${esc(api.relTime(s.at))}</time></p>
          ${s.stats.length ? `<p class="gp-sess-s">${s.stats.map(v => `${esc(v.label)} ${v.value}${v.max != null ? '/' + v.max : ''}`).join(' · ')}</p>` : ''}
        </div>
        <div class="gp-sess-acts"><button type="button" class="btn" data-gp-open="${s.root}">타래 보기</button>
          <button type="button" class="link-btn" data-gp-stop="${s.root}">그만두기</button></div>
      </li>`;
    box.innerHTML = `<div class="gp-page">
      <section class="gp-cover">
        <p class="gp-kicker">게임팩</p>
        <h2>${esc(i.name)}</h2>
        ${i.intro ? `<div class="gp-intro">${String(i.intro).split('\n').filter(Boolean).map(t => `<p>${esc(t)}</p>`).join('')}</div>` : `<p class="gp-intro">${esc(i.description || '')}</p>`}
        <p class="gp-meta">${meta.map(esc).join(' · ')}</p>
        ${i.vars.length ? `<p class="gp-meta">처음 값: ${i.vars.map(v => `${esc(v.label)} ${v.start}${v.max != null ? '/' + v.max : ''}`).join(' · ')}</p>` : ''}
      </section>
      <section class="gp-how">
        <h3>하는 법</h3>
        <ol>
          <li>타래에서 자동봇(${esc(botAt())})을 부르고 <code>${esc(cmd('시작'))}</code>을 씁니다. 글쓰기 칸의 [${esc(GP.tag)}] 단추로 넣을 수 있습니다. 새 글로 쓰면 그 글이 게임 타래가 됩니다.</li>
          <li>봇이 장면과 선택지를 답글로 올립니다. 장면 글 아래의 선택지를 누르면 답글 칸에 명령이 들어갑니다.</li>
          <li>장면에 맞춰 역극 글을 덧붙여 올리면, 봇이 판정 주사위를 굴리고 결과에 따라 다음 장면을 답합니다. 두 사람 누구나 고를 수 있습니다.</li>
          <li><code>${esc(cmd('상태'))}</code> 지금 장면 다시 보기, <code>${esc(cmd('다시'))}</code> 처음부터, <code>${esc(cmd('그만'))}</code> 그만두기.</li>
        </ol>
      </section>
      <section>
        <h3>진행 중인 게임 <small>${live.length}</small></h3>
        ${live.length ? `<ul class="gp-sesses">${live.map(card).join('')}</ul>` : api.emptyHTML('진행 중인 게임이 없습니다', `타래에서 ${botAt()} ${cmd('시작')}을 쓰면 여기에 보입니다.`)}
      </section>
      ${done.length ? `<section><h3>끝난 게임 <small>${done.length}</small></h3><ul class="gp-sesses">${done.map(card).join('')}</ul></section>` : ''}
      <details class="gp-dev"><summary>만든 사람용: 장면 지도와 검사 결과 <small>(줄거리가 보입니다)</small></summary><div class="gp-dev-body"></div></details>
    </div>`;
    box.querySelector('.gp-page').addEventListener('click', async e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.gpOpen) { api.openPost(Number(b.dataset.gpOpen)); return; }
      if (b.dataset.gpStop) {
        if (!(await api.confirm(`이 타래의 ‘${GP.name}’을(를) 그만둘까요? 지금까지의 진행이 지워지고, 타래의 글은 그대로 남습니다.`, '그만두기'))) return;
        b.disabled = true;
        try { await api.call('stop', Number(b.dataset.gpStop)); api.toast('그만두었습니다.'); await renderPage(box); } catch (err) { b.disabled = false; api.toast(api.errMsg(err)); }
      }
    });
    const dev = box.querySelector('.gp-dev');
    dev.addEventListener('toggle', async () => {
      if (!dev.open || dev.dataset.loaded) return;
      dev.dataset.loaded = '1';
      const body = dev.querySelector('.gp-dev-body');
      body.innerHTML = '<p class="hint-line">불러오는 중…</p>';
      try {
        const m = await api.call('map');
        body.innerHTML = `${m.errors.length ? `<ul class="gp-lint gp-lint-err">${m.errors.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
          ${m.warnings.length ? `<ul class="gp-lint">${m.warnings.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : '<p class="hint-line">검사에서 걸리는 것이 없습니다.</p>'}
          <ol class="gp-map">${m.scenes.map(s => `<li id="gp-s-${esc(s.id)}"${s.id === m.start ? ' class="gp-start"' : ''}><p><code>${esc(s.id)}</code> ${esc(s.title)}${s.end ? ` <b class="gp-endtag">결말: ${esc(s.end)}</b>` : ''}${s.id === m.start ? ' <b class="gp-starttag">시작</b>' : ''}</p>
            ${s.to.length ? `<ul>${s.to.map(t => `<li>${esc(t.how)} → <code>${esc(t.to)}</code></li>`).join('')}</ul>` : ''}</li>`).join('')}</ol>`;
      } catch (err) { body.innerHTML = `<p class="hint-line">${esc(api.errMsg(err))}</p>`; }
    });
  }

  return {
    composerTools: [{ label: GP.tag, title: `${GP.name}: 명령 넣기`, onClick: ta => openMenu(ta) }],
    postExtra,
    actions: {
      pick(el, post) { api.postAction('reply', post.id, { text: `${botAt()} ${cmd(el.dataset.n)} ` }); },
      again(el, post) { api.postAction('reply', post.id, { text: `${botAt()} ${cmd('다시')} ` }); },
    },
    pages: { play: { title: () => GP.name, render: box => renderPage(box) } },
    menu: [{ page: 'play', label: GP.name, icon: 'puzzle', desc: `게임팩 · ${cmd('시작')}으로 타래에서 시작` }],
  };
});
