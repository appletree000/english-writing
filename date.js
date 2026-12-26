// 맨 위 날짜 칸 채점. AI는 글씨를 읽기만 하고, 맞는지는 이 기기의 날짜로 앱이 정한다.
const Dates = (() => {
  const CELLS = ['Date', 'Month', 'Year', 'Day', 'Weather'];
  const MONTHS = 'January February March April May June July August September October November December'.split(' ');
  const DAYS = 'Sunday Monday Tuesday Wednesday Thursday Friday Saturday'.split(' ');
  const WEATHER = 'sunny cloudy rainy snowy windy foggy stormy rainbow'.split(' ');
  const KO = '일월화수목금토';
  const NTH = 'first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth'.split(' ');
  const word = n => n <= 20 ? NTH[n - 1] : n === 30 ? 'thirtieth' : (n < 30 ? 'twenty-' : 'thirty-') + NTH[n % 10 - 1];
  const nice = n => word(n).replace(/^./, c => c.toUpperCase());

  // 그 칸의 바른 답. 날씨는 정해진 답이 없다.
  function answer(i, at) {
    const d = new Date(at);
    return [nice(d.getDate()), MONTHS[d.getMonth()], String(d.getFullYear()), DAYS[d.getDay()], ''][i];
  }
  function why(i, at, fix) {
    const d = new Date(at), n = d.getDate();
    return [`${n}일은 ${nice(n)}예요. 날짜는 숫자 말고 순서를 나타내는 영어 낱말로 써요.`,
      `${d.getMonth() + 1}월은 ${fix}예요. 달 이름은 언제나 대문자로 시작해요.`,
      `올해는 ${fix}년이에요.`,
      `${KO[d.getDay()]}요일은 ${fix}예요. 요일 이름은 언제나 대문자로 시작해요.`,
      '철자를 한 글자씩 보면서 읽어 봐요.'][i];
  }

  // r: { read, unsure_capital, misspelled, fix }  at: 아이가 그 칸을 쓴 때
  function judge(i, r, at) {
    const key = 'd' + i, read = String(r?.read || '').trim().slice(0, 60), flat = read.replace(/[.,]+$/, '').replace(/\s+/g, ' ').trim();
    if (!flat) return { key, r: '?', read };
    const low = flat.toLowerCase(), good = answer(i, at), out = { key, r: 'O', read, tips: [], hint: '', why: '', fix: good };
    let hint = '';
    if (i === 0) {
      const n = new Date(at).getDate(), num = low.match(/\d+/), said = low.replace(/^the /, '').replace(/[ -]+/g, '-');
      if (num) {
        // 부모님 결정: 날짜는 26이나 26th처럼 숫자로 쓰면 틀린 것으로 한다.
        hint = (+num[0] === n ? '' : '오늘이 며칠인지 달력을 확인해 봐요. ') + `숫자 말고 ${n > 2 ? 'First, Second' : 'Third, Fourth'}처럼 순서를 나타내는 영어 낱말로 써요.`;
      } else if (said !== word(n)) {
        const other = Array.from({ length: 31 }, (_, k) => word(k + 1)).includes(said);
        hint = other ? '오늘이 며칠인지 달력을 확인해 봐요.' : '날짜를 나타내는 말의 철자를 한 글자씩 살펴봐요.';
      }
    } else if (i === 1 || i === 3) {
      const all = i === 1 ? MONTHS : DAYS, what = i === 1 ? '달' : '요일';
      if (low === good.toLowerCase()) {
        if (/^[a-z]/.test(flat)) { if (r.unsure_capital) out.tips.push('첫 글자는 더 크게 써 주세요.'); else hint = `철자는 맞았어요. ${what} 이름의 첫 글자를 어떻게 쓰는지 떠올려 봐요.`; }
      } else if (all.some(x => x.toLowerCase() === low)) hint = i === 1 ? '지금이 몇 월인지 확인해 봐요.' : '오늘이 무슨 요일인지 확인해 봐요.';
      else if (low.length >= 3 && good.toLowerCase().startsWith(low)) hint = `${what} 이름을 줄이지 말고 끝까지 써 봐요.`;
      else hint = /^\d+$/.test(low) ? `${what} 이름을 영어로 써 봐요.` : '철자를 한 글자씩 다시 살펴봐요.';
    } else if (i === 2) {
      if (low !== good) hint = '올해가 몇 년인지 숫자 네 개로 써 봐요.';
    } else {
      // 날씨는 철자만 본다. 실제 날씨와 견주지 않고 대문자도 따지지 않는다.
      const fix = String(r.fix || '').trim().slice(0, 60);
      out.fix = read;
      if (r.misspelled && !WEATHER.includes(low)) {
        if (!fix || fix.toLowerCase() === low) return { key, r: '?', read };
        out.fix = fix; hint = '날씨 낱말의 철자를 한 글자씩 다시 살펴봐요.';
      }
    }
    if (hint) Object.assign(out, { r: 'X', hint, why: why(i, at, out.fix) });
    return out;
  }
  return { CELLS, answer, why, judge, word };
})();
