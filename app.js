const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const WIDE = 1000, CELL_W = [560, 440, 280, 440, 360];   // 날짜 칸은 들어갈 낱말의 길이에 맞춘 너비
const VERSION = 'english-writing-5';   // 앱을 새로 올릴 때 sw.js의 이름과 함께 올린다
const LEVEL = '초등학교 5학년. EBS 기초 영문법 1권과 2권을 한 정도';

// 수학 도우미와 같은 주소에 올려도 섞이지 않게 저장 이름을 다르게 한다.
const Store = (() => {
  const open = new Promise((ok, no) => {
    const r = indexedDB.open('english-writing', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
  const run = async (mode, f) => {
    const db = await open;
    return new Promise((ok, no) => {
      const t = db.transaction('kv', mode), q = f(t.objectStore('kv'));
      t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => no(t.error);
    });
  };
  return { get: k => run('readonly', s => s.get(k)), set: (k, v) => run('readwrite', s => s.put(v, k)), keys: () => run('readonly', s => s.getAllKeys()),
    // 한꺼번에 바꾼다. 중간에 실패하면 하나도 바뀌지 않는다.
    swap: (gone, put) => run('readwrite', s => { gone.forEach(k => s.delete(k)); let q; for (const [k, v] of put) q = s.put(v, k); return q; }) };
})();

// start: 이 앱에서 처음 할 번호. 그 앞은 종이로 끝낸 것으로 본다. 부모님 메뉴에서 바꾼다.
// easy: 제시어를 2개 보여 주고, 힌트와 해설을 문법 용어 없이 쉽게 쓴다.
const SECOND = { id: 'k2', name: '둘째', easy: true, start: 19, level: '초등학교 2학년. 초등 영단어 "단어가 읽기다"(키에듀)를 4권까지 한 정도' };
// use: 달마다 아이별 채점 요금(달러)과 횟수, made: 넣은 문제지 파일을 만든 때, backup: 마지막 백업 때
const S = { v: 3, key: '', pin: '', use: {}, made: 0, backup: 0, kids: [{ id: 'k1', name: '첫째', level: LEVEL, start: 19 }, { ...SECOND }], kid: 'k1', sheets: {} };
const bundled = new Set();   // 앱 파일에 함께 담긴 문제지. 기기에 다시 저장하지 않는다.
const works = {};      // 아이와 단원마다 쓴 글씨와 채점 기록: 1차는 works['k1/1-1'], 2차는 works['k1/1-1@2']
const view = { page: 'home', sheet: null, busy: false, msg: '', error: '', notes: {}, fresh: {}, answers: null, parent: false, group: null, look: null, all: false, day: null, shown: null };

const kid = () => S.kids.find(k => k.id === S.kid) || S.kids[0];
// uid: 문제지 번호에 몇 차인지를 붙인 것. 1차는 '1-19', 2차는 '1-19@2'
const uidOf = (sh, r = 1) => sh.id + (r > 1 ? '@' + r : '');
const sheetOf = uid => S.sheets[uid.split('@')[0]];
const roundOf = uid => +uid.split('@')[1] || 1;
const sheet = () => sheetOf(view.sheet);
const newCell = (s = []) => ({ tries: [], cur: { s, lines: 1 }, open: false });
const itemOf = (w, key) => /^d\d/.test(key) ? w.date[key[1]] : w.items[key];   // 날짜 칸은 d0~d4, 문장은 번호
// 아이에게 맞춘 문항. 둘째용 글이 없는 문제지는 있는 그대로 쓴다.
// 문제에 나오는 사람 이름은 문제지의 names에서 아이 순서대로 고른다. {이름}은 받침이 있으면 "이"를 붙인다(지훈이는, 민호는).
const nameOf = (sh, k = kid()) => sh.names?.[S.kids.indexOf(k)] || sh.names?.[0] || { ko: '민호', en: 'Minho' };
// 화면에 보이는 이름. 문제지에 그 아이의 이름이 있으면 첫째, 둘째 대신 그 이름만 보여 준다.
function label(k) {
  const n = Object.values(S.sheets)[0]?.names?.[S.kids.indexOf(k)]?.ko;
  return n && /^(첫째|둘째)$/.test(k.name) ? n : k.name;
}
function itemsOf(sh, k = kid()) {
  const n = nameOf(sh, k), ko = n.ko + ((n.ko.charCodeAt(n.ko.length - 1) - 0xAC00) % 28 ? '이' : '');
  const fill = v => typeof v === 'string' ? v.replaceAll('{이름}', ko).replaceAll('{Name}', n.en) : Array.isArray(v) ? v.map(fill) : v;
  return sh.items.map(item => {
    const x = Object.fromEntries(Object.entries(item).map(([name, v]) => [name, fill(v)]));
    x.name = n.en;
    return k.easy ? { ...x, word: x.pair?.join(', ') || x.word, hint: x.easyHint || x.hint, why: x.easyWhy || x.why } : x;
  });
}
const blank = lines => ({ s: [], lines });
const newWork = sh => ({ date: Dates.CELLS.map(() => newCell()), items: Object.fromEntries(sh.items.map(x => [x.no, { tries: [], cur: blank(2), open: false }])) });
const work = (id = view.sheet, k = S.kid) => works[k + '/' + id];
const misses = it => it.tries.filter(t => t.r === 'X' && !t.doubt).length;
const done = it => it.tries.some(t => t.r === 'O');
const count = w => Object.values(w.items).filter(done).length;

async function loadWorks() {
  await Promise.all(S.kids.flatMap(k => Object.values(S.sheets).flatMap(sh => [1, 2].map(async r => {
    const id = k.id + '/' + uidOf(sh, r);
    if (works[id]) return;
    const w = newWork(sh), old = await Store.get('work/' + id);
    works[id] = old ? { date: old.date.map(c => c.tries ? c : newCell(c.s)), items: { ...w.items, ...old.items }, ...(old.fin && { fin: old.fin }) } : w;
  }))));
}
// 단원은 번호 차례로 보여 준다(1-2 다음에 1-10이 아니라 1-3).
const units = () => Object.values(S.sheets).sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
const num = sh => +sh.id.split('-').pop();   // 화면에는 1-19 대신 19번으로 보여 준다
const title = uid => num(sheetOf(uid)) + '번' + (roundOf(uid) > 1 ? ' ' + roundOf(uid) + '차' : '');
const ten = sh => Math.ceil(num(sh) / 10);
const before = uid => roundOf(uid) === 1 && num(sheetOf(uid)) < (kid().start || 1);
const whole = uid => count(work(uid)) === sheetOf(uid).items.length;
const allO = uid => whole(uid) && work(uid).date.every(done);   // 날짜 칸까지 모두 O
const over = uid => !!work(uid).fin && whole(uid);              // "끝났다"를 누른 것
// 푸는 차례. 10개를 1차로 끝내면 같은 10개를 2차로 풀고 다음 10개로 간다. 시작 번호가 19이면 19, 20, 2차 11~20, 21~30, 2차 21~30 …
function course() {
  const start = kid().start || 1, first = Math.ceil(start / 10), list = units().filter(sh => ten(sh) >= first), tens = [...new Set(list.map(ten))];
  return tens.flatMap(t => { const g = list.filter(sh => ten(sh) === t); return [...g.filter(sh => num(sh) >= start).map(sh => uidOf(sh)), ...g.map(sh => uidOf(sh, 2))]; });
}
const lastOn = uid => { const w = work(uid); return Math.max(0, ...[...w.date, ...Object.values(w.items)].flatMap(it => [it.cur.on || 0, ...it.tries.map(t => t.at || 0)])); };
// 이어서 할 단원: 쓰다 만 단원 가운데 가장 최근 것, 없으면 아직 다 하지 않은 첫 단원
function nextUnit() {
  const left = course().filter(uid => !over(uid)), begun = left.filter(lastOn).sort((a, b) => lastOn(b) - lastOn(a));
  return begun[0] || left[0];
}
let timer;
const failed = e => { console.error('save', e); say('저장하지 못했어요. 패드의 저장 공간을 확인해 주세요.'); };
const saveWork = (k = S.kid, id = view.sheet) => Store.set('work/' + k + '/' + id, work(id, k)).catch(failed);
const setOf = () => { const { sheets, ...rest } = S; return rest; };
const saveSet = () => Store.set('set', setOf()).catch(failed);
// 문제지를 저장한다. 저장하지 못하면 화면의 문제지도 바꾸지 않는다.
const keepSheets = async list => { try { await Store.set('sheets', Object.fromEntries(Object.entries({ ...S.sheets, ...Object.fromEntries(list.map(sh => [sh.id, sh])) }).filter(([id]) => !bundled.has(id) || list.some(sh => String(sh.id) === id)))); } catch (e) { throw Sync.wrong('save', { cause: e }); } };
const dayKey = at => { const d = new Date(at); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-'); };
const dayName = key => { const [y, m, d] = key.split('-').map(Number); return `${m}월 ${d}일 ${'일월화수목금토'[new Date(y, m - 1, d).getDay()]}요일`; };
Grader.onCost(usd => { const m = S.use[dayKey(Date.now()).slice(0, 7)] ||= {}, u = m[S.kid] ||= { usd: 0, n: 0 }; u.usd += usd; u.n++; saveSet(); });
function say(text) { const el = $('#say'); el.textContent = text; el.classList.add('on'); clearTimeout(say.t); say.t = setTimeout(() => el.classList.remove('on'), 4000); }

Note.setup(key => {
  const w = work();
  if (!w) return null;
  const [kind, a, b] = key.split(':');
  return kind === 'c' ? itemOf(w, a)?.cur : itemOf(w, a)?.tries[b];
}, t => { t.on = Date.now(); clearTimeout(timer); timer = setTimeout(saveWork, 300, S.kid, view.sheet); });

/* ---------- 처음 화면 ---------- */
function home() {
  const list = units(), next = nextUnit(), groups = [], plan = course(), past = sh => over(uidOf(sh)) || before(uidOf(sh)), open = view.all || !next;
  for (let i = 0; i < list.length; i += 10) groups.push(list.slice(i, i + 10));
  const at = Math.min(groups.length - 1, view.group ?? Math.max(0, groups.findIndex(g => next && g.includes(sheetOf(next)))));
  const button = uid => {
    const sh = sheetOf(uid), n = count(work(uid)), all = sh.items.length;
    return `<button data-open="${esc(uid)}"><b>${num(sh)}번${roundOf(uid) > 1 ? `<small>${roundOf(uid)}차</small>` : ''}</b><span>${esc(sh.type)} ${esc(sh.tense)}<small>${esc(sh.pattern)}</small></span><em>${over(uid) ? '다 했어요' : n ? `${n} / ${all}` : lastOn(uid) ? '쓰는 중' : before(uid) ? '끝냈어요' : '시작하기'}</em></button>`;
  };
  // 2차는 그 묶음의 1차를 모두 끝냈거나 이미 쓰기 시작했을 때 보여 준다.
  const again = !list.length ? [] : groups[at].map(sh => uidOf(sh, 2)).filter(uid => lastOn(uid) || plan.includes(uid) && groups[at].every(past));
  return `<div class="home">
    <header><h1>영어 작문</h1>
      <div class="kids" role="group" aria-label="누가 쓰나요?">${S.kids.map(k => `<button data-kid="${esc(k.id)}" aria-pressed="${k.id === S.kid}">${esc(label(k))}</button>`).join('')}</div></header>
    ${next ? `<section class="units next"><h2>${lastOn(next) ? '이어서 하기' : '지금 할 차례'}</h2>${button(next)}</section>` : list.length ? `<p class="end">${num(list.at(-1))}번까지 모두 끝냈어요!</p>` : ''}
    ${next && list.length > 1 ? `<button class="link" data-act="all" aria-expanded="${open}">${open ? '다른 번호 접기' : '다른 번호 보기'}</button>` : ''}
    ${open && groups.length > 1 ? `<div class="groups" role="group" aria-label="번호 묶음">${groups.map((g, i) => `<button data-group="${i}" aria-pressed="${i === at}">${num(g[0])}~${num(g.at(-1))}번<small>${g.filter(past).length} / ${g.length}</small></button>`).join('')}</div>` : ''}
    ${!list.length ? '<p>부모님 메뉴에서 문제지 파일을 넣어 주세요.</p>' : open ? `<section class="units">${groups[at].map(sh => button(uidOf(sh))).join('')}</section>${again.length ? `<section class="units again2"><h2>2차</h2>${again.map(button).join('')}</section>` : ''}` : ''}
    ${Sync.line()}<details class="parent" ${view.parent ? 'open' : ''}><summary>부모님 메뉴</summary>${view.parent ? parent() : ''}</details>
  </div>`;
}

function parent() {
  const list = units(), tried = uid => cellsOf(work(uid)).some(it => it.tries.length);
  const all = list.flatMap(sh => [uidOf(sh), ...(tried(uidOf(sh, 2)) ? [uidOf(sh, 2)] : [])]);
  const look = all.includes(view.look) ? view.look : all.filter(tried).sort((a, b) => lastOn(b) - lastOn(a))[0] || all[0];
  const key = `<h2>채점 연결 (API 키)</h2>
    <p>${S.key ? '키가 저장되어 있습니다. 새 키를 넣으면 바뀝니다.' : '아직 키가 없습니다. 키가 없으면 글씨를 읽지 못하고, 채점하는 흉내만 냅니다.'} 키는 이 기기에만 저장됩니다.</p>
    <form id="keyform" class="line"><input id="key" type="password" autocomplete="off" placeholder="sk-ant-..." aria-label="API 키"><button class="sub">확인하고 저장</button></form>
    <p id="keymsg" role="status"></p>`;
  const made = list.length && S.made ? ` (${dayName(dayKey(S.made))}에 만든 파일)` : '';
  return `${S.key ? '' : key}
    ${daily()}
    <h2>번호별 기록 (${esc(label(kid()))})</h2>
    ${look ? `<label class="line">번호 <select id="look">${all.map(uid => `<option value="${esc(uid)}" ${uid === look ? 'selected' : ''}>${title(uid)} ${esc(sheetOf(uid).type)} ${esc(sheetOf(uid).tense)}${over(uid) ? ' (다 함)' : tried(uid) ? ` (${count(work(uid))} / ${sheetOf(uid).items.length})` : ''}</option>`).join('')}</select></label>${record(look)}` : ''}
    ${costs()}
    <h2>기록 백업</h2>
    <p>${S.backup ? `마지막 백업: ${dayName(dayKey(S.backup))}.` : '아직 백업한 적이 없습니다.'}${Date.now() - S.backup > 7 * 864e5 && days().length ? ' <b>지금 한 번 저장해 두세요.</b>' : ''} 두 아이의 글씨와 채점 기록이 파일 하나에 담깁니다. API 키와 비밀번호, 문제지는 담기지 않습니다.</p>
    <div class="line"><button class="sub" data-act="backup">백업 파일 저장</button><button class="sub" data-act="restore">백업에서 되살리기</button></div>
    <h2>문제지</h2>
    <p>${list.length ? `${num(list[0])}번부터 ${num(list.at(-1))}번까지 들어 있습니다${made}. 새 파일을 넣어도 글씨와 채점 기록은 그대로입니다.` : '받은 문제지 파일을 넣어 주세요.'}</p>
    <button class="sub" data-act="pick">문제지 파일 넣기</button>
    ${Sync.menu()}
    ${S.key ? key : ''}
    <h2>아이</h2>
    <p>해설은 아래에 적은 수준에 맞추어 나옵니다. 시작 번호보다 앞은 이미 끝낸 것으로 보고, 첫 화면에는 그다음 할 번호가 나옵니다. 20번, 30번처럼 10개 묶음을 1차로 끝내면 그 묶음을 2차로 한 번 더 풉니다.</p>
    ${S.kids.map(k => `<form class="line kidform" data-id="${esc(k.id)}"><input name="name" value="${esc(label(k))}" maxlength="12" aria-label="이름" required><input name="level" class="long" value="${esc(k.level)}" maxlength="100" aria-label="영어 수준" required><label class="check from">시작 번호 <input name="start" type="number" inputmode="numeric" min="1" max="999" value="${k.start || 1}" required></label><label class="check"><input type="checkbox" name="easy" ${k.easy ? 'checked' : ''}> 제시어 2개와 쉬운 설명</label><button class="sub">저장</button></form>`).join('')}
    <button class="link" data-act="addkid">아이 추가하기</button>
    <h2>비밀번호</h2>
    <button class="sub" data-act="pin">비밀번호 바꾸기</button>
    <p class="ver">앱 버전 ${VERSION.split('-').pop()}</p>`;
}

// 채점한 글씨와 결과. keep: 보여 줄 채점만 고른다(그날 한 것만 볼 때).
function graded(uid, k, x, keep = () => true) {
  const small = /^d/.test(x.no);
  return `<li><span>${small ? '' : x.no + '. '}${esc(x.ko)}</span>${itemOf(work(uid, k.id), x.no).tries.map((t, i) => keep(t) ? `<div class="did">${Note.svg(t, small ? CELL_W[x.no[1]] : WIDE, '아이가 쓴 글씨')}<div class="line"><b class="${t.r === 'O' ? 'o' : 'x'}">${t.r}</b> <span lang="en">${esc(t.read)}</span>${t.doubt ? '<mark>아이가 다르게 읽었다고 했어요</mark>' : ''}<button class="link" data-flip="${esc(uid)}|${x.no}|${i}|${esc(k.id)}">${t.r === 'O' ? 'X' : 'O'}로 바꾸기</button></div></div>` : '').join('')}</li>`;
}
const rowsOf = (sh, k) => [...Dates.CELLS.map((ko, i) => ({ no: 'd' + i, ko })), ...itemsOf(sh, k)];
const cellsOf = w => [...w.date, ...Object.values(w.items)];
const days = () => [...new Set(Object.values(works).flatMap(w => cellsOf(w).flatMap(it => [...it.tries.map(t => t.at), ...(it.cur.s.length && it.cur.on ? [it.cur.on] : [])])).map(dayKey))].sort().reverse();

// 두 아이가 그날 한 일
function daily() {
  const today = dayKey(Date.now()), all = [...new Set([today, ...days()])].sort().reverse(), day = all.includes(view.day) ? view.day : today, on = t => dayKey(t.at) === day;
  const one = k => {
    const list = units().flatMap(sh => [uidOf(sh), uidOf(sh, 2)]).map(uid => {
      const sh = sheetOf(uid), w = work(uid, k.id), rows = rowsOf(sh, k).filter(x => itemOf(w, x.no).tries.some(on));
      const wait = Object.values(w.items).filter(it => !done(it) && it.cur.s.length && it.cur.on && dayKey(it.cur.on) === day).length;
      return { uid, sh, w, rows, wait };
    }).filter(u => u.rows.length || u.wait);
    return `<h3>${esc(label(k))}</h3>${list.map(({ uid, sh, w, rows, wait }) => {
      const its = rows.filter(x => !/^d/.test(x.no)).map(x => itemOf(w, x.no)), good = its.filter(done), first = good.filter(it => !misses(it)).length, id = k.id + '/' + uid, open = view.shown === id;
      const doubt = rows.flatMap(x => itemOf(w, x.no).tries).filter(t => on(t) && t.doubt).length;
      const said = [its.length ? `채점한 ${its.length}문장 가운데 ${good.length}문장 맞힘 (한 번에 ${first}, 고쳐서 ${good.length - first})` : '', wait ? `아직 채점하지 않은 글씨 ${wait}문장` : '', w.fin && dayKey(w.fin) === day ? '"끝났다"를 누름' : '', doubt ? `아이가 다르게 읽었다고 한 것 ${doubt}개` : ''].filter(Boolean).join('. ');
      return `<div class="unit"><p><b>${title(uid)}</b> ${esc(sh.type)} ${esc(sh.tense)}. ${said || '날짜 칸을 채점함'}.</p>${rows.length ? `<button class="sub" data-shown="${esc(id)}">${open ? '글씨 접기' : '글씨와 결과 보기'}</button>` : ''}${open ? `<ol class="rec">${rows.map(x => graded(uid, k, x, on)).join('')}</ol>` : ''}</div>`;
    }).join('') || '<p>한 일이 없습니다.</p>'}`;
  };
  return `<h2>${day === today ? '오늘 한 일' : dayName(day) + '에 한 일'}</h2>
    ${all.length > 1 ? `<label class="line">날짜 <select id="day">${all.map(d => `<option value="${d}" ${d === day ? 'selected' : ''}>${d === today ? '오늘, ' : ''}${dayName(d)}</option>`).join('')}</select></label>` : ''}
    ${S.kids.map(one).join('')}`;
}

const WON = 1500;   // 달러를 원으로 어림할 때 쓰는 값
function costs() {
  const months = Object.keys(S.use).sort().reverse(), now = dayKey(Date.now()).slice(0, 7), won = usd => `약 ${Math.round(usd * WON).toLocaleString('ko-KR')}원`;
  const line = m => { const us = Object.values(S.use[m] || {}), n = us.reduce((a, u) => a + u.n, 0);
    return `${won(us.reduce((a, u) => a + u.usd, 0))}, 채점 ${n}번${n ? ` (${S.kids.filter(k => S.use[m][k.id]).map(k => `${esc(label(k))} ${won(S.use[m][k.id].usd)}`).join(', ')})` : ''}`; };
  return `<h2>이번 달 채점 요금</h2><p><b>${line(now)}</b></p>${months.filter(m => m < now).slice(0, 3).map(m => `<p>${+m.slice(5)}월: ${line(m)}</p>`).join('')}
    <p>이 기기에서 쓴 양을 1달러 ${WON.toLocaleString('ko-KR')}원으로 어림한 값입니다. 실제 청구 금액은 API 키를 만든 Claude Console에서 확인하세요.</p>`;
}
function record(uid) {
  const sh = sheetOf(uid), w = work(uid), rows = rowsOf(sh, kid()).filter(x => itemOf(w, x.no).tries.length), show = view.answers === uid;
  return `<h3>${title(uid)} ${esc(sh.type)} ${esc(sh.tense)}: ${count(w)} / ${sh.items.length}</h3>
    <div class="line"><button class="sub" data-answers="${esc(uid)}">${show ? '정답 숨기기' : '정답 보기'}</button>${rows.length ? `<button class="link" data-wipe="${esc(uid)}">이 번호 기록 지우기</button>` : ''}</div>
    ${show ? `<ol class="rec">${itemsOf(sh).map(x => `<li>${x.no}. ${esc(x.ko)} <b lang="en">${esc(x.a)}</b></li>`).join('')}</ol>` : ''}
    ${rows.length ? `<ol class="rec">${rows.map(x => graded(uid, kid(), x)).join('')}</ol>` : '<p>아직 채점한 문장이 없습니다.</p>'}`;
}

/* ---------- 쓰는 화면 ---------- */
// 맨 윗줄은 한자로 보여 준다(부모님 결정). what, where, why와 "내용" 뒤의 문구는 그대로 둔다. 긴 말을 먼저 바꾼다.
const HANJA = { 부정의문문: '否定疑問文', 의문문: '疑問文', 부정문: '否定文', 평서문: '平敍文', 조동사: '助動詞', 의문사: '疑問詞', 진행형: '進行形', 현재: '現在', 과거: '過去', 미래: '未來', 복합: '複合', 기초: '基礎', 시제: '時制', 연습: '練習' };
const hanja = s => Object.entries(HANJA).reduce((t, [ko, han]) => t.replaceAll(ko, han), s);
function write() {
  const uid = view.sheet, sh = sheet(), w = work(), old = roundOf(uid) > 1 ? work(uidOf(sh)) : null, end = over(uid), ready = !end && allO(uid);
  return `<div class="write${view.busy ? ' busy' : ''}">
    <div class="bar"><b class="who ${S.kids.indexOf(kid()) % 2 ? 'b' : ''}">${esc(label(kid()))}</b><button class="back" data-act="home">처음으로</button><div class="right">${Note.bar()}<button class="main" data-act="${ready ? 'finish' : 'grade'}" ${view.busy || end ? 'disabled' : ''}>${view.busy ? '채점하고 있어요…' : end ? '끝냈어요' : ready ? '끝났다' : '채점하기'}</button></div></div>
    <p class="msg" role="status">${view.error ? `<strong>${esc(view.error)}</strong>` : esc(view.msg)}</p>
    ${whole(uid) ? praise(w, end, ready) : ''}
    <div class="sheet">
      <div class="top"><b>${num(sh)}番${old ? ' ' + roundOf(uid) + '次' : ''}</b><span class="han"><small>種類</small>${esc(hanja(sh.type))}</span><span class="han"><small>時制</small>${esc(hanja(sh.tense))}</span><span class="pat"><small>內容</small>${esc(sh.pattern)}</span></div>
      <div class="date">${Dates.CELLS.map((d, i) => cell(d, 'd' + i, w.date[i])).join('')}</div>
      ${itemsOf(sh).map(x => row(x, w.items[x.no], old && misses(old.items[x.no]) > 0)).join('')}
    </div>
  </div>`;
}
// 날짜 칸 하나. 문장과 같은 순서로 힌트, 새 칸, 바른 답을 보여 준다.
function cell(name, key, it) {
  const n = misses(it), ok = done(it), last = it.tries.at(-1), learn = !ok && n >= 2 && last.r === 'X' && !last.doubt;
  const tries = it.tries.map((t, i) => `<div class="try${view.fresh[key] && i === it.tries.length - 1 ? ' pop' : ''}">${Note.html(`t:${key}:${i}`, CELL_W[key[1]], 1, `${name}, ${t.r === 'O' ? '맞음' : '틀림'}`, true)}
    <p class="read"><i class="${t.r === 'O' ? 'o' : 'x'}">${t.r}</i> <span lang="en">${esc(t.read)}</span></p>${t.r === 'O' && t.tips?.length ? `<p class="tip">${esc(t.tips.join(' '))}</p>` : ''}${t.r === 'X' && t === last && !ok && !t.doubt ? `<button class="link" data-doubt="${key}">내가 쓴 글과 달라요</button>` : ''}</div>`).join('');
  let help = '';
  if (learn && it.open) help = `<div class="why"><p class="fix" lang="en">${esc(last.fix)}</p><p>${esc(last.why)}</p><button class="sub" data-fold="${key}">접고 다시 쓰기</button></div>`;
  else if (learn) help = `<button class="link" data-fold="${key}">해설 다시 보기</button>`;
  else if (!ok && n === 1) help = `<div class="hint"><p>${esc(it.tries.find(t => t.r === 'X' && !t.doubt).hint)}</p></div>`;
  const canWrite = !ok && !(learn && it.open);
  return `<div class="cell" id="q${key}" style="flex:${CELL_W[key[1]]} 1 ${CELL_W[key[1]] / 2}px"><span class="name" lang="en">${name}</span>${tries}${help}${canWrite ? Note.html('c:' + key, CELL_W[key[1]], 1, name + ' 쓰는 칸') : ''}${view.notes[key] ? `<p class="again">${esc(view.notes[key])}</p>` : ''}</div>`;
}
function praise(w, end, ready) {
  const its = Object.values(w.items), first = its.filter(i => !misses(i)).length, fixed = its.filter(i => misses(i) === 1).length;
  return `<div class="praise"><h2>${its.length}문장을 모두 썼어요!</h2><p>${fixed ? `틀린 곳을 스스로 고친 문장이 <b>${fixed}개</b>예요. ` : ''}한 번에 맞힌 문장은 <b>${first}개</b>예요.</p>${ready ? '<button class="done" data-act="finish">끝났다</button>' : end ? '' : '<p><b>날짜 칸도 모두 O가 되면 "끝났다" 버튼이 나와요.</b></p>'}</div>`;
}
// red: 2차에서, 1차 때 한 번이라도 틀렸던 문장의 번호에 붉은 밑줄을 긋는다.
function row(x, it, red) {
  const n = misses(it), ok = done(it), last = it.tries.at(-1), fresh = view.fresh[x.no], learn = !ok && n >= 2 && last.r === 'X' && !last.doubt;
  const tries = it.tries.map((t, i) => {
    const now = i === it.tries.length - 1;
    return `<div class="try${fresh && now ? ' pop' : ''}">${Note.html(`t:${x.no}:${i}`, WIDE, t.lines, `${i + 1}번째로 쓴 문장, ${t.r === 'O' ? '맞음' : '틀림'}`, true)}
      <i class="${t.r === 'O' ? 'o' : 'x'}" aria-hidden="true">${t.r}</i>
      <p class="read">읽은 문장: <span lang="en">${esc(t.read)}</span>${t.r === 'X' && now && !ok && !t.doubt ? `<button class="link" data-doubt="${x.no}">내가 쓴 글과 달라요</button>` : ''}</p>
      ${t.r === 'O' && t.tips?.length ? `<p class="tip">${esc(t.tips.join(' '))}</p>` : ''}</div>`;
  });
  let help = '';
  if (ok && n) help = `<p class="good">${n === 1 ? '스스로 고쳐서 맞혔어요!' : '해설을 보고 끝까지 해냈어요!'}</p>`;
  else if (learn && it.open) help = `<div class="why"><h3>해설</h3><p class="fix" lang="en">${esc(last.fix)}</p><p>${esc(last.why)}</p>${last.tips?.length ? `<p>${esc(last.tips.join(' '))}</p>` : ''}<button class="sub" data-fold="${x.no}">해설을 접고 다시 쓰기</button></div>`;
  else if (learn) help = `<p class="again">해설을 떠올리며 다시 써 봐요. <button class="link" data-fold="${x.no}">해설 다시 보기</button></p>`;
  else if (!ok && n === 1) { const t = it.tries.find(t => t.r === 'X' && !t.doubt); help = `<div class="hint"><h3>힌트</h3><p>${esc([t.hint, ...(t.tips || [])].join(' '))}</p></div>`; }
  const canWrite = !ok && !(learn && it.open);
  return `<section class="row${ok ? ' ok' : ''}" id="q${x.no}"><b class="no">${red ? `<u aria-label="${x.no}번, 1차에서 틀렸던 문장">${x.no}</u>` : x.no}</b><div class="ko"><p>${esc(x.ko)}</p><span lang="en">(${esc(x.word)})</span></div>
    <div class="ans">${tries.join('')}${help}
      ${canWrite ? `<div class="now">${Note.html('c:' + x.no, WIDE, it.cur.lines, `${x.no}번 영어 문장 쓰는 칸`)}${view.notes[x.no] ? `<p class="again">${esc(view.notes[x.no])}</p>` : ''}${it.cur.lines < 4 ? `<button class="link" data-more="${x.no}">줄 더하기</button>` : ''}</div>` : ''}</div></section>`;
}

function render() {
  const at = scrollY;
  $('#app').innerHTML = view.page === 'home' ? home() : write();
  Note.mount();
  scrollTo(0, at);
}

/* ---------- 채점 ---------- */
const ERRORS = {
  offline: '인터넷이 연결되지 않았어요. 쓴 글씨는 그대로 있으니 나중에 다시 눌러 주세요.',
  timeout: '시간이 너무 오래 걸려요. 잠시 뒤에 다시 눌러 주세요.', busy: '지금은 채점이 밀려 있어요. 잠시 뒤에 다시 눌러 주세요.',
  credit: '채점 요금이 모자라요. 부모님께 알려 주세요.', key: 'API 키를 확인해야 해요. 부모님께 알려 주세요.'
};
function apply(w, res) {
  const key = res.key ?? res.no, small = /^d/.test(key), it = itemOf(w, key);
  if (res.r === '?') { view.notes[key] = '글씨를 읽기 어려워요. 조금 더 크고 또박또박 다시 써 주세요. 틀린 횟수에는 넣지 않았어요.'; return; }
  const { no, key: _, ...rest } = res;
  const low = Math.max(...it.cur.s.flatMap(p => p.filter((v, i) => i % 2)));   // 채점한 글씨는 쓴 줄까지만 남긴다
  it.tries.push({ ...rest, s: it.cur.s, on: it.cur.on, lines: Math.max(1, Math.min(it.cur.lines, Math.ceil(low / 170))), at: Date.now() });
  it.cur = blank(small ? 1 : 2); it.open = true; view.fresh[key] = true;
}
async function grade() {
  Note.finish();
  if (view.busy) return;
  const uid = view.sheet, sh = sheet(), w = work(), who = S.kid, open = itemsOf(sh).filter(x => !done(w.items[x.no]));
  const list = open.filter(x => w.items[x.no].cur.s.length);
  const cells = w.date.map((it, i) => ({ i, it })).filter(({ it }) => !done(it) && it.cur.s.length).map(({ i, it }) => ({ i, at: it.cur.on || Date.now(), image: Note.image(it.cur, CELL_W[i]) }));
  if (!list.length && !cells.length) return say('먼저 노트 칸에 문장을 써 주세요.');
  // 처음 채점하는 문장이 있을 때만 스스로 확인하게 한다. 틀린 문장을 다시 채점할 때는 묻지 않는다.
  if (list.some(x => !w.items[x.no].tries.length) && !await askCheck()) return;
  const short = roundOf(view.sheet) > 1;   // 2차는 힌트와 해설을 절반으로 줄인다
  let how = null;
  if (!S.key && !(how = await askDemo())) return;
  view.busy = true; view.error = view.msg = ''; view.notes = {}; view.fresh = {};
  Note.lock(true); render();
  try {
    const good = i => how === 'o' || how === 'mix' && i % 2 === 0;
    const { items: res, dates } = how ? { items: list.map((x, i) => demo(x, good(i), how === 'verb' && sh.type, short)), dates: cells.map((c, i) => demoDate(c, good(i))) }
      : await Grader.grade(S.key, sh, { ...kid(), name: nameOf(sh).en, short }, list.map(x => ({ item: x, image: Note.image(w.items[x.no].cur, WIDE), before: w.items[x.no].tries.at(-1)?.read })), cells);
    if (short) dates.forEach(r => { r.hint = Grader.brief(r.hint); r.why = Grader.brief(r.why); });
    [...dates, ...res].forEach(r => apply(w, r));
    const o = res.filter(r => r.r === 'O').length, x = res.filter(r => r.r === 'X').length, rest = open.length - list.length;
    view.msg = `${how ? '채점 흉내: ' : ''}${list.length ? `${o}문장 맞았어요.` : ''}${x ? ` ${x}문장은 아래 도움말을 보고 다시 써 봐요.` : ''}${rest ? ` 아직 안 쓴 문장이 ${rest}개 있어요.` : ''}${dates.some(r => r.r === 'X') ? ' 날짜 칸도 다시 살펴봐요.' : w.date.some(it => !done(it) && !it.cur.s.length) ? ' 날짜 칸도 써 봐요.' : ''}`.trim();
    await saveWork(who, uid);
  } catch (e) {
    console.error(e.code || e, e.detail || '');
    view.error = ERRORS[e.code] || '채점하지 못했어요. 다시 한 번 눌러 주세요.';
  } finally {
    view.busy = false; Note.lock(false); Note.forget(); render();
    if (!view.error && whole(uid)) scrollTo(0, 0);
    else if (!view.error) document.querySelector('.row:not(.ok) .pop')?.closest('.row').scrollIntoView({ block: 'center' });
  }
}
// 키가 없을 때: 글씨는 읽지 않고, 고른 결과로 화면의 흐름만 보여 준다.
function demo(x, good, verb, short) {
  const cut = short ? Grader.brief : s => s;
  if (good) return { no: x.no, r: 'O', read: x.a, tips: [], hint: '', why: '', fix: '' };
  return { no: x.no, r: 'X', read: '(흉내라서 읽지 않았어요)', tips: [], hint: verb ? Grader.verbHelp('swap', verb, kid().easy, short) : cut(x.hint), why: cut(x.why), fix: x.a };
}
function demoDate(c, good) {
  const fix = Dates.answer(c.i, c.at) || 'Sunny';
  return { key: 'd' + c.i, r: good ? 'O' : 'X', read: good ? fix : '(흉내)', tips: [], hint: good ? '' : '철자를 한 글자씩 다시 살펴봐요.', why: Dates.why(c.i, c.at, fix), fix };
}
// 채점하기 전에 순서대로 확인한다. 앞의 것을 확인해야 다음 것을, 모두 확인해야 "채점하기"를 누를 수 있다.
const CHECKS = ['문장 종류를 확인했나요?', '문장의 첫 글자가 대문자인 것을 확인했나요?'];
function askCheck() {
  const d = $('#dlg');
  d.innerHTML = `<form method="dialog" class="checks"><h2>채점하기 전에 확인해요</h2>${CHECKS.map((c, i) => `<label><input type="checkbox" ${i ? 'disabled' : ''}><span>${i + 1}. ${c}</span></label>`).join('')}<button class="main" value="ok" disabled>채점하기</button><button class="link" value="">다시 살펴보기</button></form>`;
  const box = [...d.querySelectorAll('input')], go = d.querySelector('.main');
  d.querySelector('form').onchange = () => {
    box.forEach((b, i) => { if (i) { b.disabled = !box[i - 1].checked; if (b.disabled) b.checked = false; } });
    go.disabled = !box.every(b => b.checked);
  };
  d.returnValue = '';
  d.showModal();
  return new Promise(ok => d.addEventListener('close', () => ok(d.returnValue === 'ok'), { once: true }));
}
async function finishUnit() {
  Note.finish();
  if (!allO(view.sheet)) return;
  const uid = view.sheet;
  work().fin = Date.now();
  await saveWork();
  const next = nextUnit();
  Note.forget(); Object.assign(view, { page: 'home', group: null, all: false }); render(); scrollTo(0, 0);
  say(`${title(uid)}을 끝냈어요!${next ? ` 다음은 ${title(next)}이에요.` : ''}`.replace(/차을/, '차를').replace(/차이에요/, '차예요'));
}
function askDemo() {
  const d = $('#dlg');
  d.innerHTML = `<form method="dialog"><h2>채점 흉내 내기</h2><p>API 키가 없어서 글씨를 읽을 수 없습니다. 화면의 흐름을 볼 수 있게 결과를 골라 주세요. 힌트와 해설은 미리 써 둔 예시입니다.</p>
    <button class="sub" value="mix">맞음과 틀림을 번갈아</button><button class="sub" value="x">모두 틀림</button><button class="sub" value="verb">be동사와 일반동사를 헷갈림</button><button class="sub" value="o">모두 맞음</button><button class="link" value="">그만두기</button></form>`;
  d.returnValue = '';
  d.showModal();
  return new Promise(ok => d.addEventListener('close', () => ok(d.returnValue), { once: true }));
}

/* ---------- 비밀번호 ---------- */
function ask(html, more = '') {
  const d = $('#dlg');
  d.innerHTML = `<form method="dialog">${html}<button class="sub" value="ok">확인</button>${more}<button class="link" value="" formnovalidate>취소</button></form>`;
  d.returnValue = '';
  d.showModal();
  return new Promise(ok => d.addEventListener('close', () => ok({ how: d.returnValue, text: d.querySelector('input')?.value.trim() || '' }), { once: true }));
}
const pinBox = type => `<input type="${type}" inputmode="numeric" maxlength="4" pattern="[0-9]{4}" required autocomplete="off" aria-label="비밀번호 숫자 네 자리">`;
async function newPin() {
  const a = await ask(`<h2>부모님 비밀번호 정하기</h2><p>아이가 정답을 보거나 결과를 바꾸지 못하게 합니다. 숫자 네 자리를 넣어 주세요.</p>${pinBox('text')}`);
  if (a.how !== 'ok') return false;
  S.pin = a.text; await saveSet();
  return true;
}
async function enterParent() {
  if (!S.pin) return newPin();
  const a = await ask(`<h2>부모님 비밀번호</h2>${pinBox('password')}`, S.key ? '<button class="link" value="forgot" formnovalidate>비밀번호를 잊었어요</button>' : '');
  if (a.how === 'forgot') {
    const b = await ask('<h2>비밀번호 다시 정하기</h2><p>이 앱에 넣어 둔 API 키를 넣으면 비밀번호를 다시 정할 수 있습니다.</p><input type="password" required autocomplete="off" aria-label="API 키">');
    if (b.how !== 'ok') return false;
    if (b.text === S.key) return newPin();
    say('저장된 API 키와 달라요.');
    return false;
  }
  if (a.how !== 'ok') return false;
  if (a.text !== S.pin) say('비밀번호가 달라요.');
  return a.text === S.pin;
}
// 부모님 메뉴를 열어 둔 채 5분 넘게 자리를 비우면 닫는다.
let left = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) left = Date.now();
  else if (view.parent && Date.now() - left > 3e5) { view.parent = false; render(); }
});

/* ---------- 백업 ---------- */
const makeBackup = () => ({ kind: 'english-writing-backup', version: 1, v: S.v, at: Date.now(), kids: S.kids, use: S.use,
  works: Object.fromEntries(Object.entries(works).filter(([, w]) => cellsOf(w).some(it => it.tries.length || it.cur.s.length))) });
async function saveBackup() {
  const file = new File([JSON.stringify(makeBackup())], `영어작문기록_${dayKey(Date.now())}.json`, { type: 'application/json' });
  let sent = false;
  // 아이패드에서는 공유 창의 "파일에 저장"을 쓰고, 안 되면 내려받는다.
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); sent = true; } catch (e) { if (e.name === 'AbortError') return; }
  }
  if (!sent) {
    const a = document.createElement('a'), url = URL.createObjectURL(file);
    a.href = url; a.download = file.name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  S.backup = Date.now(); await saveSet(); render();
}
function validBackup(b) {
  const num = Number.isFinite, str = v => typeof v === 'string', map = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const ink = c => Array.isArray(c.s) && c.s.every(p => Array.isArray(p) && p.length > 1 && p.length % 2 === 0 && p.every(num)) && Number.isInteger(c.lines) && c.lines >= 1 && c.lines <= 4 && (c.on === undefined || num(c.on));
  const cell = it => map(it) && map(it.cur) && ink(it.cur) && Array.isArray(it.tries) && it.tries.every(t => map(t) && ink(t) && (t.r === 'O' || t.r === 'X') && num(t.at) && ['read', 'hint', 'why', 'fix'].every(k => str(t[k])) && Array.isArray(t.tips) && t.tips.every(str));
  return b?.kind === 'english-writing-backup' && b.version === 1 && num(b.at) && map(b.use) && map(b.works)
    && Object.entries(b.use).every(([m, u]) => /^\d{4}-\d\d$/.test(m) && map(u) && Object.values(u).every(x => num(x.usd) && num(x.n)))
    && Array.isArray(b.kids) && b.kids.length > 0 && b.kids.every(k => /^k\d+$/.test(k.id) && str(k.name) && str(k.level) && (k.start === undefined || Number.isInteger(k.start)))
    && Object.entries(b.works).every(([id, w]) => /^k\d+\/[\w-]+(@2)?$/.test(id) && (w.fin === undefined || num(w.fin)) && Array.isArray(w.date) && w.date.length === 5 && w.date.every(cell) && map(w.items) && Object.entries(w.items).every(([no, it]) => /^\d+$/.test(no) && cell(it)));
}
// "끝났다" 버튼과 2차가 생기기 전의 기록을 맞춘다. 이미 모두 맞힌 번호는 끝낸 것으로 하고, 둘째도 19번부터 한 것으로 본다(부모님 확인).
function upgrade(kids, all) {
  for (const k of kids) if (k.id === 'k2' && (k.start ?? 1) === 1) k.start = 19;
  return Object.entries(all).filter(([, w]) => {
    const its = Object.values(w.items);
    if (w.fin || !its.length || !its.every(done)) return false;
    w.fin = Math.max(...its.flatMap(it => it.tries.map(t => t.at || 1)));
    return true;
  });
}
async function restoreBackup(file) {
  let b, ok = false;
  try { b = JSON.parse(await file.text()); ok = validBackup(b); } catch (e) { /* 아래에서 안내 */ }
  if (!ok) return say('백업 파일이 아니거나 내용이 깨져 있습니다. 기록은 그대로입니다.');
  const a = await ask(`<h2>${dayName(dayKey(b.at))} 백업으로 되살리기</h2><p>지금 이 기기에 있는 두 아이의 글씨와 채점 기록이 백업한 때의 것으로 모두 바뀝니다. 그 뒤에 쓴 것은 사라집니다.</p>`);
  if (a.how !== 'ok') return;
  clearTimeout(timer);
  if (!(b.v >= 3)) upgrade(b.kids, b.works);
  Object.assign(S, { kids: b.kids, kid: b.kids[0].id, use: b.use, backup: b.at });
  try {
    await Store.swap((await Store.keys()).filter(k => String(k).startsWith('work/')), [...Object.entries(b.works).map(([id, w]) => ['work/' + id, w]), ['set', setOf()]]);
  } catch (e) { return failed(e); }
  location.reload();
}

/* ---------- 누르기 ---------- */
document.addEventListener('click', async e => {
  const sum = e.target.closest('.parent>summary');
  if (sum) { e.preventDefault(); if (view.busy || !view.parent && !await enterParent()) return; view.parent = !view.parent; view.answers = view.day = view.shown = null; return render(); }
  const b = e.target.closest('button');
  if (!b || view.busy) return;
  const d = b.dataset;
  if (d.act === 'grade') return grade();
  if (d.act === 'finish') return finishUnit();
  if (d.act === 'home') { Note.finish(); Note.forget(); view.page = 'home'; view.group = null; view.all = false; render(); return scrollTo(0, 0); }
  if (d.act === 'all') { view.all = !view.all; view.group = null; return render(); }
  if (d.act === 'pick') return $('#file').click();
  if (d.act === 'backup') return saveBackup();
  if (d.act === 'restore') return $('#restore').click();
  if (d.act === 'pin') { if (await newPin()) say('비밀번호를 바꿨습니다.'); return; }
  if (d.shown) { view.shown = view.shown === d.shown ? null : d.shown; return render(); }
  if (d.act === 'addkid') { S.kids.push({ id: 'k' + Date.now(), name: '아이', level: '초등학생. 영어를 막 배우기 시작한 정도', easy: true }); await loadWorks(); await saveSet(); return render(); }
  if (d.group) { view.group = +d.group; return render(); }
  if (d.kid) { S.kid = d.kid; view.group = view.look = view.answers = null; view.all = false; await saveSet(); return render(); }
  if (d.open) {
    const red = roundOf(d.open) > 1 && Object.values(work(uidOf(sheetOf(d.open))).items).some(misses);
    Object.assign(view, { page: 'write', sheet: d.open, parent: false, answers: null, msg: '우리말을 보고 영어로 써 보세요. 다 쓰면 "채점하기"를 눌러요.' + (red ? ' 번호에 빨간 밑줄이 있으면 1차에서 틀렸던 문장이에요.' : ''), error: '', notes: {}, fresh: {} });
    render(); return scrollTo(0, 0);
  }
  if (d.answers) { view.answers = view.answers === d.answers ? null : d.answers; return render(); }
  if (d.wipe) {
    if (!confirm(`${label(kid())}의 ${title(d.wipe)} 글씨와 채점 기록을 모두 지울까요? 되돌릴 수 없습니다.`)) return;
    works[S.kid + '/' + d.wipe] = newWork(sheetOf(d.wipe)); await saveWork(S.kid, d.wipe); return render();
  }
  if (d.flip) {
    const [id, no, i, who] = d.flip.split('|'), t = itemOf(work(id, who), no).tries[i], x = itemsOf(sheetOf(id), S.kids.find(k => k.id === who)).find(x => x.no === +no) || { hint: '다시 살펴봐요.', why: '', a: t.fix };
    t.r = t.r === 'O' ? 'X' : 'O'; t.doubt = false;
    if (t.r === 'X') { delete work(id, who).fin; t.hint ||= x.hint; t.why ||= x.why; t.fix ||= x.a; }
    await saveWork(who, id); return render();
  }
  if (!view.sheet) return;
  const w = work(), key = d.fold || d.doubt || d.more, it = w && key && itemOf(w, key);
  if (!it) return;
  Note.finish(); view.fresh = {};
  if (d.fold) it.open = !it.open;
  if (d.doubt) { it.tries.at(-1).doubt = true; it.cur = { s: it.tries.at(-1).s, lines: Math.max(/^d/.test(key) ? 1 : 2, it.tries.at(-1).lines), on: it.tries.at(-1).on }; say('틀린 횟수에서 뺐어요. 더 또박또박 고쳐 쓰고 다시 채점해요.'); }
  if (d.more) it.cur.lines++;
  await saveWork(); render();
});
document.addEventListener('submit', async e => {
  const f = e.target;
  if (f.id === 'keyform') {
    e.preventDefault();
    const key = $('#key').value.trim(), msg = $('#keymsg');
    if (!key) return;
    msg.textContent = '확인하고 있습니다.';
    try { await Grader.checkKey(key); S.key = key; await saveSet(); render(); $('#keymsg').textContent = '연결되었습니다. 저장했습니다.'; }
    catch (err) { msg.textContent = err.code === 'offline' ? '인터넷 연결을 확인해 주세요.' : `이 키로 연결할 수 없습니다. (${err.detail || err.code})`; }
  } else if (f.classList.contains('kidform')) {
    e.preventDefault();
    Object.assign(S.kids.find(k => k.id === f.dataset.id), { name: f.elements.name.value.trim() || '아이', level: f.elements.level.value.trim() || LEVEL, easy: f.elements.easy.checked, start: Math.max(1, Math.round(+f.elements.start.value) || 1) });
    await saveSet(); render(); say('저장했습니다.');
  }
});
document.addEventListener('change', e => { if (e.target.id === 'look') { view.look = e.target.value; view.answers = null; render(); $('#look').focus(); } if (e.target.id === 'day') { view.day = e.target.value; view.shown = null; render(); $('#day').focus(); } });
$('#restore').addEventListener('change', async e => { const f = e.target.files[0]; if (f) await restoreBackup(f); e.target.value = ''; });
const validSheet = sh => sh?.kind === 'english-writing-sheet' && /^[\w-]{1,20}$/.test(sh.id) && Array.isArray(sh.items) && sh.items.length > 0 && sh.items.every(x => Number.isInteger(x.no) && typeof x.ko === 'string' && typeof x.a === 'string' && Array.isArray(x.ok));
async function putFile(f) {
  const data = JSON.parse(await f.text()), list = data.kind === 'english-writing-set' ? data.sheets : [data];
  if (!Array.isArray(list) || !list.length || !list.every(validSheet)) throw new Error('kind');
  await keepSheets(list);
  for (const sh of list) { S.sheets[sh.id] = sh; bundled.delete(sh.id); }
  if (Number.isFinite(data.at)) S.made = data.at;
  await loadWorks(); await saveSet(); render();
  navigator.storage?.persist?.().catch(() => {});
  return list;
}
$('#file').addEventListener('change', async e => {
  const files = [...e.target.files]; e.target.value = '';
  for (const f of files) {
    try { const list = await putFile(f); say(`${list.length > 1 ? list.length + '개 번호의' : num(list[0]) + '번'} 문제지를 넣었습니다.`); }
    catch (err) { if (err.code === 'save') failed(err); else { console.error(err); say(`${f.name}은 문제지 파일이 아닙니다.`); } }
  }
});

(async () => {
  try {
    const saved = await Store.get('set');
    const was = saved ? saved.v || 1 : S.v;
    if (saved) Object.assign(S, saved);
    S.kids.forEach(k => { k.start ??= k.id === 'k1' ? 19 : 1; });   // 시작 번호가 생기기 전에 저장한 기록
    S.sheets = await Store.get('sheets') || saved?.sheets || {};
    if (saved && !saved.v) {   // 둘째 탭이 생기기 전에 저장한 기록
      const old = S.kids.find(k => k.name === '둘째');
      if (old) Object.assign(old, { easy: true, level: SECOND.level }); else S.kids.push({ ...SECOND });
    }
    for (const sh of window.SHEETS || []) { S.sheets[sh.id] = sh; bundled.add(sh.id); }
    await loadWorks();
    if (was < 3) {
      const all = upgrade(S.kids, works);
      S.v = 3;
      await Store.swap([], [...all.map(([id, w]) => ['work/' + id, w]), ['set', setOf()]]);
    }
    if (!window.SHEETS) Sync.start({ name: 'english-writing', files: ['영어작문_문제지.json'], calm: () => view.page === 'home' && !view.busy, say, put: putFile });
    render();
    if (location.protocol !== 'file:' && isSecureContext) navigator.serviceWorker?.register('sw.js').catch(() => {});
  } catch (e) { console.error(e); $('#app').textContent = '저장된 기록을 열지 못했어요. 브라우저를 닫았다가 다시 열어 주세요.'; }
})();
