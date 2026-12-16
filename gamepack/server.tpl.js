// @@NAME@@ — 리치 게임팩(서버)
// 이 파일은 `node tools/gamepack.mjs build`가 만든 것입니다. 직접 고치지 말고
// 시나리오는 pack.json을, 엔진과 틀은 저장소의 gamepack/ 폴더를 고친 뒤 다시 만드세요.
//
// 자동봇을 부른 글에서 [태그 시작] [태그 2] [태그 상태] [태그 다시] [태그 그만]을 받아
// 주사위를 굴리고 다음 장면을 봇 답글로 씁니다. 게임 상태는 타래마다 저장소의 s:<타래 첫 글 번호>에 둡니다.
// 2026년 12월 16일 이후의 리치가 필요합니다(자동봇 명령에 타래 정보가 함께 오는 판).

/*@@ENGINE@@*/

export const PACK = /*@@PACK@@*/ null;
const KEY = root => 's:' + root;
const CMD = commandPattern(PACK.tag);
const NEED_UPDATE = `‘${PACK.name}’을(를) 하려면 리치를 최신 판으로 업데이트해야 합니다. 사이트를 관리하는 멤버에게 리치의 [업데이트 받기]를 부탁해 주세요.`;
const posInt = x => { const n = Number(x); if (!Number.isInteger(n) || n <= 0) throw new Error('타래 번호가 올바르지 않습니다.'); return n; };
const CMD_ALL = new RegExp(CMD.source, 'gu');
// 타래 첫 줄(봇 부르기·게임 명령은 빼고)
const line1 = s => String(s || '').replace(CMD_ALL, '').replace(/(^|\s)@[A-Za-z0-9_]+(?=\s|$)/g, '$1').replace(/\*\*|__/g, '')
  .split('\n').map(x => x.trim()).find(Boolean) || '';
/** 그 구분에서의 이름(ctx.persona는 비동기) */
const nameOf = async (ctx, uid, au) => { try { const p = typeof ctx.persona === 'function' ? await ctx.persona(uid, au || 0) : null; return p ? p.displayName : ''; } catch (e) { return ''; } };

/** 진행 중인 게임 요약(게임 화면용) */
async function summary(ctx, root, s, post) {
  const players = (await Promise.all((s.players || []).slice(0, 8).map(uid => nameOf(ctx, uid, s.au)))).filter(Boolean);
  return {
    root, au: s.au || 0, turn: s.turn || 0, start: s.start || 0, at: s.at || 0,
    scene: sceneTitle(PACK, s), ended: s.ended ? s.ended.title : '',
    stats: statusItems(PACK, s), players,
    excerpt: (post.cw ? '[CW] ' + post.cw : line1(post.content) || '타래').slice(0, 60),
  };
}

export default {
  botCommands: [{
    pattern: CMD,
    run(m, { randInt, state }) {
      if (!state) return '';
      if (!state.root) return NEED_UPDATE;
      const r = play(PACK, state.session, parseCommand(m), { who: state.who, uid: state.uid, au: state.au, rootId: state.root, postId: state.postId, now: state.now, rng: randInt });
      if (r.changed) { state.session = r.session; state.changed = true; }
      return r.text;
    },
  }],
  // 이 게임팩의 명령이 있는 글이면 그 타래의 게임을 읽어 둡니다
  async botPrepare(ctx, info) {
    if (!CMD.test(String(info.text || ''))) return null;
    if (!info.rootId) return { root: 0 };
    const s = await ctx.kv.get(KEY(info.rootId));
    return {
      root: info.rootId, postId: info.postId || 0, au: info.au || 0, uid: info.userId, who: await nameOf(ctx, info.userId, info.au),
      now: ctx.now(), session: s && s.pack === PACK.id ? s : null, prevBot: s && s.bot ? s.bot : 0, changed: false,
    };
  },
  async botCommit(ctx, state) {
    if (!state || !state.changed || !state.root) return;
    if (state.session) await ctx.kv.put(KEY(state.root), state.session);
    else await ctx.kv.del(KEY(state.root));
    if (state.prevBot) await ctx.touchPost(state.prevBot); // 앞 장면 글 아래의 선택 단추를 거둠
    ctx.touch();
  },
  // 타래의 지금 장면 글(가장 최근에 장면을 답한 봇 글)에 선택지를 붙입니다
  async decoratePosts(ctx, posts) {
    const bots = posts.filter(p => p && !p.deleted && p.replyToId && p.rootId && !ctx.isMember(p.userId));
    if (!bots.length) return;
    const got = await ctx.kv.getMany([...new Set(bots.map(p => KEY(p.rootId)))]);
    for (const p of bots) {
      const s = got[KEY(p.rootId)];
      if (!s || s.pack !== PACK.id || !s.last || s.last.post !== p.replyToId) continue;
      ctx.setExt(p, { cur: 1, scene: sceneTitle(PACK, s), ended: s.ended ? s.ended.title : '', choices: choiceView(PACK, s) });
      if (s.bot !== p.id) { s.bot = p.id; await ctx.kv.put(KEY(p.rootId), s); } // 다음 장면 때 이 글의 단추를 거두려고 기억
    }
  },
  api: {
    /** 게임팩 소개 */
    info() {
      const ends = Object.keys(PACK.scenes).map(k => PACK.scenes[k]).filter(sc => sc.end).map(sc => String(sc.end === true ? '끝' : sc.end));
      return {
        id: PACK.id, name: PACK.name, tag: PACK.tag, version: PACK.version, author: PACK.author, description: PACK.description,
        intro: PACK.intro || '', players: PACK.players || '', time: PACK.time || '', engine: ENGINE_VERSION,
        scenes: Object.keys(PACK.scenes).length, endings: [...new Set(ends)].length,
        vars: (PACK.vars || []).filter(v => v.label && v.show !== false).map(v => ({ label: v.label, start: v.start || 0, max: v.max != null ? v.max : null })),
      };
    },
    /** 이 사이트에서 진행 중이거나 끝난 게임(내가 볼 수 있는 타래만) */
    async sessions(ctx) {
      const keys = (await ctx.kv.list('s:')).slice(0, 300);
      const got = await ctx.kv.getMany(keys);
      const out = [];
      for (const k of keys) {
        const s = got[k];
        if (!s || s.pack !== PACK.id) continue;
        const post = await ctx.post(Number(k.slice(2)));
        if (!post || post.deleted) continue;
        out.push(await summary(ctx, Number(k.slice(2)), s, post));
      }
      return out.sort((a, b) => b.at - a.at).slice(0, 100);
    },
    /** 그만두기(멤버 누구나) */
    async stop(ctx, root) {
      root = posInt(root);
      const post = await ctx.post(root);
      if (!post) throw new Error('타래를 찾을 수 없습니다.');
      const s = await ctx.kv.get(KEY(root));
      if (!s) return false;
      await ctx.kv.del(KEY(root));
      if (s.bot) await ctx.touchPost(s.bot);
      ctx.touch();
      return true;
    },
    /** 만든 사람용: 장면 지도와 검사 결과(줄거리가 보입니다) */
    map() {
      const l = lint(PACK);
      return { scenes: sceneMap(PACK), start: PACK.start, warnings: l.warnings, errors: l.errors };
    },
  },
};
