// 리치 게임팩 도구 — 시나리오(pack.json) 하나로 게임팩 플러그인을 만듭니다.
//
//   node tools/gamepack.mjs new <id> [--name 이름] [--tag 태그]   새 게임팩(plugins/<id>/pack.json)을 표준 틀에서 만듭니다
//   node tools/gamepack.mjs check <id>                           판 검사(오류·경고·장면 수)
//   node tools/gamepack.mjs play <id> [--seed 7]                 터미널에서 놀아 보기(시작, 1, 2, 상태, 다시, 값, 끝)
//   node tools/gamepack.mjs play <id> --script "시작,1,2" [--seed 7]   정해진 명령으로 한 번에
//   node tools/gamepack.mjs play <id> --walk 500 [--seed 7]      아무렇게나 500판을 끝까지 놀아 결말 분포·막힘 찾기
//   node tools/gamepack.mjs build <id> | --all                   검사 후 plugin.json·server.js·client.js·style.css를 만들고 카탈로그에 올립니다
//   node tools/gamepack.mjs build --all --check                  만든 파일이 pack.json·엔진과 맞는지만 확인(저장소의 확인 작업이 씀)
//
// <id> 대신 플러그인 폴더 경로(plugins/gp-north-gate)를 써도 됩니다.
// 만든 뒤에는 따로 할 일이 없습니다(카탈로그 index.json의 판·해시까지 적습니다).
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as E from '../gamepack/engine.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GP = path.join(ROOT, 'gamepack');
const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf('--' + name); return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true) : null; };
const posArgs = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--') && ['name', 'tag', 'seed', 'script', 'walk'].includes(args[i - 1].slice(2))));
const [what, target] = posArgs;
const die = msg => { console.error('× ' + msg); process.exit(1); };

const dirOf = t => {
  if (!t) die('게임팩 id나 폴더를 적어 주세요. 예: node tools/gamepack.mjs check gp-north-gate');
  const d = fs.existsSync(t) && fs.statSync(t).isDirectory() ? path.resolve(t) : path.join(ROOT, 'plugins', t);
  return d;
};
function readPack(dir) {
  const f = path.join(dir, 'pack.json');
  if (!fs.existsSync(f)) die(`${path.relative(ROOT, f)}이(가) 없습니다.`);
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { die(`pack.json을 읽을 수 없습니다(JSON 형식 오류): ${e.message}`); }
}
function report(pack, dir, quiet) {
  const r = E.lint(pack);
  if (path.basename(dir) !== pack.id) r.errors.unshift(`폴더 이름(${path.basename(dir)})과 id(${pack.id})가 같아야 합니다.`);
  if (!quiet || r.errors.length) {
    r.errors.forEach(x => console.log('× ' + x));
    r.warnings.forEach(x => console.log('! ' + x));
  }
  if (!r.errors.length && !quiet) console.log(`✓ ${pack.name}(${pack.id} ${pack.version}): 장면 ${r.stats.scenes}개(첫 장면에서 닿는 것 ${r.stats.reachable}개), 결말 ${r.stats.endings}개, 값 ${r.stats.vars}개${r.warnings.length ? `, 경고 ${r.warnings.length}개` : ''}`);
  return r;
}

// ───── new ─────
function cmdNew() {
  const id = target;
  if (!E.ID_RE.test(String(id || ''))) die('id는 영문 소문자·숫자·-로 3~40자입니다. 게임팩은 gp-로 시작하면 좋습니다. 예: gp-snow-inn');
  const dir = path.join(ROOT, 'plugins', id);
  if (fs.existsSync(dir)) die(`plugins/${id}이(가) 이미 있습니다.`);
  const pack = JSON.parse(fs.readFileSync(path.join(GP, 'template', 'pack.json'), 'utf8'));
  pack.id = id;
  if (opt('name')) pack.name = String(opt('name'));
  if (opt('tag')) pack.tag = String(opt('tag'));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'pack.json'), JSON.stringify(pack, null, 2) + '\n');
  console.log(`✓ plugins/${id}/pack.json을 만들었습니다. 고친 뒤 check → play → build 순서로 진행하세요.`);
  report(pack, dir);
}

// ───── play ─────
const envFor = (rng, n) => ({ who: '시험', uid: 1, au: 0, rootId: 1, postId: 100 + n, now: Date.now(), rng });
async function cmdPlay() {
  const dir = dirOf(target);
  const pack = readPack(dir);
  if (report(pack, dir, true).errors.length) die('오류를 먼저 고쳐 주세요(check).');
  const seed = opt('seed');
  const rng = seed != null && seed !== true ? E.seededRng(Number(seed)) : (n => Math.floor(Math.random() * n));
  const walk = opt('walk');
  if (walk) return walkMany(pack, Number(walk === true ? 200 : walk), rng);
  let session = null, n = 0;
  const step = line => {
    const raw = String(line).trim();
    if (!raw) return true;
    if (['끝', 'q', 'quit', 'exit'].includes(raw)) return false;
    if (raw === '값') { console.log(session ? JSON.stringify(session.vars) : '(시작 전)'); return true; }
    const m = E.commandPattern(pack.tag).exec(raw.startsWith('[') ? raw : `[${pack.tag} ${raw}]`);
    if (!m) { console.log(`(알 수 없는 명령: ${raw}. 시작·숫자·상태·다시·그만·값·끝)`); return true; }
    const r = E.play(pack, session, E.parseCommand(m), envFor(rng, n++));
    if (r.changed) session = r.session;
    console.log('\n' + r.text.split('\n').map(x => '  ' + x).join('\n') + '\n');
    return true;
  };
  const script = opt('script');
  if (script && script !== true) { String(script).split(',').every(step); return; }
  console.log(`${pack.name} — 명령: 시작, 1·2·3…(고르기), 상태, 다시, 그만, 값(값 보기), 끝(나가기)`);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, prompt: '> ' });
  rl.prompt();
  for await (const line of rl) { if (!step(line)) break; rl.prompt(); }
  rl.close();
}
function walkMany(pack, times, rng) {
  const ends = new Map(), stuck = new Map(), visits = new Map();
  let long = 0;
  const onEnter = sid => visits.set(sid, (visits.get(sid) || 0) + 1);
  for (let t = 0; t < times; t++) {
    let r = E.play(pack, null, { kind: 'start' }, Object.assign(envFor(rng, 0), { onEnter }));
    let s = r.session, k = 0;
    for (; k < 300 && s && !s.ended; k++) {
      const list = E.offers(pack, s);
      if (!list.length) { stuck.set(s.scene, (stuck.get(s.scene) || 0) + 1); break; }
      r = E.play(pack, s, { kind: 'choose', n: list[rng(list.length)].n }, Object.assign(envFor(rng, k + 1), { onEnter }));
      s = r.session;
    }
    if (s && s.ended) ends.set(s.ended.title, (ends.get(s.ended.title) || 0) + 1);
    else if (k >= 300) long++;
  }
  console.log(`아무렇게나 ${times}판:`);
  [...ends].sort((a, b) => b[1] - a[1]).forEach(([k, v]) => console.log(`  결말 ‘${k}’ ${v}판 (${Math.round(100 * v / times)}%)`));
  if (long) console.log(`  ! 300번 골라도 끝나지 않은 판 ${long}판`);
  stuck.forEach((v, k) => console.log(`  × 장면 ‘${k}’에서 고를 것이 없어 멈춤 ${v}번`));
  const never = Object.keys(pack.scenes).filter(id => !visits.has(id));
  if (never.length) console.log(`  ! 한 번도 들르지 않은 장면: ${never.join(', ')}`);
  if (stuck.size) process.exitCode = 1;
}

// ───── build ─────
function engineSource() {
  // 엔진 파일 머리의 설명은 빼고 넣습니다
  const src = fs.readFileSync(path.join(GP, 'engine.js'), 'utf8');
  return src.replace(/^(\/\/[^\n]*\n)+\n/, '').trim();
}
function build(dir, checkOnly) {
  const pack = readPack(dir);
  const r = report(pack, dir, checkOnly);
  if (r.errors.length) die(`${pack.id || path.basename(dir)}: 오류가 있어 만들지 않았습니다.`);
  const meta = { id: pack.id, name: pack.name, tag: pack.tag };
  const server = fs.readFileSync(path.join(GP, 'server.tpl.js'), 'utf8')
    .replace('@@NAME@@', pack.name)
    .replace('/*@@ENGINE@@*/', () => `// ───── 게임팩 엔진 ${E.ENGINE_VERSION} (gamepack/engine.js) ─────\n${engineSource()}\n// ───── 엔진 끝 ─────`)
    .replace('/*@@PACK@@*/ null', () => JSON.stringify(pack, null, 2));
  const client = fs.readFileSync(path.join(GP, 'client.js'), 'utf8')
    .replace(/\/\*@@META@@\*\/ \{[^}]*\}/, () => JSON.stringify(meta));
  const manifest = {
    lychee: 1, id: pack.id, name: pack.name, version: pack.version, author: pack.author, description: pack.description,
    ...(pack.homepage ? { homepage: pack.homepage } : {}),
    kind: 'code', server: 'server.js', client: 'client.js', style: 'style.css', permissions: [],
    gamepack: { engine: E.ENGINE_VERSION, tag: pack.tag },
  };
  const files = {
    'server.js': server.endsWith('\n') ? server : server + '\n',
    'client.js': client,
    'style.css': fs.readFileSync(path.join(GP, 'style.css'), 'utf8'),
    'plugin.json': JSON.stringify(manifest, null, 2) + '\n',
  };
  if (checkOnly) {
    const stale = Object.keys(files).filter(f => !fs.existsSync(path.join(dir, f)) || fs.readFileSync(path.join(dir, f), 'utf8') !== files[f]);
    if (stale.length) { console.error(`× ${pack.id}: ${stale.join(', ')}이(가) pack.json·엔진과 다릅니다. node tools/gamepack.mjs build ${pack.id} 를 실행해 다시 만들어 주세요.`); return false; }
    console.log(`✓ ${pack.id}: 만든 파일이 pack.json·엔진과 맞습니다.`);
    return true;
  }
  Object.keys(files).forEach(f => fs.writeFileSync(path.join(dir, f), files[f]));
  // 카탈로그에 올리기(있으면 고침)
  const idxFile = path.join(ROOT, 'index.json');
  const index = JSON.parse(fs.readFileSync(idxFile, 'utf8'));
  const rel = path.relative(ROOT, dir).split(path.sep).join('/');
  const ent = { id: pack.id, name: pack.name, version: pack.version, kind: 'code', author: pack.author, description: pack.description, path: rel };
  const i = index.plugins.findIndex(x => x.id === pack.id);
  if (i >= 0) index.plugins[i] = Object.assign({}, index.plugins[i], ent); else index.plugins.push(Object.assign(ent, { sha256: {} }));
  fs.writeFileSync(idxFile, JSON.stringify(index, null, 2) + '\n');
  console.log(`✓ ${rel}: plugin.json·server.js·client.js·style.css를 만들었습니다(엔진 ${E.ENGINE_VERSION}).`);
  return true;
}
function cmdBuild() {
  let dirs;
  if (opt('all') || target === '--all') {
    dirs = fs.readdirSync(path.join(ROOT, 'plugins')).map(d => path.join(ROOT, 'plugins', d)).filter(d => fs.existsSync(path.join(d, 'pack.json')));
    if (!dirs.length) die('pack.json이 있는 게임팩이 없습니다.');
  } else dirs = [dirOf(target)];
  if (opt('check')) { if (!dirs.map(d => build(d, true)).every(Boolean)) process.exit(1); return; }
  dirs.forEach(d => build(d));
  const h = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'hash-index.mjs')], { stdio: 'inherit' });
  if (h.status !== 0) process.exit(h.status || 1);
}

switch (what) {
  case 'new': cmdNew(); break;
  case 'check': { const d = dirOf(target); if (report(readPack(d), d).errors.length) process.exit(1); break; }
  case 'play': await cmdPlay(); break;
  case 'build': cmdBuild(); break;
  default:
    console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').filter(l => l.startsWith('//')).slice(0, 12).map(l => l.slice(3)).join('\n'));
    if (what) process.exit(1);
}
