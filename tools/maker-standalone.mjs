// 게임팩 제작 웹사이트(maker/)를 HTML 파일 하나로 묶습니다. 서버 없이 파일을 열어 쓰거나 다른 곳에 올릴 때 씁니다.
// 쓰는 법: node tools/maker-standalone.mjs 게임팩-제작.html
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const out = process.argv[2];
if (!out) { console.error('× 만들 파일 이름을 적어 주세요. 예: node tools/maker-standalone.mjs 게임팩-제작.html'); process.exit(1); }

// 모듈마다 함수로 감싸 export한 이름을 돌려줍니다(이 저장소가 쓰는 export const·function·class, import * as·{ }만 다룸)
const mods = { 'gamepack/engine.js': 'm_engine', 'gamepack/kit.js': 'm_kit', 'maker/zip.js': 'm_zip', 'maker/model.js': 'm_model', 'maker/app.js': 'm_app' };
const js = Object.entries(mods).map(([file, name]) => {
  const names = [];
  const src = read(file)
    .replace(/^import (?:\* as (\w+)|(\{[^}]+\})) from '([^']+)';$/gm, (_, star, some, from) => `const ${star || some} = ${mods[path.posix.join(path.posix.dirname(file), from)]};`)
    .replace(/^export (const|function|class) (\w+)/gm, (_, kind, n) => { names.push(n); return `${kind} ${n}`; });
  if (/^(import|export) /m.test(src)) throw new Error(`${file}: 묶을 수 없는 import·export가 있습니다.`);
  return `const ${name} = (() => {\n${src}\nreturn { ${names.join(', ')} };\n})();`;
}).join('\n').replaceAll('import.meta.url', 'location.href');
const parts = { engine: 'gamepack/engine.js', server: 'gamepack/server.tpl.js', client: 'gamepack/client.js', style: 'gamepack/style.css', template: 'gamepack/template/pack.json', example: 'plugins/gp-example/pack.json' };
const data = JSON.stringify(Object.fromEntries(Object.entries(parts).map(([k, f]) => [k, read(f)]))).replaceAll('<', '\\u003c');
if (/<\/script/i.test(js)) throw new Error('스크립트 안에 </script가 있습니다.');
const html = read('maker/index.html')
  .replace('<link rel="stylesheet" href="style.css">', () => `<style>\n${read('maker/style.css')}</style>`)
  .replace('<script type="module" src="app.js"></script>', () => `<script>window.GP_PARTS = ${data};</script>\n<script type="module">\n${js}\n</script>`);
fs.writeFileSync(out, html);
console.log(`✓ ${out} (${Math.round(html.length / 1024)}KB)`);
