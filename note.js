// 영어 노트 칸. 획은 노트 칸 기준 좌표로 저장한다. 획 하나: [x, y, x, y, ...]
const Note = (() => {
  const PITCH = 170, ROWS = [24, 66, 108, 150], REACH = 13, RES = 1.5;
  const undo = [];
  let tool = 'pen', cur = null, frame = 0, locked = false;
  let find = () => null, changed = () => {};
  let penOnly = false;   // 터치펜을 한 번 알아보면 손가락은 화면을 넘기는 데만 쓴다
  try { penOnly = localStorage.getItem('ew-pen') === '1'; } catch (e) { /* 없어도 된다 */ }

  const html = (key, w, lines, label, still) =>
    `<canvas class="note${still ? ' still' : ''}" data-note="${key}" width="${w * RES}" height="${lines * PITCH * RES}" style="aspect-ratio:${w}/${lines * PITCH}" ${still ? 'role="img"' : ''} aria-label="${label}"></canvas>`;

  function paint(c, strokes, live) {
    const g = c.getContext('2d'), w = c.width / RES, h = c.height / RES;
    g.setTransform(RES, 0, 0, RES, 0, 0);
    g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
    // 노트 한 칸(네 줄)마다 진한 줄로 나눈다.
    g.strokeStyle = '#33465f'; g.lineWidth = 4;
    for (let y = PITCH; y < h - 1; y += PITCH) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
    for (let y = 0; y < h; y += PITCH) ROWS.forEach((r, i) => {
      g.beginPath(); g.setLineDash(i === 1 ? [9, 8] : []);
      g.strokeStyle = i === 2 ? '#e58a86' : '#a9c6e0'; g.lineWidth = i === 2 ? 2.4 : 1.6;
      g.moveTo(0, y + r); g.lineTo(w, y + r); g.stroke();
    });
    g.setLineDash([]); g.strokeStyle = '#1b2a41'; g.lineWidth = 4.6; g.lineCap = g.lineJoin = 'round';
    for (const p of live ? [...strokes, live] : strokes) {
      g.beginPath(); g.moveTo(p[0], p[1]);
      if (p.length === 2) g.lineTo(p[0] + .1, p[1]);
      for (let i = 2; i < p.length - 2; i += 2) g.quadraticCurveTo(p[i], p[i + 1], (p[i] + p[i + 2]) / 2, (p[i + 1] + p[i + 3]) / 2);
      if (p.length > 2) g.lineTo(p[p.length - 2], p[p.length - 1]);
      g.stroke();
    }
  }
  const draw = c => { const t = find(c.dataset.note); if (t) paint(c, t.s, cur?.c === c ? cur.p : null); };
  const later = c => { frame ||= requestAnimationFrame(() => { frame = 0; draw(c); }); };
  const mount = () => { document.querySelectorAll('canvas.note').forEach(draw); marks(); };

  // 글씨가 있는 줄의 위와 아래. 옆 줄로 조금 삐져나온 획은 그 줄에 쓴 것으로 보지 않지만 잘라 내지도 않는다.
  function used(t) {
    const ys = t.s.flatMap(p => p.filter((v, i) => i % 2)), full = t.lines * PITCH;
    if (!ys.length) return [0, PITCH];
    const lo = Math.max(0, ys.reduce((a, b) => Math.min(a, b))), hi = Math.min(full, ys.reduce((a, b) => Math.max(a, b)));
    const first = Math.min(t.lines - 1, Math.floor((lo + 15) / PITCH)), last = Math.max(first, Math.floor((hi - 15) / PITCH));
    return [Math.max(0, Math.min(first * PITCH, lo - 6)), Math.min(full, Math.max((last + 1) * PITCH, hi + 6))].map(Math.round);
  }
  // 채점에 보낼 그림. 대문자를 크기로 가려야 하므로 노트의 줄도 함께 넣고, 쓰지 않은 위아래 줄은 뺀다.
  function image(t, w) {
    const c = document.createElement('canvas'), cut = document.createElement('canvas'), [y0, y1] = used(t);
    c.width = cut.width = w * RES; c.height = t.lines * PITCH * RES; cut.height = Math.round((y1 - y0) * RES);
    paint(c, t.s);
    cut.getContext('2d').drawImage(c, 0, -y0 * RES);
    return cut.toDataURL('image/png').split(',')[1];
  }
  // 부모님 메뉴에서 보는 글씨. 많이 늘어놓아도 가볍도록 캔버스 대신 선 그림으로 만든다.
  function svg(t, w, label) {
    const [y0, y1] = used(t);
    const rows = Array.from({ length: t.lines }, (_, i) => `<path d="M0 ${i * PITCH + ROWS[2]}H${w}" stroke="#e9b3b0" stroke-width="2"/>`).join('');
    const ink = t.s.map(p => `M${+p[0]} ${+p[1]}` + (p.length > 2 ? 'L' + p.slice(2).map(Number).join(' ') : 'h.1')).join('');
    return `<svg class="ink" role="img" aria-label="${label}" viewBox="0 ${y0} ${w} ${y1 - y0}" style="max-width:${Math.round(w * .62)}px">${rows}<path d="${ink}" fill="none" stroke="#1b2a41" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }

  const at = (c, e) => {
    const r = c.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top].map((v, i) => Math.round(v * (i ? c.height / r.height : c.width / r.width) / RES * 10) / 10);
  };
  function gap(x, y, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay, k = dx || dy ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy))) : 0;
    return Math.hypot(x - ax - k * dx, y - ay - k * dy);
  }
  function touches(p, x, y) {
    if (p.length === 2) return Math.hypot(x - p[0], y - p[1]) < REACH;
    for (let i = 0; i < p.length - 2; i += 2) if (gap(x, y, p[i], p[i + 1], p[i + 2], p[i + 3]) < REACH) return true;
    return false;
  }
  function wipe(x, y) {
    const [px, py] = cur.last, n = Math.ceil(Math.hypot(x - px, y - py) / REACH) || 1;
    for (let i = 1; i <= n; i++) cur.t.s = cur.t.s.filter(p => !touches(p, px + (x - px) * i / n, py + (y - py) * i / n));
    later(cur.c);
  }

  function start(e) {
    const c = e.target.closest?.('canvas.note:not(.still)');
    if (!c || cur || locked || e.button > 0) return;
    if (e.pointerType === 'pen' && !penOnly) { penOnly = true; try { localStorage.setItem('ew-pen', '1'); } catch (err) { /* 없어도 된다 */ } marks(); }
    if (penOnly && e.pointerType === 'touch') return;
    const t = find(c.dataset.note);
    if (!t) return;
    e.preventDefault();
    const p = at(c, e);
    cur = { c, t, id: e.pointerId, before: t.s, last: p, p: tool === 'pen' ? [...p] : null };
    try { c.setPointerCapture(e.pointerId); } catch (err) { /* 없어도 된다 */ }
    if (cur.p) later(c); else wipe(...p);
  }
  function move(e) {
    if (!cur || e.pointerId !== cur.id) return;
    const all = e.getCoalescedEvents?.() || [];
    for (const ev of all.length ? all : [e]) {
      const [x, y] = at(cur.c, ev);
      if (!cur.p) wipe(x, y);
      else if (Math.hypot(x - cur.last[0], y - cur.last[1]) < 1.2) continue;
      else cur.p.push(x, y);
      cur.last = [x, y];
    }
    if (cur.p) later(cur.c);
  }
  function finish() {
    if (!cur) return;
    const { c, t, before, p } = cur;
    cur = null;
    if (p) t.s = [...t.s, p];
    if (t.s === before || t.s.length === before.length) return;
    undo.push([t, before]);
    if (undo.length > 100) undo.shift();
    later(c); marks(); changed(t);
  }
  const end = e => { if (cur && e.pointerId === cur.id) finish(); };

  const bar = () => `<div class="tools" role="toolbar" aria-label="쓰기 도구"><button data-tool="pen">연필</button><button data-tool="erase">지우개</button><button data-tool="undo">되돌리기</button></div>`;
  function marks() {
    document.body.classList.toggle('penonly', penOnly);
    for (const b of document.querySelectorAll('[data-tool]')) {
      if (b.dataset.tool === 'undo') b.disabled = !undo.length;
      else b.setAttribute('aria-pressed', b.dataset.tool === tool);
    }
  }
  function press(name) {
    finish();
    if (locked) return;
    if (name === 'undo') { const last = undo.pop(); if (last) { last[0].s = last[1]; changed(last[0]); mount(); } }
    else tool = name;
    marks();
  }

  document.addEventListener('pointerdown', start);
  document.addEventListener('pointermove', move);
  document.addEventListener('pointerup', end);
  document.addEventListener('pointercancel', end);
  // 펜으로 쓰는 동안에는 화면이 밀리지 않게 한다.
  document.addEventListener('touchstart', e => {
    if (e.target.closest?.('canvas.note:not(.still)') && (cur || !penOnly || e.changedTouches[0]?.touchType === 'stylus')) e.preventDefault();
  }, { passive: false });
  document.addEventListener('click', e => { const b = e.target.closest('[data-tool]'); if (b) press(b.dataset.tool); });

  return {
    html, bar, mount, image, svg, finish, forget: () => { finish(); undo.length = 0; },
    lock: v => { finish(); locked = v; },
    setup: (f, c) => { find = f; changed = c; }
  };
})();
