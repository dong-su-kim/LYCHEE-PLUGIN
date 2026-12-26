# 게임팩 엔진과 틀

이 폴더는 모든 게임팩이 함께 쓰는 엔진(`engine.js`), 만들기·자동 시험(`kit.js`), 서버 틀(`server.tpl.js`), 화면(`client.js`, `style.css`), 시나리오 형식(`pack.schema.json`), 새 게임팩 틀(`template/pack.json`)입니다.

게임팩을 만들 때는 이 폴더를 고치지 않고 `plugins/gp-<이름>/pack.json`만 씁니다. 만드는 법은 저장소 `README.md`의 7장, AI에게 맡길 때 쓰는 프롬프트는 8장에 있습니다.

```bash
node tools/gamepack.mjs new gp-my-game --name "새 게임팩" --tag 게임
node tools/gamepack.mjs check gp-my-game
node tools/gamepack.mjs play gp-my-game --walk 1000
node tools/gamepack.mjs build gp-my-game
```

이 폴더를 고친 뒤에는 `engine.js`의 `ENGINE_VERSION`을 올리고 `node tools/gamepack.mjs build --all`로 모든 게임팩을 다시 만듭니다. 예전 `pack.json`이 그대로 동작해야 합니다.
