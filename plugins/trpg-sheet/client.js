// TRPG 시트(화면)
// - 기타 기능 → TRPG 시트: 구분마다 멤버의 캐릭터 시트(스탯·채팅 팔레트)를 보고, 내 시트를 고침
// - 글쓰기 칸의 [팔레트]: 그 글이 올라갈 구분의 내 채팅 팔레트에서 골라 넣음(@봇이 없으면 앞에 붙임)
// 판정은 자동봇이 서버에서 굴립니다(server.js 위쪽 설명).
lychee.plugin('trpg-sheet', api => {
  const esc = api.esc;
  const NAME_RE = /^[^\s{}[\]()<>=+\-*/:：,，!·]{1,20}$/u;
  const mineCache = new Map(); // 구분 → { sheet, from, at }
  const nf = n => Number(n).toLocaleString('ko-KR');

  // ── 스탯 글 ↔ 항목 ──
  /** 한 줄에 하나: '근력 60', 'HP 12/15', '근력: 60', '근력=60' */
  function parseItems(text) {
    const items = [], errs = [];
    String(text || '').replace(/\r/g, '').split('\n').forEach((raw, i) => {
      const line = raw.trim();
      if (!line || line.startsWith('#') || line.startsWith('//')) return;
      const m = /^(.+?)\s*(?:[:：=]|\s)\s*(-?\d{1,5})(?:\s*\/\s*(-?\d{1,5}))?$/u.exec(line);
      if (!m) { errs.push(`${i + 1}째 줄: ‘이름 값’ 또는 ‘이름 값/최대’로 적어 주세요.`); return; }
      const k = m[1].trim();
      if (!NAME_RE.test(k) || /^\d/.test(k) || /^\d*d\d/i.test(k) || /^cc/i.test(k)) { errs.push(`${i + 1}째 줄: 이름 ‘${k}’은(는) 쓸 수 없습니다(띄어쓰기·계산 기호 없이, 숫자·주사위·CC로 시작하지 않게).`); return; }
      if (items.some(x => x.k.toLowerCase() === k.toLowerCase())) { errs.push(`${i + 1}째 줄: ‘${k}’이(가) 두 번 있습니다.`); return; }
      const it = { k, v: Number(m[2]) };
      if (m[3] != null) it.max = Number(m[3]);
      items.push(it);
    });
    if (items.length > 100) errs.push('스탯은 100개까지 적을 수 있습니다.');
    return { items, errs };
  }
  const itemsText = items => (items || []).map(it => `${it.k} ${it.v}${it.max != null ? '/' + it.max : ''}`).join('\n');
  const paletteLines = s => String((s && s.palette) || '').split('\n').filter(l => l.trim());
  const valueHTML = it => `<b>${nf(it.v)}</b>${it.max != null ? `<small>/${nf(it.max)}</small>` : ''}`;
  const botAt = () => '@' + api.bot().handle;

  // ── 시트 화면 ──
  function auTabs(cur) {
    const list = [{ id: 0, name: '기본 구분' }].concat(api.aus());
    if (list.length < 2) return '';
    return `<div class="ts-aus" role="tablist" aria-label="구분">${list.map(a =>
      `<button type="button" role="tab" class="ts-au" data-ts-au="${a.id}" aria-selected="${a.id === cur}">${esc(a.name)}</button>`).join('')}</div>`;
  }
  function sheetCard(uid, au, sheet) {
    const p = api.persona(uid, au);
    const mine = api.me() && api.me().id === uid;
    const lines = paletteLines(sheet);
    const body = !sheet
      ? `<p class="ts-empty">${mine ? '아직 이 구분의 시트가 없습니다.' : '아직 시트가 없습니다.'}${au && mine ? ' 없으면 기본 구분 시트로 판정합니다.' : ''}</p>`
      : `${sheet.items.length ? `<dl class="ts-stats">${sheet.items.map(it => `<div class="ts-stat"><dt>${esc(it.k)}</dt><dd>${valueHTML(it)}</dd></div>`).join('')}</dl>` : '<p class="ts-empty">스탯이 없습니다.</p>'}
        ${lines.length ? `<details class="ts-pal-box"><summary>채팅 팔레트 ${lines.length}줄</summary><ul class="ts-pal-list">${lines.map(l => `<li><code>${esc(l)}</code></li>`).join('')}</ul></details>` : ''}`;
    return `<section class="ts-card" style="--c:${esc(p.color || 'var(--accent)')}">
      <header class="ts-card-head">${api.avatarHTML(uid, au, 'sm')}<div><b>${esc(p.displayName)}</b><small>@${esc(p.handle)}${sheet && sheet.at ? ` · ${esc(api.relTime(sheet.at))} 고침` : ''}</small></div>
        ${mine ? `<button type="button" class="btn" data-ts="edit">${sheet ? '시트 수정' : '시트 만들기'}</button>` : ''}</header>
      ${body}
    </section>`;
  }
  function helpHTML() {
    const at = esc(botAt());
    return `<details class="ts-help">
      <summary>판정하는 법</summary>
      <p>글에서 자동봇(<code>${at}</code>)을 부르고 아래처럼 쓰면, 글을 쓴 캐릭터(이 구분의 내 시트, 없으면 기본 구분 시트)의 값으로 굴려 답글로 답합니다.</p>
      <table class="ts-help-t"><tbody>
        <tr><td><code>[1d100&lt;={근력}]</code></td><td>근력 이하가 나오면 성공. <code>&lt;</code> <code>&gt;=</code> <code>&gt;</code> <code>=</code>도 씁니다</td></tr>
        <tr><td><code>[2d6+{근력}/2]</code></td><td>스탯을 넣어 계산(+ - * /, 나눗셈은 내림, 괄호)</td></tr>
        <tr><td><code>[CC&lt;={근력}]</code></td><td>크툴루의 부름 7판: 대성공·극단적 성공·어려운 성공·보통 성공·실패·대실패</td></tr>
        <tr><td><code>[CC(1)&lt;={근력}]</code></td><td>보너스 주사위 1개(페널티는 <code>CC(-1)</code>)</td></tr>
        <tr><td><code>[{HP}]</code></td><td>지금 값 보기(<code>[{HP} {MP}]</code>처럼 여러 개)</td></tr>
        <tr><td><code>:HP-3</code> <code>:SAN-1d6</code> <code>:행운=50</code></td><td>값 바꾸기(띄어쓰기 뒤나 줄 앞에)</td></tr>
      </tbody></table>
      <p>자주 쓰는 명령은 채팅 팔레트에 적어 두면 글쓰기 칸의 [팔레트]에서 골라 넣을 수 있습니다.</p>
    </details>`;
  }
  async function render(box, params) {
    const au = Number(params && params.au) || 0;
    box.innerHTML = `<div class="ts-page">${auTabs(au)}<div class="ts-list"><p class="hint-line">불러오는 중…</p></div>${helpHTML()}</div>`;
    let r;
    try { r = await api.call('list', au); } catch (e) { box.querySelector('.ts-list').innerHTML = api.emptyHTML(api.errMsg(e)); return; }
    const me = api.me() ? api.me().id : 0;
    // 내 시트를 맨 위로
    const rows = r.sheets.slice().sort((a, b) => (b.uid === me) - (a.uid === me));
    box.querySelector('.ts-list').innerHTML = rows.map(s => sheetCard(s.uid, au, s.sheet)).join('');
    const mineSheet = (r.sheets.find(s => s.uid === me) || {}).sheet || null;
    mineCache.set(au, { sheet: mineSheet, from: au, at: Date.now() });
    box.onclick = e => {
      const t = e.target.closest('[data-ts-au]');
      if (t) { api.go('sheets', { au: Number(t.dataset.tsAu) }, { replace: true }); return; }
      if (e.target.closest('[data-ts="edit"]')) openEditor(au, mineSheet, () => render(box, params));
    };
  }

  // ── 시트 고치기 ──
  async function openEditor(au, sheet, after) {
    let base = null;
    if (!sheet && au) { try { base = (await api.call('mine', 0)).sheet; } catch (e) { base = null; } }
    const ph = '근력 60\n민첩 55\nHP 12/12\nSAN 50/99';
    const palPh = '[CC<={근력}] 근력 판정\n[1d100<={민첩}] 회피\n[1d6+{피해보너스}] 주먹\n:HP-1';
    api.openModal(`${api.modalHead(`${au ? api.auName(au) : '기본 구분'} 시트`)}<form class="ts-form" novalidate>
      <label>스탯 <small>한 줄에 하나: 이름 값, 또는 이름 값/최대</small>
        <textarea name="items" rows="8" spellcheck="false" placeholder="${esc(ph)}">${esc(itemsText(sheet && sheet.items))}</textarea></label>
      <p class="ts-parse" aria-live="polite"></p>
      <label>채팅 팔레트 <small>한 줄에 명령 하나. 글쓰기 칸의 [팔레트]에서 골라 넣습니다</small>
        <textarea name="palette" rows="6" spellcheck="false" placeholder="${esc(palPh)}">${esc((sheet && sheet.palette) || '')}</textarea></label>
      ${base ? '<button type="button" class="link-btn" data-ts="copy-base">기본 구분 시트를 불러오기</button>' : ''}
      <p class="ts-err" role="alert"></p>
      <div class="ts-row"><button type="submit" class="btn btn-primary">저장</button><button type="button" class="btn" data-ts="cancel">취소</button>
        ${sheet ? '<button type="button" class="btn ts-del" data-ts="delete">시트 삭제</button>' : ''}</div>
    </form>`, box => {
      const form = box.querySelector('form');
      const f = form.elements;
      const parseLine = box.querySelector('.ts-parse');
      const showParse = () => {
        const r = parseItems(f.items.value);
        parseLine.classList.toggle('is-err', !!r.errs.length);
        parseLine.textContent = r.errs.length ? r.errs[0] + (r.errs.length > 1 ? ` 외 ${r.errs.length - 1}줄` : '') : `스탯 ${r.items.length}개`;
      };
      showParse();
      f.items.addEventListener('input', showParse);
      box.addEventListener('click', async e => {
        const b = e.target.closest('[data-ts]');
        if (!b) return;
        if (b.dataset.ts === 'cancel') api.closeModal();
        else if (b.dataset.ts === 'copy-base' && base) { f.items.value = itemsText(base.items); f.palette.value = base.palette || ''; showParse(); }
        else if (b.dataset.ts === 'delete') {
          if (!(await api.confirm('이 구분의 내 시트를 삭제할까요? 스탯과 채팅 팔레트가 지워집니다.', '삭제'))) return;
          try { await api.call('remove', au); mineCache.delete(au); api.closeModal(); api.toast('시트를 삭제했습니다.'); if (after) after(); } catch (ex) { api.toast(api.errMsg(ex)); }
        }
      });
      form.addEventListener('submit', async e => {
        e.preventDefault();
        const err = form.querySelector('.ts-err');
        const r = parseItems(f.items.value);
        if (r.errs.length) { err.textContent = r.errs[0]; return; }
        const btn = form.querySelector('[type=submit]');
        btn.disabled = true;
        err.textContent = '';
        try {
          const s = await api.call('save', au, { items: r.items, palette: f.palette.value });
          mineCache.set(au, { sheet: s, from: au, at: Date.now() });
          api.closeModal();
          api.toast('시트를 저장했습니다.');
          if (after) after();
        } catch (ex) { err.textContent = api.errMsg(ex); btn.disabled = false; }
      });
    });
  }

  // ── 글쓰기 칸의 팔레트 ──
  async function mySheet(au) {
    const c = mineCache.get(au);
    if (c && Date.now() - c.at < 60000) return c;
    const r = await api.call('mine', au);
    const v = { sheet: r.sheet, from: r.from, at: Date.now() };
    mineCache.set(au, v);
    return v;
  }
  function insertLine(ta, line) {
    let text = line.trim();
    const at = botAt();
    const has = new RegExp('(^|[^A-Za-z0-9_])' + at.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![A-Za-z0-9_])', 'i').test(ta.value);
    if (!has) text = at + ' ' + text;
    const a = ta.selectionStart, b = ta.selectionEnd;
    const before = ta.value.slice(0, a);
    ta.setRangeText((before && !/\s$/.test(before) ? ' ' : '') + text, a, b, 'end');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.focus();
  }
  async function openPalette(ta) {
    const form = ta.closest('form');
    if (!form) return;
    const old = form.querySelector('.ts-pop');
    if (old) { old.remove(); return; }
    const au = api.composerAu(ta);
    const pop = document.createElement('div');
    pop.className = 'ts-pop';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', '채팅 팔레트');
    pop.innerHTML = '<p class="hint-line">불러오는 중…</p>';
    form.appendChild(pop);
    let c;
    try { c = await mySheet(au); } catch (e) { pop.innerHTML = `<p class="hint-line">${esc(api.errMsg(e))}</p>`; return; }
    if (!pop.isConnected) return;
    const lines = paletteLines(c.sheet);
    const from = c.from !== au ? ` <small>(${esc(api.auName(c.from))} 시트)</small>` : '';
    pop.innerHTML = `<div class="ts-pop-head"><b>채팅 팔레트</b>${from}<button type="button" class="link-btn" data-ts-pop="sheet">시트 보기</button><button type="button" class="ts-pop-x" data-ts-pop="close" aria-label="닫기">×</button></div>
      ${lines.length ? `<ul class="ts-pop-list">${lines.map((l, i) => `<li><button type="button" data-ts-line="${i}">${esc(l)}</button></li>`).join('')}</ul>`
        : `<p class="hint-line">${c.sheet ? '채팅 팔레트가 비어 있습니다.' : '아직 시트가 없습니다.'} TRPG 시트에서 자주 쓰는 명령을 적어 두면 여기서 골라 넣을 수 있습니다.</p>`}
      ${c.sheet && c.sheet.items.length ? `<p class="ts-pop-sub">스탯 <small>누르면 {이름}을 넣습니다</small></p><div class="ts-pop-vars">${c.sheet.items.slice(0, 40).map(it => `<button type="button" data-ts-var="${esc(it.k)}">${esc(it.k)} <small>${nf(it.v)}</small></button>`).join('')}</div>` : ''}`;
    pop.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.tsLine != null) { insertLine(ta, lines[Number(b.dataset.tsLine)]); pop.remove(); return; }
      if (b.dataset.tsVar != null) {
        const a = ta.selectionStart, z = ta.selectionEnd;
        ta.setRangeText(`{${b.dataset.tsVar}}`, a, z, 'end');
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        ta.focus();
        return;
      }
      if (b.dataset.tsPop === 'close') { pop.remove(); ta.focus(); return; }
      if (b.dataset.tsPop === 'sheet') { pop.remove(); api.closeModal(); api.go('sheets', { au: c.from }); }
    });
    // Esc: 팔레트만 닫음(글쓰기 칸에 커서가 있어도, 새 글 창은 닫지 않음)
    const onKey = e => {
      if (!pop.isConnected) { form.removeEventListener('keydown', onKey, true); return; }
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      pop.remove();
      form.removeEventListener('keydown', onKey, true);
      ta.focus();
    };
    form.addEventListener('keydown', onKey, true);
    const first = pop.querySelector('button[data-ts-line], button[data-ts-pop="sheet"]');
    if (first) first.focus();
  }

  return {
    menu: [{ page: 'sheets', label: 'TRPG 시트', icon: 'dice', desc: '캐릭터 스탯·판정·채팅 팔레트' }],
    pages: {
      sheets: { title: () => 'TRPG 시트', render, refresh: render },
    },
    composerTools: [{ label: '팔레트', title: 'TRPG 채팅 팔레트(내 시트의 명령 넣기)', onClick: ta => openPalette(ta) }],
    // 시트가 바뀌었을 때(상대가 고침, 자동봇이 :HP-3으로 바꿈) 팔레트는 다시 받음
    onChange() { mineCache.clear(); },
  };
});
