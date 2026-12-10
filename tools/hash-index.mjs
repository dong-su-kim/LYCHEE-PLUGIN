// 카탈로그(index.json)에 플러그인 파일별 sha256을 적습니다.
// 리치의 [플러그인 설치]·[플러그인 모두 업데이트]는 받은 파일을 이 값과 맞춰 보고, 다르면 설치하지 않습니다.
// 쓰는 법: 플러그인 파일을 고친 뒤 node tools/hash-index.mjs   (값을 고쳐 씀)
//          node tools/hash-index.mjs --check                   (맞는지만 확인. 다르면 실패 — 저장소의 '카탈로그 해시 확인' 작업이 씀)
// 해시를 적는 파일: plugin.json과, plugin.json의 server·client·style에 적힌 파일
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHECK = process.argv.includes('--check');
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const index = JSON.parse(fs.readFileSync(path.join(ROOT, 'index.json'), 'utf8'));
const problems = [];

for (const ent of index.plugins) {
  const dir = path.join(ROOT, String(ent.path || ''));
  const pj = path.join(dir, 'plugin.json');
  if (!fs.existsSync(pj)) { problems.push(`${ent.id}: ${ent.path}/plugin.json이 없습니다.`); continue; }
  const m = JSON.parse(fs.readFileSync(pj, 'utf8'));
  if (m.id !== ent.id) problems.push(`${ent.id}: plugin.json의 id가 ${m.id}입니다.`);
  if (String(m.version || '') !== String(ent.version || '')) problems.push(`${ent.id}: 판이 다릅니다(index.json ${ent.version}, plugin.json ${m.version}).`);
  const want = { 'plugin.json': sha(pj) };
  for (const k of ['server', 'client', 'style']) {
    if (!m[k]) continue;
    const f = path.join(dir, String(m[k]));
    if (!fs.existsSync(f)) { problems.push(`${ent.id}: ${k} 파일(${m[k]})이 없습니다.`); continue; }
    want[m[k]] = sha(f);
  }
  if (JSON.stringify(ent.sha256 || null) !== JSON.stringify(want)) {
    if (CHECK) problems.push(`${ent.id}: 해시가 파일과 다릅니다. node tools/hash-index.mjs 를 실행해 고쳐 주세요.`);
    ent.sha256 = want;
  }
}

if (CHECK) {
  if (problems.length) { problems.forEach(p => console.error('× ' + p)); process.exit(1); }
  console.log(`카탈로그 해시가 모두 맞습니다(플러그인 ${index.plugins.length}개).`);
  process.exit(0);
}
if (problems.length) { problems.forEach(p => console.error('× ' + p)); process.exit(1); }

// 사람이 읽기 쉬운 모양으로 다시 씁니다: 한 플러그인에 세 줄(기본 정보 / 설명·경로 / 해시)
const v = x => JSON.stringify(x);
const pairs = (o, keys) => keys.filter(k => o[k] !== undefined).map(k => `${v(k)}: ${v(o[k])}`).join(', ');
const lines = index.plugins.map(ent => {
  const rest = Object.keys(ent).filter(k => !['description', 'path', 'sha256'].includes(k));
  const sh = '{ ' + Object.keys(ent.sha256).map(k => `${v(k)}: ${v(ent.sha256[k])}`).join(', ') + ' }';
  return `    { ${pairs(ent, rest)},\n      ${pairs(ent, ['description', 'path'])},\n      "sha256": ${sh} }`;
});
const head = Object.keys(index).filter(k => k !== 'plugins').map(k => `  ${v(k)}: ${v(index[k])},`).join('\n');
fs.writeFileSync(path.join(ROOT, 'index.json'), `{\n${head}\n  "plugins": [\n${lines.join(',\n')}\n  ]\n}\n`);
console.log(`카탈로그 해시를 적었습니다(플러그인 ${index.plugins.length}개).`);
