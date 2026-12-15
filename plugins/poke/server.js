// 콕 찌르기 플러그인(서버)
// 두 사람 사이의 콕 찌르기는 저장소 값 하나(pair:<작은 번호>-<큰 번호>)에 둡니다.
// 페이스북처럼, 내가 찌른 뒤에는 상대가 되찌르거나 지울 때까지 다시 찌를 수 없습니다.
// 값: { from, to, at, au, n(이어서 주고받은 횟수), total(지금까지 찌른 횟수), cleared(받은 사람이 지움) }

const pairKey = (a, b) => 'pair:' + Math.min(a, b) + '-' + Math.max(a, b);
const otherOf = (key, me) => {
  const m = /^pair:(\d+)-(\d+)$/.exec(key);
  if (!m) return 0;
  const a = Number(m[1]), b = Number(m[2]);
  return a === me ? b : b === me ? a : 0;
};
/** 지금 내가 찌를 수 있는지: 아직 없음, 상대가 나를 찔렀음(되찌르기), 받은 사람이 지웠음 */
export function canPoke(rec, me) {
  return !rec || rec.cleared === true || Number(rec.to) === me;
}
function view(rec, other) {
  return {
    other, from: Number(rec.from), to: Number(rec.to), at: Number(rec.at) || 0, au: Number(rec.au) || 0,
    n: Number(rec.n) || 1, total: Number(rec.total) || 1, cleared: rec.cleared === true,
  };
}
async function memberArg(ctx, uid) {
  uid = Number(uid);
  if (!Number.isInteger(uid) || !ctx.isMember(uid)) throw new Error('멤버를 찾을 수 없습니다.');
  if (uid === ctx.me.id) throw new Error('자기 자신은 찌를 수 없습니다.');
  return uid;
}
/** 그 구분에서의 이름. ctx.persona가 없는 예전 리치에서는 아이디로 */
async function personaOf(ctx, uid, au) {
  if (typeof ctx.persona === 'function') return ctx.persona(uid, au);
  const u = (ctx.users || []).find(x => Number(x.id) === Number(uid));
  return u ? { displayName: '@' + u.handle, handle: u.handle, auName: '' } : null;
}
async function nameIn(ctx, uid, au) {
  const p = await personaOf(ctx, uid, au);
  return p ? p.displayName : '멤버';
}

export default {
  api: {
    /** 나와 다른 멤버 사이의 콕 찌르기들 */
    async state(ctx) {
      const me = ctx.me.id;
      const keys = (await ctx.kv.list('pair:')).filter(k => otherOf(k, me) && ctx.isMember(otherOf(k, me)));
      const got = keys.length ? await ctx.kv.getMany(keys) : {};
      return { me, pairs: keys.filter(k => got[k]).map(k => view(got[k], otherOf(k, me))) };
    },
    /** 콕 찌르기(상대가 나를 찔렀으면 되찌르기). au: 어느 구분의 이름으로 찌를지 */
    async poke(ctx, target, au) {
      const me = ctx.me.id;
      target = await memberArg(ctx, target);
      au = Number(au) || 0;
      if (!(await ctx.auOk(au))) au = 0;
      const key = pairKey(me, target);
      const rec = await ctx.kv.get(key);
      if (!canPoke(rec, me)) {
        throw new Error(`이미 콕 찔렀습니다. ${await nameIn(ctx, target, Number(rec.au) || 0)} 님이 되찌를 때까지 기다려 주세요.`);
      }
      const back = !!(rec && !rec.cleared && Number(rec.to) === me);
      const out = {
        from: me, to: target, at: ctx.now(), au,
        n: back ? (Number(rec.n) || 1) + 1 : 1,
        total: (rec ? Number(rec.total) || 0 : 0) + 1,
        cleared: false,
      };
      await ctx.kv.put(key, out);
      await ctx.touch();
      // 앱 알림(ctx.notify가 없는 예전 리치에서는 건너뜀: 상대 화면의 안내 띠와 메뉴 숫자로만 알림)
      if (typeof ctx.notify === 'function') {
        const who = await personaOf(ctx, me, au);
        const head = who && who.auName ? `[${who.auName}] ` : '';
        const name = who ? who.displayName : '멤버';
        ctx.notify(target, back
          ? `${head}${name} 님이 되찔렀습니다.${out.n > 2 ? ` ${out.n}번째 주고받는 중` : ''}`
          : `${head}${name} 님이 콕 찔렀습니다.`, { page: 'list' });
      }
      return view(out, target);
    },
    /** 받은 콕 찌르기 지우기(되찌르지 않고). 지우면 상대가 다시 찌를 수 있습니다 */
    async clear(ctx, other) {
      const me = ctx.me.id;
      other = await memberArg(ctx, other);
      const key = pairKey(me, other);
      const rec = await ctx.kv.get(key);
      if (!rec || rec.cleared || Number(rec.to) !== me) return rec ? view(rec, other) : null;
      const out = Object.assign({}, rec, { cleared: true, n: 0 });
      await ctx.kv.put(key, out);
      await ctx.touch();
      return view(out, other);
    },
  },
};
