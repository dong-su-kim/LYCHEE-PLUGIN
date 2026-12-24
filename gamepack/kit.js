// 게임팩 만들기·자동 시험 — tools/gamepack.mjs(명령줄)와 maker/(제작 웹사이트)가 함께 씁니다.
// 파일을 읽거나 쓰지 않습니다. Node와 브라우저 어디서나 돕니다.
import * as E from './engine.js';

/** 엔진 파일 머리의 설명은 빼고 넣습니다 */
export const engineSource = src => src.replace(/^(\/\/[^\n]*\n)+\n/, '').trim();

/**
 * 시나리오(pack)로 플러그인 파일을 만듭니다: { 'server.js', 'client.js', 'style.css', 'plugin.json' }
 * parts: { engine, server, client, style } — gamepack/의 engine.js·server.tpl.js·client.js·style.css 내용
 */
export function buildFiles(pack, parts) {
  const meta = { id: pack.id, name: pack.name, tag: pack.tag };
  const server = parts.server
    .replace('@@NAME@@', () => String(pack.name).replace(/\s+/g, ' '))
    .replace('/*@@ENGINE@@*/', () => `// ───── 게임팩 엔진 ${E.ENGINE_VERSION} (gamepack/engine.js) ─────\n${engineSource(parts.engine)}\n// ───── 엔진 끝 ─────`)
    .replace('/*@@PACK@@*/ null', () => JSON.stringify(pack, null, 2));
  const client = parts.client
    .replace(/\/\*@@META@@\*\/ \{[^}]*\}/, () => JSON.stringify(meta));
  const manifest = {
    lychee: 1, id: pack.id, name: pack.name, version: pack.version, author: pack.author, description: pack.description,
    ...(pack.homepage ? { homepage: pack.homepage } : {}),
    kind: 'code', server: 'server.js', client: 'client.js', style: 'style.css', permissions: [],
    gamepack: { engine: E.ENGINE_VERSION, tag: pack.tag },
  };
  return {
    'server.js': server.endsWith('\n') ? server : server + '\n',
    'client.js': client,
    'style.css': parts.style,
    'plugin.json': JSON.stringify(manifest, null, 2) + '\n',
  };
}

/** 시험용 부르는 사람·시각 */
export const testEnv = (rng, n, who = '시험') => ({ who, uid: 1, au: 0, rootId: 1, postId: 100 + n, now: Date.now(), rng });

/** 아무렇게나 times판을 끝까지 놀기: { times, ends: [[결말, 판 수]], stuck: [[장면, 번]], long(300번 골라도 안 끝난 판), never: [장면] } */
export function walk(pack, times, rng) {
  const ends = new Map(), stuck = new Map(), visits = new Set();
  let long = 0;
  const onEnter = sid => visits.add(sid);
  for (let t = 0; t < times; t++) {
    let r = E.play(pack, null, { kind: 'start' }, Object.assign(testEnv(rng, 0), { onEnter }));
    let s = r.session, k = 0;
    for (; k < 300 && s && !s.ended; k++) {
      const list = E.offers(pack, s);
      if (!list.length) { stuck.set(s.scene, (stuck.get(s.scene) || 0) + 1); break; }
      r = E.play(pack, s, { kind: 'choose', n: list[rng(list.length)].n }, Object.assign(testEnv(rng, k + 1), { onEnter }));
      s = r.session;
    }
    if (s && s.ended) ends.set(s.ended.title, (ends.get(s.ended.title) || 0) + 1);
    else if (k >= 300) long++;
  }
  return { times, ends: [...ends].sort((a, b) => b[1] - a[1]), stuck: [...stuck], long, never: Object.keys(pack.scenes).filter(id => !visits.has(id)) };
}
