// 디스코드 기록 가져오기 플러그인(화면만)
// 디스코드의 '내 데이터 요청하기'로 받은 데이터 패키지(.zip) 또는 압축을 푼 messages.json을 이 브라우저에서 읽어,
// 고른 대화의 내 메시지를 원래 보낸 날짜의 글로 넣습니다(api.importPosts). 파일은 사이트에 올라가지 않습니다.
// [기타 기능]의 '디스코드 기록'에서 엽니다.

const TD = new TextDecoder();
let loose = {};    // 압축을 푼 파일을 나누어 고를 때 앞서 고른 것: { messages, channel, index, user }
let model = null;  // 읽은 기록
let running = false;
const DC_FILE = /(^|\/)c?\d{15,22}\/(messages|channel)\.json$/i;
// Messages/c<채널 번호>/messages.json·channel.json, Messages/index.json, Account/user.json(폴더 이름의 대소문자는 판마다 다름)
const WANT = name => DC_FILE.test(name) || /^([^/]+\/){1,2}(user|index)\.json$/i.test(name);
const MSG_FILE = /^messages?( ?\(\d+\)|[-_ ]\d+)?\.json$/i;
const nf = n => Number(n || 0).toLocaleString('ko-KR');
const pad = n => String(n).padStart(2, '0');
const isoDay = ts => { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const baseName = u => { const b = String(u || '').split('?')[0].split('/').pop() || ''; try { return decodeURIComponent(b); } catch (e) { return b; } };

/** zip은 끝의 목차만 읽고 필요한 파일만 꺼냅니다 */
async function scanZip(file, want) {
  const tailLen = Math.min(file.size, 65557);
  const tail = new Uint8Array(await file.slice(file.size - tailLen).arrayBuffer());
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail[i] === 0x50 && tail[i + 1] === 0x4b && tail[i + 2] === 5 && tail[i + 3] === 6) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('zip 파일을 읽지 못했습니다.');
  const tv = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  let count = tv.getUint16(eocd + 10, true);
  let cdSize = tv.getUint32(eocd + 12, true);
  let cdOff = tv.getUint32(eocd + 16, true);
  const BIG = 0xffffffff;
  if (count === 0xffff || cdSize === BIG || cdOff === BIG) {
    // ZIP64(4GB가 넘거나 파일이 65535개 넘는 아카이브): 끝 목차 바로 앞의 안내(20바이트)가 64비트 목차 자리를 알려 줌
    const at = file.size - tailLen + eocd - 20;
    const loc = at >= 0 ? new DataView(await file.slice(at, at + 20).arrayBuffer()) : null;
    if (loc && loc.getUint32(0, true) === 0x07064b50) {
      const ro = Number(loc.getBigUint64(8, true));
      const rec = new DataView(await file.slice(ro, ro + 56).arrayBuffer());
      if (rec.getUint32(0, true) === 0x06064b50) {
        count = Number(rec.getBigUint64(32, true));
        cdSize = Number(rec.getBigUint64(40, true));
        cdOff = Number(rec.getBigUint64(48, true));
      }
    }
  }
  const cd = new Uint8Array(await file.slice(cdOff, cdOff + cdSize).arrayBuffer());
  const cv = new DataView(cd.buffer, cd.byteOffset, cd.byteLength);
  const files = {};
  let p = 0;
  for (let i = 0; i < count && p + 46 <= cd.length; i++) {
    if (cv.getUint32(p, true) !== 0x02014b50) break;
    const method = cv.getUint16(p + 10, true);
    let csize = cv.getUint32(p + 20, true);
    let usize = cv.getUint32(p + 24, true);
    const nlen = cv.getUint16(p + 28, true), xlen = cv.getUint16(p + 30, true), clen = cv.getUint16(p + 32, true);
    let lho = cv.getUint32(p + 42, true);
    const name = TD.decode(cd.subarray(p + 46, p + 46 + nlen));
    if (csize === BIG || usize === BIG || lho === BIG) {
      // ZIP64 덧붙임 칸(0x0001): 넘친 값만 이 순서로 8바이트씩
      for (let e = p + 46 + nlen, end = e + xlen; e + 4 <= end;) {
        const tag = cv.getUint16(e, true), sz = cv.getUint16(e + 2, true);
        if (tag === 1) {
          let o = e + 4;
          if (usize === BIG) { usize = Number(cv.getBigUint64(o, true)); o += 8; }
          if (csize === BIG) { csize = Number(cv.getBigUint64(o, true)); o += 8; }
          if (lho === BIG) lho = Number(cv.getBigUint64(o, true));
          break;
        }
        e += 4 + sz;
      }
    }
    p += 46 + nlen + xlen + clen;
    if (name.endsWith('/') || !want(name)) continue;
    const lh = new DataView(await file.slice(lho, lho + 30).arrayBuffer());
    const start = lho + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
    const blob = file.slice(start, start + csize);
    let data = null;
    if (method === 0) data = new Uint8Array(await blob.arrayBuffer());
    else if (method === 8) {
      if (typeof DecompressionStream === 'undefined') throw new Error('이 브라우저는 zip을 바로 읽을 수 없습니다. 압축을 풀고 messages.json, channel.json, user.json을 선택해 주세요.');
      data = new Uint8Array(await new Response(blob.stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    }
    if (!data) continue;
    files[name] = data;
  }
  return files;
}

// ───── 디스코드 데이터 패키지 ─────
// 패키지에는 내가 보낸 메시지만 있고 답글 관계는 없습니다. 메시지마다 어느 대화(채널)인지 함께 보내면
// 서버가 같은 대화의 글을 쓴 시각 순으로 이어 타래로 만듭니다(두 사람이 각자 가져오면 주고받은 순서대로 합쳐짐).
const DC = 'https://discord.com/';
/** 디스코드 번호는 자바스크립트 숫자보다 커서(끝자리가 바뀜) 글자로 바꾼 뒤 읽습니다 */
function dcJson(bytes) {
  if (!bytes) return null;
  try { return JSON.parse(TD.decode(bytes).replace(/^\uFEFF/, '').replace(/("id"\s*:\s*)(\d{15,22})(?=\s*[,}\]])/gi, '$1"$2"')); } catch (e) { return null; }
}
/** 고른 파일에서 대화별 파일을 모읍니다. 압축을 푼 파일은 폴더가 달라 한 번에 못 고르므로 앞서 고른 것과 합칩니다 */
function discordFiles(raw) {
  const names = Object.keys(raw);
  const chans = new Map(); // 폴더 → { messages, channel }
  let base = null;
  names.forEach(k => {
    if (!DC_FILE.test(k)) return;
    const parts = k.split('/'), dir = parts.slice(0, -1).join('/');
    if (base === null) base = parts.slice(0, -2).join('/');
    if (!chans.has(dir)) chans.set(dir, { cid: parts[parts.length - 2].replace(/\D/g, '') });
    chans.get(dir)[/messages\.json$/i.test(k) ? 'messages' : 'channel'] = raw[k];
  });
  const find = f => { const k = names.filter(f).sort((a, b) => a.length - b.length)[0]; return k ? raw[k] : null; };
  const file = re => find(k => re.test(baseName(k)));
  const user = file(/^user\.json$/i);
  if (chans.size) {
    const index = find(k => /(^|\/)index\.json$/i.test(k) && k.split('/').slice(0, -1).join('/') === base);
    return { chans: Array.from(chans.values()), index: index || loose.index, user: user || loose.user };
  }
  // 압축을 푼 파일(폴더 없이 이름만). 같은 이름이 겹치면 기기가 'messages (1).json'처럼 바꾸기도 합니다
  const messages = file(MSG_FILE), channel = file(/^channel( ?\(\d+\)|[-_ ]\d+)?\.json$/i);
  loose = {
    messages: messages || loose.messages,
    channel: channel || (messages ? null : loose.channel), // 새 대화를 고르면 앞 대화의 channel.json은 쓰지 않음
    index: file(/^index\.json$/i) || loose.index, user: user || loose.user,
  };
  const L = loose, lack = !L.messages ? 'messages.json' : !L.channel ? '같은 폴더의 channel.json' : '';
  if (lack) throw new Error('이어서 ' + lack + '을 선택해 주세요. 앞서 선택한 파일은 그대로 사용합니다.');
  return { chans: [{ cid: '', messages: L.messages, channel: L.channel }], index: L.index, user: L.user };
}
const chanId = x => { const id = String((dcJson(x.channel) || {}).id || ''); return /^\d+$/.test(id) ? id : x.cid; };
/** index.json의 대화 이름: '채널, 서버'(한국어) 또는 'channel in server'(영어)면 서버 채널, 아니면 { dm: true } */
function dcTitle(t) {
  t = String(t || '');
  if (/^Direct Message with /i.test(t)) return { dm: true, name: t.replace(/^Direct Message with /i, '').replace(/#0$/, '') };
  const m = /^([\s\S]+) in ([\s\S]+)$/.exec(t) || /^([\s\S]+), ([\s\S]+)$/.exec(t);
  return m ? { dm: false, name: m[1], guild: m[2] } : { dm: true, name: t };
}
const titleLabel = t => { const x = dcTitle(t); return x.dm ? x.name || '알 수 없는 대화' : `${x.guild} › #${x.name}`; };
/** 쓴 시각: 메시지 번호에 들어 있는 시각(1/1000초, 시간대와 무관). 번호가 이상하면 Timestamp(UTC) */
function dcTime(id, stamp) {
  if (/^\d{15,22}$/.test(id)) return Number(BigInt(id) >> 22n) + 1420070400000;
  let t = String(stamp || '').trim().replace(' ', 'T');
  if (t && !/(Z|[+-]\d{2}:?\d{2})$/i.test(t)) t += 'Z';
  return Date.parse(t) || 0;
}
/** 디스코드 표기 → 사이트 표기: 멘션·이모지·시각 표시는 읽을 수 있는 글자로, 기울임(*글*, _글_)은 __글__로. 코드와 주소는 그대로 */
function dcText(raw, nameOf, chanOf) {
  return String(raw || '').replace(/\r\n?/g, '\n').split(/(```[\s\S]*?```|`[^`\n]+`|<?https?:\/\/[^\s>]+>?)/).map((part, i) => {
    if (i % 2) return /^<h/.test(part) && part.endsWith('>') ? part.slice(1, -1) : part;
    return part
      .replace(/<@!?(\d+)>/g, (_, id) => '@' + (nameOf(id) || '알 수 없는 사용자'))
      .replace(/<@&\d+>/g, '@역할')
      .replace(/<#(\d+)>/g, (_, id) => '#' + (chanOf(id) || '알 수 없는 채널'))
      .replace(/<a?(:\w+:)\d+>/g, '$1')
      .replace(/<t:(-?\d{1,12})(?::\w)?>/g, (_, t) => new Date(Number(t) * 1000).toLocaleString('ko-KR'))
      .replace(/<(\/[^:>\n]+):\d+>/g, '$1')
      .replace(/(^|[^\w\\])__(?=[^\s_])([^\n]*?[^\s_\\])__(?!\w)/g, '$1$2') // 밑줄 표시는 사이트에 없음
      .replace(/(^|[^\w\\])_(?=[^\s_])([^_\n]*[^\s_\\]|[^\s_\\])_(?!\w)/g, '$1__$2__')
      .replace(/(^|[^*\\])\*\*\*(?=[^\s*])([^*\n]*[^\s*\\]|[^\s*\\])\*\*\*(?!\*)/g, '$1**__$2__**')
      .replace(/(^|[^*\\])\*(?=[^\s*])([^*\n]*[^\s*\\]|[^\s*\\])\*(?!\*)/g, '$1__$2__')
      .replace(/\\([*_~`|>\\])/g, '$1');
  }).join('');
}
function dcAttach(v) {
  return (Array.isArray(v) ? v.map(a => (a && typeof a === 'object' ? a.url || '' : a)) : String(v || '').split(/\s+/))
    .map(u => String(u || '')).filter(u => /^https?:\/\//.test(u)).map(u => {
      const name = baseName(u);
      const kind = /\.(png|jpe?g|gif|webp|avif|heic|bmp)$/i.test(name) ? '이미지' : /\.(mp4|mov|webm|mkv)$/i.test(name) ? '영상' : /\.(mp3|ogg|wav|m4a|flac)$/i.test(name) ? '오디오' : '첨부';
      return '[' + kind + ': ' + name.slice(0, 300) + ']';
    });
}

function parseDiscord(found) {
  const user = dcJson(found.user) || {};
  const uid = /^\d+$/.test(String(user.id || '')) ? String(user.id) : ''; // user.json이 없으면 ''(파일에는 본인 메시지만 있으므로 가져오는 사람의 글로 봄)
  const index = dcJson(found.index) || {};
  const names = new Map([[uid, user.global_name || user.username || '']]);
  [].concat(user.relationships || []).forEach(r => {
    const u = (r && r.user) || {};
    const id = String(u.id || (r && r.id) || '');
    if (id) names.set(id, u.global_name || u.username || '');
  });
  const nameOf = id => names.get(id) || '';
  const chans = found.chans.filter(x => x.messages).map(x => {
    const c = dcJson(x.channel) || {};
    const id = chanId(x);
    const guild = c.guild && c.guild.id ? c.guild : null;
    const title = dcTitle(index[id]);
    const others = [].concat(c.recipients || []).map(String).filter(r => /^\d+$/.test(r) && r !== uid);
    // DM 여부: 받는 사람이 있거나 종류가 DM(1)·그룹 DM(3). 어느 쪽인지 알 수 없으면 DM으로 봅니다(더 좁게 공개)
    const dm = !guild && !(!x.channel && !title.dm) && !/^(0|2|5|10|11|12|13|15|16|GUILD_\w+|\w+_THREAD)$/.test(String(c.type == null ? '' : c.type));
    const who = others.map(nameOf).filter(Boolean).join(', ') || title.name;
    const label = guild ? `${guild.name || '서버'} › #${c.name || '채널'}` : dm ? (c.name || who || '알 수 없는 상대') : title.dm ? (c.name || title.name || '알 수 없는 채널') : titleLabel(index[id]);
    return { id, dm, label, name: c.name || '', title: title.name, others, server: dm ? '' : (guild && guild.name) || title.guild || '알 수 없는 서버', messages: x.messages };
  }).filter(c => c.id);
  const byId = new Map(chans.map(c => [c.id, c]));
  const chanOf = id => (byId.has(id) ? byId.get(id).name : '') || dcTitle(index[id]).name;
  const posts = [];
  chans.forEach(c => {
    const list = dcJson(c.messages);
    c.messages = null;
    c.n = 0;
    // 서버 번호는 channel.json에만 있습니다. 파일이 있든 없든 같은 메시지가 같은 주소가 되도록 넣지 않습니다
    const uri = DC + 'channels/@me/' + c.id;
    c.uri = uri;
    (Array.isArray(list) ? list : []).forEach(m => {
      if (!m) return;
      const get = (...ks) => { for (const k of ks) if (m[k] != null) return m[k]; return ''; };
      const id = String(get('ID', 'id'));
      const createdAt = dcTime(id, get('Timestamp', 'timestamp'));
      if (!/^\d+$/.test(id) || !(createdAt > 0)) return;
      const text = String(get('Contents', 'contents', 'Content', 'content'));
      const body = dcText(text, nameOf, chanOf).trim(), extra = dcAttach(get('Attachments', 'attachments')).join('\n');
      if (!body && !extra) return;
      const to = new Set(c.dm ? c.others : []);
      for (const x of text.matchAll(/<@!?(\d+)>/g)) if (x[1] !== uid) to.add(x[1]);
      posts.push({
        uri: uri + '/' + id, createdAt, vis: c.dm ? 'direct' : 'public', channel: uri, replyUri: '',
        mentions: Array.from(to).map(x => DC + 'users/' + x),
        body, extra,
      });
      c.n++;
    });
  });
  posts.sort((a, b) => a.createdAt - b.createdAt);
  return {
    uid, actorUri: uid ? DC + 'users/' + uid : '', name: String(user.global_name || user.username || ''), handle: String(user.username || ''),
    posts, chans: chans.filter(c => c.n).sort((a, b) => b.n - a.n),
  };
}

/** 고른 파일 → { chans, index, user }. 폴더를 고르면 파일마다 경로(webkitRelativePath)가 있습니다 */
async function readFiles(files) {
  const raw = {};
  for (const f of files) {
    const path = f.webkitRelativePath || '';
    if (path && !WANT(path) && !/^[^/]+\/[^/]+\.json$/i.test(path)) continue;
    if (/\.json$/i.test(f.name)) { raw[path || f.name] = new Uint8Array(await f.arrayBuffer()); continue; }
    if (path) continue;
    const head = new Uint8Array(await f.slice(0, 2).arrayBuffer());
    if (head[0] !== 0x50 || head[1] !== 0x4b) throw new Error('디스코드에서 받은 .zip 파일이나 .json 파일을 선택해 주세요.');
    Object.assign(raw, await scanZip(f, WANT));
  }
  if (!Object.keys(raw).some(k => DC_FILE.test(k) || MSG_FILE.test(baseName(k)) || /^(channel|user|index)\.json$/i.test(baseName(k)))) throw new Error('디스코드 메시지를 찾지 못했습니다. 데이터를 요청할 때 메시지를 포함했는지 확인해 주세요.');
  return discordFiles(raw);
}
function toModel(found) {
  const m = parseDiscord(found);
  if (!m.posts.length) throw new Error('가져올 메시지가 없습니다. 데이터를 요청할 때 메시지를 포함했는지 확인해 주세요.');
  return m;
}

lychee.plugin('discord-import', api => {
  const esc = api.esc;
  const $ = (s, el) => el.querySelector(s);

  function render(box) {
    if (typeof api.importPosts !== 'function') {
      box.innerHTML = api.emptyHTML('리치 업데이트가 필요합니다.', '이 플러그인은 2026년 12월 26일 이후의 리치에서 동작합니다.');
      return;
    }
    box.innerHTML = `<div class="page dci">
      <p class="lead">디스코드에서 받은 데이터 패키지를 선택하면 내 메시지를 원래 보낸 날짜의 글로 가져옵니다.</p>
      <ul class="imp-how">
        <li>디스코드의 ‘사용자 설정 → 데이터 및 개인정보 → 내 데이터 요청하기’에서 메시지를 포함해 요청하고, 메일로 받는 <b>.zip</b> 파일을 선택하세요.</li>
        <li>압축을 풀었다면 <b>[폴더 선택]</b>으로 전체 폴더를 선택하세요. 파일로 선택하려면 같은 폴더의 <b>messages.json</b>과 <b>channel.json</b>을 함께 선택하세요. <b>user.json</b>과 <b>index.json</b>은 없어도 됩니다.</li>
        <li>파일에는 <b>내가 보낸 메시지만</b> 있습니다. 상대도 자신의 계정으로 자신의 파일을 가져오면 두 사람의 메시지가 보낸 시각 순서로 이어집니다.</li>
      </ul>
      <p class="lead">파일은 이 브라우저에서만 읽고, 선택한 대화의 메시지만 사이트에 암호화하여 저장합니다.</p>
      <label class="drop">
        <input type="file" id="dci-file" multiple accept=".zip,.json,application/zip,application/json">
        <span class="btn btn-primary">파일 선택</span>
        <span class="drop-hint" id="dci-name">zip 또는 messages.json</span>
      </label>
      ${'webkitdirectory' in document.createElement('input') ? '<p class="dci-dir"><label class="btn dci-dirbtn">폴더 선택<input type="file" id="dci-dir" webkitdirectory multiple></label></p>' : ''}
      <p class="result" id="dci-status" role="status"></p>
      <div id="dci-options"></div>
    </div>`;
    const onPick = async e => {
      const files = Array.from(e.target.files || []);
      e.target.value = ''; // 같은 파일을 다시 고를 수 있게
      if (!files.length || running) return;
      const status = $('#dci-status', box);
      model = null;
      $('#dci-options', box).innerHTML = '';
      const dir = files[0].webkitRelativePath || '';
      $('#dci-name', box).textContent = dir ? dir.split('/')[0] : files.map(f => f.name).join(', ');
      status.textContent = '파일을 읽는 중…';
      try {
        const found = await readFiles(files);
        status.textContent = '';
        model = toModel(found);
        options(box);
      } catch (err) { status.textContent = api.errMsg(err); }
    };
    $('#dci-file', box).addEventListener('change', onPick);
    if ($('#dci-dir', box)) $('#dci-dir', box).addEventListener('change', onPick);
    if (model) options(box);
  }

  function options(box) {
    const m = model, out = $('#dci-options', box);
    const first = m.posts[0].createdAt, last = m.posts[m.posts.length - 1].createdAt;
    const aus = api.aus();
    // 서버별로 묶고 메시지가 많은 순으로. DM은 따로
    const byServer = new Map();
    m.chans.forEach(c => {
      if (!byServer.has(c.server)) byServer.set(c.server, { name: c.server || 'DM', dm: !c.server, n: 0, list: [] });
      const g = byServer.get(c.server);
      g.n += c.n;
      g.list.push(c);
    });
    const groups = Array.from(byServer.values()).sort((a, b) => b.n - a.n);
    out.innerHTML = `<div class="imp-card">
        <p class="imp-who">${m.uid ? `<b>${esc(m.name)}</b> <span class="handle">@${esc(m.handle)}</span>` : '<b>내 메시지</b>'}</p>
        <p class="imp-facts">보낸 메시지 ${nf(m.posts.length)}개, ${isoDay(first)} – ${isoDay(last)}${m.uid ? '' : '<br>user.json이 없어 누구의 기록인지 확인할 수 없습니다. 모두 내 글로 가져옵니다.'}</p>
      </div>
      <form class="stack dci-form" novalidate>
        <fieldset class="fs"><legend>가져올 대화</legend>
          ${m.chans.length > 8 ? '<input type="search" class="dci-q" placeholder="서버·채널 이름 검색" aria-label="서버·채널 이름 검색" autocomplete="off">' : ''}
          <div class="dci-chans">${groups.map(g => `<div class="dci-group">
            <label class="check dci-server"><input type="checkbox" class="dci-all"><span>${esc(g.name)} <small>${g.dm ? '대화' : '채널'} ${nf(g.list.length)}개, 메시지 ${nf(g.n)}개</small></span></label>
            ${g.list.map(c => `<label class="check dci-chan"><input type="checkbox" name="chan" value="${esc(c.uri)}"${m.chans.length === 1 ? ' checked' : ''}><span>${esc(g.dm ? c.label : '#' + (c.name || c.title || '알 수 없는 채널'))} <small>${c.others.length > 1 && c.dm ? '그룹 DM, ' : ''}${nf(c.n)}개</small></span></label>`).join('')}
          </div>`).join('')}</div>
          ${m.chans.some(c => !c.dm) ? '<p class="hint-line">서버 채널의 메시지는 멤버 모두에게 보입니다.</p>' : ''}
        </fieldset>
        <fieldset class="fs"><legend>기간</legend>
          <div class="row"><input type="date" name="from" aria-label="시작 날짜" value="${isoDay(first)}" min="${isoDay(first)}" max="${isoDay(last)}"><span>부터</span>
          <input type="date" name="to" aria-label="끝 날짜" value="${isoDay(last)}" min="${isoDay(first)}" max="${isoDay(last)}"><span>까지</span></div>
        </fieldset>
        <label>타래 나누기 <small>대화가 이 시간 이상 끊기면 새 타래로 나눕니다</small>
          <select name="gap"><option value="6">6시간</option><option value="24">하루</option><option value="72" selected>3일</option><option value="168">일주일</option><option value="0">나누지 않음</option></select></label>
        <p class="hint-line">두 사람이 다르게 선택하면 마지막에 가져온 사람의 값을 따릅니다. 같은 파일을 다시 가져와 이 값만 바꿀 수 있습니다.</p>
        ${aus.length ? `<label>구분<select name="au"><option value="0">기본</option>${aus.map(a => `<option value="${a.id}">${esc(a.name)}</option>`).join('')}</select></label>` : ''}
        ${m.chans.some(c => c.dm) ? `<label class="check"><input type="checkbox" name="dmonly" checked><span>DM은 당사자에게만 표시</span></label>
        <p class="hint-line">상대가 자신의 디스코드 기록을 가져온 뒤부터 두 사람의 홈과 프로필에 보입니다. 그 전에는 나만 검색으로 찾을 수 있습니다. 체크를 해제하면 바로 멤버 모두에게 보입니다. 나중에 바꾸려면 가져온 글을 삭제하고 다시 가져와야 합니다.${m.chans.some(c => c.dm && (!m.uid || !c.others.length)) ? ' user.json이나 channel.json이 없으면 상대가 가져온 뒤에도 일부가 보이지 않을 수 있습니다.' : ''}</p>` : ''}
        <div class="dci-preview"></div>
        <div class="row"><button type="submit" class="btn btn-primary dci-go">가져오기</button></div>
        <progress class="dci-prog" max="1" value="0" hidden></progress>
        <p class="result dci-result" role="status"></p>
      </form>`;
    const form = $('.dci-form', out);
    const pick = () => {
      const f = form.elements;
      const uris = new Set(Array.from(form.querySelectorAll('[name=chan]:checked'), i => i.value));
      const from = f.from.value ? new Date(f.from.value + 'T00:00:00').getTime() : 0;
      const to = f.to.value ? new Date(f.to.value + 'T23:59:59.999').getTime() : Infinity;
      return { uris, list: m.posts.filter(p => uris.has(p.channel) && p.createdAt >= from && p.createdAt <= to) };
    };
    const text = p => [p.body, p.extra].filter(Boolean).join('\n\n');
    const update = () => {
      if (running) return;
      const { uris, list } = pick(), btn = $('.dci-go', form);
      btn.disabled = !list.length;
      btn.textContent = list.length ? nf(list.length) + '개 가져오기' : uris.size ? '가져올 메시지가 없습니다' : '가져올 대화를 선택하세요';
      const sample = list.slice(-3).reverse();
      $('.dci-preview', form).innerHTML = sample.length ? `<p class="imp-count">최근 메시지 미리보기</p><div class="dci-sample">${sample.map(p => `<div><small>${esc(api.fullTime(p.createdAt))}</small><div class="dci-text">${api.renderText(text(p))}</div></div>`).join('')}</div>` : '';
    };
    // 서버 체크: 그 서버의 채널을 모두 고르거나 해제(검색 중이면 보이는 채널만). 일부만 골랐으면 가운데 줄로 표시
    const syncAll = () => form.querySelectorAll('.dci-group').forEach(g => {
      const list = Array.from(g.querySelectorAll('.dci-chan')).filter(x => !x.hidden).map(x => $('input', x));
      const on = list.filter(i => i.checked).length, all = $('.dci-all', g);
      all.checked = !!list.length && on === list.length;
      all.indeterminate = on > 0 && on < list.length;
    });
    form.addEventListener('change', e => {
      if (e.target.classList.contains('dci-all')) e.target.closest('.dci-group').querySelectorAll('.dci-chan').forEach(x => { if (!x.hidden) $('input', x).checked = e.target.checked; });
      syncAll();
      update();
    });
    const search = $('.dci-q', form);
    if (search) {
      search.addEventListener('input', () => {
        const w = search.value.trim().toLowerCase();
        const has = el => el.textContent.toLowerCase().indexOf(w) >= 0;
        form.querySelectorAll('.dci-group').forEach((g, i) => {
          const whole = !w || groups[i].name.toLowerCase().indexOf(w) >= 0;
          const list = Array.from(g.querySelectorAll('.dci-chan'));
          list.forEach(x => { x.hidden = !whole && !has(x); });
          g.hidden = list.every(x => x.hidden);
        });
        syncAll();
      });
      search.addEventListener('keydown', e => { if (e.key === 'Enter') e.preventDefault(); });
    }
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const f = form.elements, { list } = pick();
      if (running || !list.length) return;
      const btn = $('.dci-go', form), prog = $('.dci-prog', form), res = $('.dci-result', form);
      const dmOnly = !f.dmonly || f.dmonly.checked;
      running = true;
      btn.disabled = true;
      prog.hidden = false;
      prog.max = list.length;
      prog.value = 0;
      res.textContent = `보내는 중… 0 / ${nf(list.length)}`;
      try {
        const r = await api.importPosts({ actorUri: m.actorUri || DC + 'users/site-' + api.me().id, src: 'discord', au: f.au ? Number(f.au.value) : 0, gap: Number(f.gap.value) },
          list.map(p => ({ uri: p.uri, createdAt: p.createdAt, content: text(p), cw: '', visibility: p.vis === 'direct' && !dmOnly ? 'public' : p.vis, mentions: p.mentions, replyUri: '', channel: p.channel })),
          (k, n) => { prog.value = k; res.textContent = k < n ? `보내는 중… ${nf(k)} / ${nf(n)}` : '타래 연결 중…'; });
        res.textContent = `새로 ${nf(r.added)}개를 가져왔습니다.${r.skipped ? ` 이미 있던 ${nf(r.skipped)}개는 건너뛰었습니다.` : ''}${dmOnly && list.some(p => p.vis === 'direct') ? ' 당사자에게만 표시하는 DM은 상대가 자신의 디스코드 기록을 가져온 뒤부터 홈과 프로필에 보입니다.' : ''}`;
      } catch (err) {
        res.textContent = api.errMsg(err) + (err && err.added ? ` 그 전까지 ${nf(err.added)}개는 저장되었습니다. 같은 파일로 다시 가져오면 빠진 메시지만 이어서 저장합니다.` : '');
      } finally {
        running = false;
        btn.disabled = false;
        prog.hidden = true;
      }
    });
    syncAll();
    update();
  }

  return {
    pages: { import: { title: '디스코드 기록 가져오기', render, refresh() { /* 고르던 것을 그대로 둠 */ } } },
    menu: [{ page: 'import', label: '디스코드 기록', icon: 'books', desc: '디스코드에서 받은 내 메시지를 글로 가져오기' }],
  };
});
