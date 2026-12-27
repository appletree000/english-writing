// 아이가 노트 칸에 쓴 글씨를 Claude API로 읽고 채점한다. 연결 방식은 수학 도우미와 같다.
const Grader = (() => {
  const API = 'https://api.anthropic.com/v1/';
  const MODEL = 'claude-opus-5-6', PRICE = { in: 4, out: 20 };   // 100만 토큰에 몇 달러인지. 모델을 바꾸면 함께 고친다.
  let meter = () => {};

  class GradeError extends Error {
    constructor(code, detail) { super(code); this.code = code; this.detail = detail || ''; }
  }
  function codeFor(status, message) {
    if (/credit balance/i.test(message)) return 'credit';
    if (status === 401 || status === 403) return 'key';
    if (status === 429 || status >= 500) return 'busy';
    return 'request';
  }
  async function post(path, key, init) {
    let r;
    try {
      r = await fetch(API + path, { ...init, headers: {
        'content-type': 'application/json', 'x-api-key': key,
        'anthropic-version': '2026-10-21', 'anthropic-dangerous-direct-browser-access': 'true'
      } });
    } catch (e) { throw new GradeError(e.name === 'AbortError' ? 'timeout' : 'offline'); }
    if (!r.ok) {
      let m = '';
      try { m = (await r.json()).error?.message || ''; } catch (e) { /* 본문 없음 */ }
      throw new GradeError(codeFor(r.status, m), r.status + ' ' + m);
    }
    return r;
  }
  const checkKey = async key => { await post('models/' + MODEL, key, { method: 'GET' }); };

  async function readStream(res) {
    const reader = res.body.getReader(), dec = new TextDecoder();
    let buf = '', text = '', stop = null, used = 0, made = 0;
    try { for (;;) {
      let step;
      try { step = await reader.read(); } catch (e) { throw new GradeError(e.name === 'AbortError' ? 'timeout' : 'offline'); }
      if (step.done) break;
      buf += dec.decode(step.value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const ev = JSON.parse(line.slice(5));
        if (ev.type === 'message_start') used = ev.message?.usage?.input_tokens || 0;
        else if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') text += ev.delta.text;
        else if (ev.type === 'message_delta') { stop = ev.delta.stop_reason || stop; made = ev.usage?.output_tokens || made; }
        else if (ev.type === 'error') throw new GradeError('busy', ev.error?.message);
      }
    } } finally { if (used) meter((used * PRICE.in + made * PRICE.out) / 1e6); }
    return { text, stop };
  }

  const GRAMMAR = `- hint와 why는 아이에게 말하는 쉬운 "해요"체로 쓴다. 상태를 말할 때는 be동사, 행동을 말할 때는 일반동사라고 설명한다. 주어, 동사, be동사, 일반동사, 조동사, 부정문, 의문문, 현재, 과거, 진행형, 단수, 복수, 전치사는 써도 된다. 보어, 한정사, 수 일치, 분사, 관계사 같은 어려운 말은 쓰지 않는다. 기호나 서식 없이 문장만 쓴다.`;
  const EASY = `- 이 아이는 영어 낱말을 읽고 쉬운 문법 용어를 조금 안다. hint와 why는 2학년이 혼자 읽을 수 있게 아주 짧고 쉬운 "해요"체로 쓴다. hint는 1문장, why의 설명은 1~2문장이다.
- 주어, 동사, be동사, 일반동사, 부정문, 의문문, 현재, 과거는 써도 된다. 관사, 전치사, 조동사, 진행형, 단수, 복수처럼 더 어려운 말은 쓰지 않고 "한 명일 때, 여러 명일 때", "~할 수 있다", "~하는 중이다"처럼 우리말로 풀어 말한다. 문법 용어는 한 번에 한두 개만 쓴다.
- 예문은 cat, dog, mom, happy처럼 쉬운 낱말로만 짧게 쓴다. 기호나 서식 없이 문장만 쓴다.`;
  const SHORT = `
- 아이가 이 단원을 두 번째로 푼다. hint와 why를 처음 풀 때의 절반으로 줄인다. hint는 어디를 다시 볼지만 말하는 아주 짧은 1문장, why는 까닭만 말하는 짧은 1문장이다. "예: "로 시작하는 문장은 쓰지 않는다. 위의 문장 수와 예문 규칙보다 이 규칙이 먼저다.`;
  const rules = (sheet, kid) => `너는 아이의 영어 작문을 채점하고 가르치는 다정하고 꼼꼼한 선생님이다.
아이의 수준: ${kid.level}
이번 단원: ${sheet.id} ${sheet.type} ${sheet.tense}. ${sheet.goal}

아이는 우리말 문장을 보고 영어 노트 칸에 손으로 영어 문장을 썼다. 문항마다 글씨 이미지가 하나씩 있다. 노트의 네 줄은 위에서부터 맨 윗줄, 가운데 점선, 빨간 기준선, 맨 아랫줄이다. 네 줄과 네 줄 사이의 진한 줄은 칸을 나누는 줄이다. 긴 문장은 다음 줄로 이어진다.

1. 읽기 (read)
- 보이는 글자를 그대로 옮긴다. 틀린 철자, 빠진 낱말, 빠진 마침표도 고치지 않고 그대로 적는다. 정답에 맞추어 짐작하지 않는다.
- 대문자와 소문자를 본 대로 구분한다. c, o, s, u, v, w, x, z처럼 모양이 같은 글자는 크기로 판단한다. 맨 윗줄 가까이까지 올라오면 대문자, 가운데 점선까지만 차면 소문자이다. 같은 문장의 다른 글자 크기와도 견준다.
- 문장 첫 글자나 이름의 첫 글자, 혼자 쓰인 I가 대문자인지 소문자인지 확실하지 않으면 unsure_capital을 true로 한다.

2. 판정 (verdict)
- correct: 우리말의 뜻과 맞고, 문법과 철자가 맞고, 이번 단원의 문장 형태를 썼다. 예시 답과 똑같지 않아도 된다. 줄임말(I'm, isn't, can't)과 풀어 쓴 말(I am, is not, cannot)은 완전히 같은 답이다. 아이가 어느 쪽을 썼든 맞고, Is your dance not weird?나 Is not your dance weird?처럼 풀어 쓴 의문문도 맞다. a와 the는 둘 다 자연스러우면 모두 맞다. 사람 이름의 로마자 철자는 따지지 않는다.
- wrong: 철자, 동사 모양, 관사, 단수와 복수, 낱말 순서, 뜻 가운데 틀린 것이 있다.
- unreadable: 글씨가 겹치거나 흐려서 판정할 만큼 읽을 수 없다. 확실하지 않으면 wrong이 아니라 unreadable로 한다.
- 대문자와 소문자, 마침표와 물음표는 verdict에 넣지 않는다. 그것만 틀렸으면 correct이다. 앱이 read를 보고 따로 채점한다.

3. wrong일 때만 쓰는 것 (아니면 빈 문자열)
- fix: 아이가 쓴 문장을 가장 적게 고친 바른 문장. 줄임말인지 풀어 쓴 말인지는 아이가 쓴 대로 둔다.
- hint: 처음 틀렸을 때 보여 준다. 아이가 실제로 틀린 곳 가운데 가장 중요한 한 곳만 다시 보게 한다. 넣거나 바꿀 영어 낱말을 말하지 않는다. 1~2문장. 아이가 잘못 쓴 바로 그 낱말의 종류(be동사, 일반동사, 관사 등)를 짚는다.
- why: 두 번째 틀렸을 때 바른 문장과 함께 보여 준다. 아이가 왜 틀렸는지, 기억할 규칙이 무엇인지 설명하고, 줄을 바꾸어 "예: "로 시작하는 쉬운 비슷한 문장을 하나 준다. 설명은 2~3문장.
- 도움 낱말은 문제에서 준 것이다. 아이가 도움 낱말을 그대로 썼으면 그 낱말은 맞다. 그것을 고치거나 다시 보라고 하지 않고, 도움 낱말에 맞지 않는 다른 낱말을 짚는다. 예: 도움 낱말이 feet인데 Isn't your feet big?이라고 썼으면 틀린 것은 feet이 아니라 be동사이다. fix는 Aren't your feet big?이고, hint는 be동사를 다시 보게 하며, feet이 여럿이라는 까닭은 why에서 말한다.
- hint와 why에서 줄임말로 쓰라거나 풀어 쓰라는 말, 줄임말을 만드는 방법은 말하지 않는다.
- verb_mix: 아이가 be동사와 일반동사를 구분하지 못했는지 고른다.
  swap: be동사가 필요한 문장에 일반동사나 do, does, did를 썼거나(The cloud has gray. / I don't happy.), 일반동사가 필요한 문장에 be동사를 썼다(He is a bus every day. / Are you like milk?).
  both: 하나만 필요한데 be동사와 일반동사를 함께 썼다(I am go home. / He is likes milk.). 진행형을 쓰려다 -ing만 빠뜨린 것은 none이다.
  none: 그 밖의 모든 경우. 동사를 아예 빠뜨린 것, am, are, is를 서로 바꾸어 쓴 것, 철자만 틀린 것은 none이다. verdict가 correct나 unreadable이어도 none이다.
- verb_mix가 swap이나 both이면 why에서 이 문장이 상태인지 행동인지, 그래서 어떤 동사를 쓰는지 설명한다.
${kid.easy ? EASY : GRAMMAR}${kid.short ? SHORT : ''}

- 예문에 사람 이름이 필요하면 ${kid.name}을 쓴다.

모든 문항을 하나씩 빠짐없이 results에 넣는다.

4. 날짜 칸 (dates)
[cell: 이름]이 붙은 이미지는 노트 맨 위의 날짜 칸이다. 옳은 날짜인지는 앱이 따로 채점하므로 글씨를 읽기만 한다.
- read: 보이는 글자를 그대로 옮긴다. 틀린 철자, 소문자, 26st처럼 잘못 붙인 글자도 고치지 않는다. 읽을 수 없으면 빈 문자열로 둔다.
- unsure_capital: 첫 글자가 대문자인지 소문자인지 확실하지 않으면 true.
- misspelled와 fix: Weather 칸에서만 쓴다. 영어 철자가 틀렸으면 misspelled를 true로 하고 fix에 바른 철자를 적는다. 실제 날씨와 맞는지, 대문자로 썼는지는 따지지 않는다. 다른 칸은 false와 빈 문자열로 둔다.`;

  // AI에게 보여 줄 예시 답. 도움 낱말을 그대로 쓴 답이 있으면 그것만 보낸다. 나머지 인정 답은 앱이 직접 견주어 맞게 한다.
  function samples(item) {
    const given = words(item.word).map(x => x.toLowerCase()), all = [item.a, ...item.ok], fit = all.filter(a => { const w = plain(a).split(' '); return given.every(g => w.includes(g)); });
    return fit.length ? fit : all;
  }

  async function grade(key, sheet, kid, list, cells = []) {
    const content = [];
    for (const { item, image, before } of list) {
      content.push({ type: 'text', text: `[no: ${item.no}] 우리말: ${item.ko}\n도움 낱말: ${item.word}\n예시 답: ${samples(item).join(' / ')}${before ? `\n지난번에 틀린 문장: ${before}` : ''}\n아이의 글씨:` });
      content.push({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: image } });
    }
    for (const c of cells) {
      content.push({ type: 'text', text: `[cell: ${Dates.CELLS[c.i]}]` });
      content.push({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: c.image } });
    }
    content.push({ type: 'text', text: '위 문항과 칸을 모두 채점한다.' });
    const str = { type: 'string' }, props = {
      no: { type: 'integer', enum: list.map(x => x.item.no) }, read: str, unsure_capital: { type: 'boolean' },
      verdict: { type: 'string', enum: ['correct', 'wrong', 'unreadable'] }, verb_mix: { type: 'string', enum: ['none', 'swap', 'both'] }, fix: str, hint: str, why: str
    };
    const obj = p => ({ type: 'object', additionalProperties: false, required: Object.keys(p), properties: p });
    const parts = {};
    if (list.length) parts.results = { type: 'array', items: obj(props) };
    if (cells.length) parts.dates = { type: 'array', items: obj({ cell: { type: 'string', enum: cells.map(c => Dates.CELLS[c.i]) }, read: str, unsure_capital: { type: 'boolean' }, misspelled: { type: 'boolean' }, fix: str }) };
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 300000);
    let data;
    try {
      const res = await post('messages', key, { method: 'POST', signal: ctl.signal, body: JSON.stringify({
        model: MODEL, max_tokens: 32000, stream: true, system: rules(sheet, kid),
        output_config: { effort: 'medium', format: { type: 'json_schema', schema: obj(parts) } },
        messages: [{ role: 'user', content }]
      }) });
      const { text, stop } = await readStream(res);
      if (stop !== 'end_turn') throw new GradeError('answer', 'stop: ' + stop);
      try { data = JSON.parse(text); } catch (e) { throw new GradeError('answer', 'json'); }
    } finally { clearTimeout(timer); }
    const one = (rows, f) => { const mine = (Array.isArray(rows) ? rows : []).filter(f); return mine.length === 1 ? mine[0] : null; };
    return {
      items: list.map(({ item }) => judge(item, one(data?.results, r => r?.no === item.no) || { verdict: 'unreadable' }, sheet.type, kid.easy, kid.short)),
      dates: cells.map(c => Dates.judge(c.i, one(data?.dates, r => r?.cell === Dates.CELLS[c.i]), c.at))
    };
  }

  /* ---------- 앱이 정하는 기준 ---------- */
  const words = s => String(s || '').replace(/[‘’`´]/g, "'").match(/[A-Za-z]+(?:['-][A-Za-z]+)*/g) || [];
  const plain = s => words(s).join(' ').toLowerCase();
  // 줄임말을 풀어서 견준다. isn't와 is not, I'm과 I am은 같은 답이다. 's는 "~의"일 때도 있어 뜻이 분명한 말 뒤에서만 푼다.
  const flat = s => plain(s).replace(/\bcan not\b/g, 'cannot').replace(/\bcan't\b/g, 'cannot').replace(/\bwon't\b/g, 'will not').replace(/n't\b/g, ' not')
    .replace(/\bi'm\b/g, 'i am').replace(/'re\b/g, ' are').replace(/'ll\b/g, ' will').replace(/\b(he|she|it|that|there|what|where|when|why|who)'s\b/g, '$1 is');
  const same = (item, read, f = flat) => [item.a, ...item.ok].find(a => f(a) === f(read));

  // 대문자로 써야 하는데 소문자로 쓴 곳: first(문장 첫 글자), i(나), name(이름, 요일, 달)
  function capitals(read, item) {
    const w = words(read), bad = [];
    if (!w.length) return bad;
    if (/^[a-z]/.test(w[0])) bad.push('first');
    if (w.slice(bad.length).some(x => /^i('|$)/.test(x))) bad.push('i');
    // 엄마, 아빠처럼 소문자로도 쓰는 말과, 소문자로 쓴 답을 인정한 문항은 빼고 본다.
    const names = words(item.a).slice(1).filter(x => /^[A-Z]/.test(x) && !/^I('|$)/.test(x) && !FAMILY.test(x) && !item.ok.some(a => words(a).slice(1).includes(x.toLowerCase())));
    if (names.some(n => w.slice(1).includes(n.toLowerCase()))) bad.push('name');
    return bad;
  }
  const FAMILY = /^(Mom|Dad|Mother|Father|Grandma|Grandpa|Grandmother|Grandfather)('s)?$/;
  const CAP = {
    first: ['문장의 첫 글자를 어떻게 쓰는지 떠올려 봐요.', '영어 문장의 첫 글자는 언제나 대문자로 써요.'],
    i: ['"나"를 뜻하는 낱말을 어떻게 쓰는지 떠올려 봐요.', '"나"를 뜻하는 I는 문장 어디에 있어도 대문자로 써요.'],
    name: ['이름이나 요일처럼 언제나 대문자로 쓰는 말이 있어요. 그 말을 찾아봐요.', '이름, 요일, 달, 나라 이름에서 나온 말의 첫 글자는 언제나 대문자로 써요. TV는 두 글자 모두 대문자예요.']
  };

  // 힌트에 아이가 쓰지도 않고 문제에도 없는 영어 낱말이 나오면 답을 흘린 것으로 본다.
  function leaks(hint, read, item) {
    const known = new Set([...plain(read).split(' '), ...plain(item.word).split(' '), ...plain(item.name).split(' ')]);
    return words(hint.replace(/be\s*동사/g, '')).some(x => !known.has(x.toLowerCase()));
  }

  // be동사와 일반동사를 헷갈렸을 때의 힌트. 어느 쪽이 맞는지는 말하지 않고 아이가 고르게 한다.
  function verbHelp(kind, type = '', easy, short) {
    if (short) return kind === 'both' ? 'be동사와 일반동사가 둘 다 필요할까요?' : '상태를 말하나요, 행동을 말하나요?';
    if (easy) return [kind === 'both' ? 'be동사와 일반동사를 함께 썼어요. 둘 다 필요할까요?' : '동사를 다시 봐요. 우리말 문장은 어느 쪽일까요?',
      '• 무엇이다, 어떠하다, 어디에 있다: be동사', '• 무엇을 한다: 일반동사'].join('\n');
    return [kind === 'both' ? 'be동사와 일반동사를 함께 썼어요. 이 문장에 둘 다 필요할까요?' : '동사를 다시 살펴봐요.',
      '우리말 문장이 상태를 말하는지, 행동을 말하는지 먼저 골라 봐요.',
      '• 상태(무엇이다, 어떠하다, 어디에 있다)는 be동사',
      '• 행동(움직이다, 하다, 생각하다, 가지다)은 일반동사',
      ...(/부정|의문/.test(type) ? ['부정문과 의문문을 만드는 방법도 두 동사가 서로 달라요.'] : [])].join('\n');
  }

  // 처음 풀 때의 절반: 예문을 빼고 첫 문장만 남긴다.
  function brief(s) {
    return String(s || '').split('\n').filter(x => !/^\s*예\s*:/.test(x)).join(' ').replace(/([.?!]["”]?)\s+/g, '$1\n').split('\n')[0].trim();
  }

  // 다른 낱말은 정답과 같고 be동사만 다르면 그 정답을 돌려준다. 이때는 AI의 말 대신 be동사를 짚는다.
  const NOW = ['am', 'is', 'are'], PAST = ['was', 'were'], BE = [...NOW, ...PAST];
  function beSlip(item, read) {
    const r = flat(read).split(' ');
    for (const a of [item.a, ...item.ok]) {
      const w = flat(a).split(' '), off = w.length === r.length ? w.flatMap((x, i) => x === r[i] ? [] : [i]) : [];
      if (off.length && off.every(i => BE.includes(w[i]) && BE.includes(r[i]))) return { fix: a, time: off.some(i => NOW.includes(w[i]) !== NOW.includes(r[i])) };
    }
    return null;
  }

  function judge(item, r, type, easy, short) {
    const read = String(r.read || '').trim().slice(0, 200);
    if (r.verdict !== 'correct' && r.verdict !== 'wrong' || !words(read).length) return { no: item.no, r: '?', read };
    // 고친 문장이 아이의 문장과 줄임말에서만 다르면 틀린 것이 아니다.
    const onlyShort = r.fix && plain(r.fix) !== plain(read) && flat(r.fix) === flat(read);
    const listed = !!same(item, read) || !!onlyShort;
    const right = listed || r.verdict === 'correct', bad = r.unsure_capital ? [] : capitals(read, item);
    const out = { no: item.no, r: right && !bad.length ? 'O' : 'X', read, tips: [], hint: '', why: '', fix: '' };
    if (r.unsure_capital) out.tips.push('대문자는 소문자보다 크게 써 주세요.');
    const end = item.a.slice(-1), last = read.slice(-1);
    if (last !== end && !(end === '.' && last === '!')) out.tips.push(end === '?' ? '묻는 문장 끝에는 물음표를 찍어요.' : '문장 끝에 마침표를 찍어요.');
    if (out.r === 'O') return out;
    // 줄임말 이야기는 하지 않는다(부모님 결정).
    const talk = s => /줄임|줄여\s*(쓰|써|쓴)/.test(s) ? '' : s;
    const slip = right ? null : beSlip(item, read), cut = short ? brief : s => s;
    const hint = talk(String(r.hint || '').trim().slice(0, 300)), told = talk(String(r.why || '').trim().slice(0, 600)), why = slip && !/be\s*동사/.test(told) ? '' : told;
    const mixed = !right && !slip && ['swap', 'both'].includes(r.verb_mix);
    const parts = slip ? [`be동사를 다시 봐요. ${slip.time ? '지금 이야기인가요, 지나간 이야기인가요?' : '주어와 어울리는 be동사일까요?'}`] : mixed ? [verbHelp(r.verb_mix, type, easy, short)] : right ? [easy ? '낱말은 다 맞았어요. 글자를 살펴봐요.' : '뜻과 문법은 맞았어요. 글자를 살펴봐요.'] : [hint && !leaks(hint, read, item) ? hint : easy ? '주어와 동사를 모두 썼는지, 차례가 맞는지 천천히 읽어 봐요.' : '주어, 동사, 낱말의 차례를 하나씩 다시 살펴봐요.'];
    out.hint = [...parts.map(cut), ...bad.map(b => CAP[b][0])].join(mixed ? '\n' : ' ');
    out.why = [...(right ? [] : [cut(why || item.why)]), ...bad.map(b => CAP[b][1])].join('\n');
    // 뜻은 맞고 대문자만 틀렸으면 아이가 쓴 문장을 살려서 보여 준다.
    const mine = same(item, read, plain), fix = String(r.fix || '').trim();
    out.fix = slip ? slip.fix : mine || (fix && !capitals(fix, item).length ? fix : right ? tidy(read, item) : item.a);
    return out;
  }
  function tidy(read, item) {
    let s = read.replace(/[.?!\s]+$/, '').replace(/\bi\b/g, 'I') + item.a.slice(-1);
    for (const n of words(item.a).slice(1).filter(x => /^[A-Z]/.test(x))) s = s.replace(new RegExp(`\\b${n}\\b`, 'gi'), n);
    return s.replace(/[A-Za-z]/, c => c.toUpperCase());
  }

  return { grade, judge, brief, samples, verbHelp, checkKey, GradeError, onCost: f => { meter = f; } };
})();
