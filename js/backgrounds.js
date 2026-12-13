/* ==========================================================================
   프리셋 배경 5종 — 외부 이미지 없이 캔버스로 그립니다 (서버비 0원 원칙)
   ========================================================================== */

function rnd(seed) {
  let s = seed;
  return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
}

function base(w, h, stops) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, w * 0.35, h);
  stops.forEach(([p, col]) => g.addColorStop(p, col));
  x.fillStyle = g; x.fillRect(0, 0, w, h);
  return { c, x };
}

function vignette(x, w, h, strength = 0.55) {
  const g = x.createRadialGradient(w * 0.5, h * 0.42, Math.min(w, h) * 0.18, w * 0.5, h * 0.5, Math.max(w, h) * 0.78);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, `rgba(0,0,0,${strength})`);
  x.fillStyle = g; x.fillRect(0, 0, w, h);
}

function grain(x, w, h, n = 2600, alpha = 0.05) {
  const r = rnd(7);
  x.save();
  for (let i = 0; i < n; i++) {
    x.fillStyle = `rgba(255,255,255,${alpha * r()})`;
    x.fillRect(r() * w, r() * h, 1.4, 1.4);
  }
  x.restore();
}

function bokeh(x, w, h, n, hue) {
  const r = rnd(hue * 31 + 3);
  for (let i = 0; i < n; i++) {
    const cx = r() * w, cy = r() * h * 0.9, rad = (0.02 + r() * 0.09) * w;
    const g = x.createRadialGradient(cx, cy, 0, cx, cy, rad);
    const a = 0.05 + r() * 0.12;
    g.addColorStop(0, `hsla(${hue + r() * 30}, 70%, ${62 + r() * 20}%, ${a})`);
    g.addColorStop(0.65, `hsla(${hue + r() * 30}, 70%, 60%, ${a * 0.45})`);
    g.addColorStop(1, 'hsla(0,0%,0%,0)');
    x.fillStyle = g;
    x.beginPath(); x.arc(cx, cy, rad, 0, Math.PI * 2); x.fill();
  }
}

/* 1. 서재 — 따뜻한 목재 책장 */
function library(w, h) {
  const { c, x } = base(w, h, [[0, '#241a14'], [0.5, '#1a1310'], [1, '#0d0908']]);
  const r = rnd(11);
  const shelfH = h / 7.5;
  for (let s = 0; s < 7; s++) {
    const y = shelfH * s + shelfH * 0.12;
    // 책등
    let bx = -20;
    while (bx < w + 20) {
      const bw = 18 + r() * 26;
      const bh = shelfH * (0.55 + r() * 0.42);
      const hue = 18 + r() * 30;
      const light = 16 + r() * 28;
      x.fillStyle = `hsl(${hue}, ${25 + r() * 25}%, ${light}%)`;
      x.fillRect(bx, y + shelfH - bh, bw - 3, bh);
      x.fillStyle = `rgba(255,220,180,${0.05 + r() * 0.06})`;
      x.fillRect(bx + 2, y + shelfH - bh + 6, 2, bh - 14);
      // 금박 띠
      if (r() > 0.6) {
        x.fillStyle = `rgba(214,178,110,${0.25 + r() * 0.3})`;
        x.fillRect(bx + 4, y + shelfH - bh + bh * 0.18, bw - 11, 2);
      }
      bx += bw;
    }
    // 선반 판
    const yg = x.createLinearGradient(0, y + shelfH, 0, y + shelfH + shelfH * 0.1);
    yg.addColorStop(0, 'rgba(96,64,42,0.95)');
    yg.addColorStop(1, 'rgba(28,18,12,0.95)');
    x.fillStyle = yg;
    x.fillRect(0, y + shelfH, w, shelfH * 0.11);
    x.fillStyle = 'rgba(0,0,0,0.45)';
    x.fillRect(0, y + shelfH + shelfH * 0.11, w, 8);
  }
  // 따뜻한 스탠드 불빛
  const lg = x.createRadialGradient(w * 0.78, h * 0.22, 10, w * 0.78, h * 0.22, w * 0.85);
  lg.addColorStop(0, 'rgba(255,196,110,0.42)');
  lg.addColorStop(0.35, 'rgba(240,150,70,0.16)');
  lg.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = lg; x.fillRect(0, 0, w, h);
  bokeh(x, w, h, 14, 30);
  vignette(x, w, h, 0.7);
  grain(x, w, h, 2600, 0.05);
  return c;
}

/* 2. 칠판 — 학교 서재 분위기의 슬레이트 */
function chalkboard(w, h) {
  const { c, x } = base(w, h, [[0, '#1d2a25'], [0.55, '#15201c'], [1, '#0b1210']]);
  // 분필 얼룩
  const r = rnd(23);
  for (let i = 0; i < 60; i++) {
    const cx = r() * w, cy = r() * h, rad = 40 + r() * 260;
    const g = x.createRadialGradient(cx, cy, 0, cx, cy, rad);
    g.addColorStop(0, `rgba(220,235,225,${0.012 + r() * 0.022})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g; x.beginPath(); x.arc(cx, cy, rad, 0, Math.PI * 2); x.fill();
  }
  // 지운 자국
  x.save();
  x.strokeStyle = 'rgba(226,238,230,0.10)';
  x.lineWidth = 26;
  for (let i = 0; i < 4; i++) {
    x.beginPath();
    const yy = h * (0.2 + i * 0.18);
    x.moveTo(w * 0.08, yy);
    x.bezierCurveTo(w * 0.35, yy - 30, w * 0.6, yy + 34, w * 0.92, yy - 12);
    x.stroke();
  }
  x.restore();
  // 나무 테두리
  const frame = Math.round(w * 0.035);
  const fg = x.createLinearGradient(0, 0, frame, 0);
  fg.addColorStop(0, '#6b4a2c'); fg.addColorStop(1, '#3a2617');
  x.fillStyle = fg;
  x.fillRect(0, 0, frame, h); x.fillRect(w - frame, 0, frame, h);
  x.fillRect(0, 0, w, frame); x.fillRect(0, h - frame, w, frame);
  x.fillStyle = 'rgba(255,255,255,0.10)';
  x.fillRect(frame, frame, 2, h - frame * 2);
  // 조명
  const lg = x.createRadialGradient(w * 0.2, h * 0.08, 10, w * 0.2, h * 0.08, w * 1.1);
  lg.addColorStop(0, 'rgba(200,225,210,0.16)');
  lg.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = lg; x.fillRect(0, 0, w, h);
  vignette(x, w, h, 0.62);
  grain(x, w, h, 2200, 0.045);
  return c;
}

/* 3. 조명 보케 — 다크 스튜디오 + 은은한 조명 */
function bokehStudio(w, h) {
  const { c, x } = base(w, h, [[0, '#0a1116'], [0.45, '#0d1a20'], [1, '#05090b']]);
  bokeh(x, w, h, 30, 168);
  bokeh(x, w, h, 12, 205);
  const lg = x.createRadialGradient(w * 0.5, h * 0.12, 20, w * 0.5, h * 0.12, w);
  lg.addColorStop(0, 'rgba(120,220,235,0.16)');
  lg.addColorStop(0.5, 'rgba(60,140,170,0.05)');
  lg.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = lg; x.fillRect(0, 0, w, h);
  // 바닥 반사
  const gg = x.createLinearGradient(0, h * 0.72, 0, h);
  gg.addColorStop(0, 'rgba(0,0,0,0)');
  gg.addColorStop(1, 'rgba(90,180,200,0.10)');
  x.fillStyle = gg; x.fillRect(0, h * 0.72, w, h * 0.28);
  vignette(x, w, h, 0.62);
  grain(x, w, h, 1800, 0.035);
  return c;
}

/* 4. 창가 — 아침 커튼빛 */
function windowLight(w, h) {
  const { c, x } = base(w, h, [[0, '#efe3d2'], [0.5, '#d9c7b1'], [1, '#8c7663']]);
  // 창틀
  x.fillStyle = 'rgba(96,78,62,0.55)';
  x.fillRect(w * 0.06, h * 0.05, w * 0.53, h * 0.62);
  const win = x.createLinearGradient(w * 0.06, h * 0.05, w * 0.6, h * 0.67);
  win.addColorStop(0, 'rgba(255,250,232,0.96)');
  win.addColorStop(0.6, 'rgba(236,226,200,0.85)');
  win.addColorStop(1, 'rgba(196,186,166,0.75)');
  x.fillStyle = win;
  x.fillRect(w * 0.085, h * 0.075, w * 0.485, h * 0.575);
  x.fillStyle = 'rgba(96,78,62,0.5)';
  x.fillRect(w * 0.32, h * 0.075, w * 0.014, h * 0.575);
  x.fillRect(w * 0.085, h * 0.35, w * 0.485, w * 0.014);
  // 커튼
  x.save();
  const cg = x.createLinearGradient(w * 0.55, 0, w, 0);
  cg.addColorStop(0, 'rgba(246,238,224,0.55)');
  cg.addColorStop(0.55, 'rgba(236,226,210,0.42)');
  cg.addColorStop(1, 'rgba(214,200,182,0.6)');
  x.fillStyle = cg;
  x.beginPath();
  x.moveTo(w * 0.56, 0);
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    x.lineTo(w * (0.56 + 0.46 * t), h * (0.02 + 0.03 * Math.sin(t * 9)));
  }
  x.lineTo(w, h); x.lineTo(w * 0.56, h);
  x.closePath(); x.fill();
  x.restore();
  // 빛 번짐
  const sg = x.createRadialGradient(w * 0.3, h * 0.3, 20, w * 0.3, h * 0.3, w * 1.0);
  sg.addColorStop(0, 'rgba(255,248,228,0.5)');
  sg.addColorStop(1, 'rgba(255,240,210,0)');
  x.fillStyle = sg; x.fillRect(0, 0, w, h);
  // 테이블 그림자
  const tg = x.createLinearGradient(0, h * 0.78, 0, h);
  tg.addColorStop(0, 'rgba(70,54,40,0.0)');
  tg.addColorStop(1, 'rgba(60,44,32,0.45)');
  x.fillStyle = tg; x.fillRect(0, h * 0.78, w, h * 0.22);
  grain(x, w, h, 2000, 0.03);
  return c;
}

/* 5. 단색 스튜디오 — 무광 차콜 */
function solidStudio(w, h) {
  const { c, x } = base(w, h, [[0, '#2b3238'], [0.45, '#20262b'], [1, '#121619']]);
  const lg = x.createRadialGradient(w * 0.5, h * 0.3, 10, w * 0.5, h * 0.34, w * 0.9);
  lg.addColorStop(0, 'rgba(180,205,220,0.14)');
  lg.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = lg; x.fillRect(0, 0, w, h);
  const gg = x.createLinearGradient(0, h * 0.75, 0, h);
  gg.addColorStop(0, 'rgba(0,0,0,0)');
  gg.addColorStop(1, 'rgba(0,0,0,0.35)');
  x.fillStyle = gg; x.fillRect(0, h * 0.75, w, h * 0.25);
  vignette(x, w, h, 0.5);
  grain(x, w, h, 1400, 0.03);
  return c;
}

export const PRESETS = [
  { id: 'library', name: '서재', make: library },
  { id: 'chalkboard', name: '칠판', make: chalkboard },
  { id: 'bokeh', name: '조명 보케', make: bokehStudio },
  { id: 'window', name: '창가', make: windowLight },
  { id: 'solid', name: '차콜', make: solidStudio },
];

export function makePreset(id, w = 1080, h = 1920) {
  const p = PRESETS.find((k) => k.id === id) || PRESETS[0];
  return p.make(w, h);
}

/* 썸네일용 소형 캔버스 */
export function presetThumb(id, w = 90, h = 160) {
  return makePreset(id, w, h);
}
