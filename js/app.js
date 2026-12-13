/* ==========================================================================
   크로마 스튜디오 — 앱 로직
   촬영(실시간) · AI 누끼 · 배경 교체(촬영 후) · 9:16 녹화
   ========================================================================== */
import { Keyer } from './keyer.js';
import { PRESETS, makePreset } from './backgrounds.js';
import { StudioRecorder, downloadBlob, fmtTime, fmtBytes, pickMime, extFor } from './recorder.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

/* ---------------- 상태 ---------------- */
const DEFAULTS = { sens: 0.55, soft: 0.35, despill: 0.85, choke: 0.12, feather: 1.6, luma: 0, contrast: 0, sat: 0, bgBlur: 0, wrap: 0.35, maskSoft: 0.35 };
const S = {
  tab: 'live',
  mode: 'chroma',
  params: { ...DEFAULTS },
  key: [0.10, 0.72, 0.30],
  mirror: true,
  bg: { kind: 'preset', id: 'bokeh' },
  res: 1080,
  bitrate: 9000000,
  preferMp4: true,
  saveRaw: false,
  pickArmed: false,
  facing: 'user',
};

const canvas = $('#canvas');
let keyer = null;
try {
  keyer = new Keyer(canvas);
} catch (e) {
  console.error(e);
  showFatal(e.message);
}

/* ---------------- 슬라이더 정의 ---------------- */
const pct = (v) => Math.round(v * 100) + '';
const signed = (v) => (v > 0 ? '+' : '') + Math.round(v * 100) + '';
const SLIDERS = [
  { k: 'sens', label: '감도', min: 0, max: 1, step: 0.01, fmt: pct, wide: true },
  { k: 'despill', label: '초록 번짐 제거', min: 0, max: 1, step: 0.01, fmt: pct, wide: true },
  { k: 'soft', label: '경계 부드러움', min: 0.05, max: 1, step: 0.01, fmt: pct },
  { k: 'choke', label: '경계 조이기', min: 0, max: 0.45, step: 0.005, fmt: pct },
  { k: 'feather', label: '페더(경계 다듬기)', min: 0, max: 4, step: 0.1, fmt: (v) => v.toFixed(1) },
  { k: 'bgBlur', label: '배경 흐림', min: 0, max: 30, step: 1, fmt: (v) => Math.round(v) },
  { k: 'luma', label: '인물 밝기', min: -0.5, max: 0.5, step: 0.01, fmt: signed },
  { k: 'contrast', label: '인물 대비', min: -0.5, max: 0.5, step: 0.01, fmt: signed },
  { k: 'sat', label: '인물 채도', min: -0.5, max: 0.5, step: 0.01, fmt: signed },
  { k: 'wrap', label: '라이트랩(배경빛)', min: 0, max: 1, step: 0.01, fmt: pct },
];

const sliderInputs = {};
function buildSliders() {
  const host = $('#sliders');
  host.innerHTML = '';
  SLIDERS.forEach((d) => {
    const wrap = document.createElement('div');
    wrap.className = 'sl' + (d.wide ? ' wide' : '');
    wrap.innerHTML = `<div class="sl-top"><span>${d.label}</span><b></b></div>
      <input type="range" min="${d.min}" max="${d.max}" step="${d.step}" value="${S.params[d.k]}" aria-label="${d.label}">`;
    const input = wrap.querySelector('input');
    const out = wrap.querySelector('b');
    const paint = () => {
      const p = ((S.params[d.k] - d.min) / (d.max - d.min)) * 100;
      input.style.setProperty('--p', p + '%');
      out.textContent = d.fmt(S.params[d.k]);
    };
    input.addEventListener('input', () => {
      S.params[d.k] = parseFloat(input.value);
      paint();
    });
    paint();
    sliderInputs[d.k] = { input, paint };
    host.appendChild(wrap);
  });
}
function syncSliders() {
  SLIDERS.forEach((d) => {
    const s = sliderInputs[d.k];
    if (!s) return;
    s.input.value = S.params[d.k];
    s.paint();
  });
}

/* ---------------- 배경 ---------------- */
const presetCache = {};
function presetCanvasFor(id) {
  const key = id + '@' + canvas.width + 'x' + canvas.height;
  if (!presetCache[key]) presetCache[key] = makePreset(id, canvas.width, canvas.height);
  return presetCache[key];
}
function presetThumbFor(id) {
  const key = 'thumb-' + id;
  if (!presetCache[key]) presetCache[key] = makePreset(id, 104, 132);
  return presetCache[key];
}

let bgImageEl = null;   // 업로드 사진
let bgVideoEl = null;   // 업로드 동영상
let bgVideoURL = null;
let bgNeedsUpload = true;

function applyBg() {
  if (!keyer) return;
  bgNeedsUpload = true;
  if (S.bg.kind === 'none') { keyer.clearBackground(); return; }
  if (S.bg.kind === 'preset') keyer.setBackground(presetCanvasFor(S.bg.id));
  else if (S.bg.kind === 'image' && bgImageEl) keyer.setBackground(bgImageEl);
  else if (S.bg.kind === 'video' && bgVideoEl && bgVideoEl.readyState >= 2) keyer.setBackground(bgVideoEl);
}

function buildBgStrip(el) {
  el.innerHTML = '';
  const add = (opt, node) => {
    const b = document.createElement('button');
    b.className = 'bg-thumb' + (isCurrent(opt) ? ' on' : '');
    b.type = 'button';
    const ph = document.createElement('span');
    ph.className = 'ph';
    ph.appendChild(node);
    b.appendChild(ph);
    const lb = document.createElement('span');
    lb.textContent = opt.name;
    b.appendChild(lb);
    b.addEventListener('click', () => selectBg(opt));
    el.appendChild(b);
  };
  const isCurrent = (o) =>
    (o.kind === 'none' && S.bg.kind === 'none') ||
    (o.kind === 'preset' && S.bg.kind === 'preset' && S.bg.id === o.id) ||
    (o.kind === 'image' && S.bg.kind === 'image') ||
    (o.kind === 'video' && S.bg.kind === 'video');

  // 없음(투명체커)
  const none = document.createElement('span');
  none.className = 'none-check';
  add({ kind: 'none', name: '없음' }, none);

  // 프리셋
  PRESETS.forEach((p) => {
    const src = presetThumbFor(p.id);
    const img = new Image();
    img.src = src.toDataURL('image/jpeg', 0.72);
    img.alt = '';
    add({ kind: 'preset', id: p.id, name: p.name }, img);
  });

  // 업로드 사진
  if (bgImageEl) {
    const img = new Image();
    img.src = bgImageEl.src;
    img.alt = '내 사진';
    add({ kind: 'image', name: '내 사진' }, img);
  }
  // 업로드 영상
  if (bgVideoEl) {
    const v = document.createElement('video');
    v.src = bgVideoEl.src;
    v.muted = true; v.playsInline = true; v.loop = true;
    v.addEventListener('loadeddata', () => { v.play().catch(() => {}); }, { once: true });
    add({ kind: 'video', name: '내 영상' }, v);
  }
}

function rebuildStrips() {
  buildBgStrip($('#bgStrip'));
  buildBgStrip($('#bgStrip2'));
}

function selectBg(opt) {
  if (opt.kind === 'video' && bgVideoEl) { bgVideoEl.currentTime = 0; bgVideoEl.play().catch(() => {}); }
  S.bg = { ...opt };
  applyBg();
  rebuildStrips();
}

/* ---------------- 카메라 ---------------- */
let camStream = null;
let camVideo = null;
let camWasOn = false;

function stopCamera() {
  if (camStream) {
    camStream.getTracks().forEach((t) => { try { t.stop(); } catch (e) {} });
    camStream = null;
  }
  if (camVideo) { camVideo.srcObject = null; camVideo = null; }
  $('#led').classList.remove('on');
}

async function startCamera() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    toast('이 브라우저는 카메라를 지원하지 않습니다.');
    return false;
  }
  setMsg('◉', '카메라 준비 중…', '권한 창이 뜨면 허용을 눌러 주세요.', null);
  const baseVideo = {
    facingMode: { ideal: S.facing },
    width: { ideal: 1440 }, height: { ideal: 2560 },
    aspectRatio: { ideal: 9 / 16 }, frameRate: { ideal: 30 },
  };
  let stream = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: baseVideo, audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (e) {
    // 마이크 권한이 거절되어도 화면은 살린다
    try { stream = await navigator.mediaDevices.getUserMedia({ video: baseVideo, audio: false }); }
    catch (e2) { return camError(e2); }
  }
  camStream = stream;
  camWasOn = true;
  camVideo = document.createElement('video');
  camVideo.playsInline = true;
  camVideo.muted = true;
  camVideo.autoplay = true;
  camVideo.setAttribute('playsinline', '');
  camVideo.srcObject = stream;
  await camVideo.play().catch(() => {});
  await new Promise((res) => {
    if (camVideo.videoWidth) return res();
    camVideo.addEventListener('loadedmetadata', res, { once: true });
    setTimeout(res, 1500);
  });
  $('#led').classList.add('on');
  hideMsg();
  toast('카메라 연결됨 · 초록 배경을 자동으로 잡았습니다');
  setTimeout(autoKey, 350);
  return true;
}

function camError(e) {
  const n = e && e.name;
  let msg = '카메라를 열 수 없습니다.';
  if (n === 'NotAllowedError' || n === 'SecurityError') msg = '브라우저 주소창 옆 자물쇠에서 카메라·마이크를 허용해 주세요.';
  else if (n === 'NotFoundError') msg = '카메라를 찾지 못했습니다.';
  else if (n === 'NotReadableError') msg = '다른 앱이 카메라를 쓰고 있습니다. 그 앱을 닫고 다시 시도해 주세요.';
  setMsg('⚠', '카메라를 열 수 없어요', msg, '다시 시도', () => startCamera());
  toast(msg);
  return false;
}

/* 초록 배경 자동 감지 (가장자리 표본) */
function autoKey() {
  if (!keyer) return;
  const pts = [[0.14, 0.14], [0.86, 0.14], [0.10, 0.45], [0.90, 0.45], [0.14, 0.86], [0.86, 0.86], [0.5, 0.06], [0.5, 0.94]];
  keyer._mirrorPick = S.tab === 'live' && S.mirror;
  const good = [];
  pts.forEach(([x, y]) => {
    const c = keyer.pick(x, y);
    if (!c) return;
    if (c[1] > c[0] * 1.07 && c[1] > c[2] * 1.07) good.push(c);
  });
  if (!good.length) return false;
  const avg = [0, 1, 2].map((i) => good.reduce((a, c) => a + c[i], 0) / good.length);
  S.key = avg;
  paintSwatches();
  return true;
}

function paintSwatches() {
  const hex = '#' + S.key.map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
  $$('.swatch').forEach((el) => {
    el.style.background = hex;
    el.style.boxShadow = `0 0 8px ${hex}aa`;
  });
}

/* ---------------- AI 누끼 (MediaPipe) ---------------- */
const VISION_BASE = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/1/selfie_segmenter.tflite';
const ai = { state: 'idle', seg: null, invert: false, calibrated: false, lastTs: 0, frame: 0 };

async function ensureAI() {
  if (ai.state === 'ready') return true;
  if (ai.state === 'loading') return false;
  ai.state = 'loading';
  setNote('AI 모델을 내려받는 중…');
  try {
    const vision = await import(/* @vite-ignore */ `${VISION_BASE}/vision_bundle.mjs`);
    const fileset = await vision.FilesetResolver.forVisionTasks(`${VISION_BASE}/wasm`);
    let seg;
    try {
      seg = await vision.ImageSegmenter.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODEL_URL, delegate: 'GPU' },
        runningMode: 'VIDEO', outputCategoryMask: false, outputConfidenceMasks: true,
      });
    } catch (e) {
      seg = await vision.ImageSegmenter.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODEL_URL, delegate: 'CPU' },
        runningMode: 'VIDEO', outputCategoryMask: false, outputConfidenceMasks: true,
      });
    }
    ai.seg = seg;
    ai.state = 'ready';
    setNote('AI 누끼 준비 완료 — 초록 커튼 없이 사람만 남깁니다');
    return true;
  } catch (e) {
    console.warn('AI 로드 실패', e);
    ai.state = 'failed';
    setNote('AI 모델을 불러오지 못했습니다. 초록 크로마키를 써 주세요.');
    toast('AI 누끼는 인터넷 연결이 필요합니다. 크로마키로 전환합니다.');
    setMode('chroma');
    return false;
  }
}

function runAI(src, ts) {
  if (!ai.seg) return;
  let res;
  try {
    res = ai.seg.segmentForVideo(src, ts);
  } catch (e) {
    return;
  }
  const masks = res.confidenceMasks;
  if (!masks || !masks.length) { if (res.close) res.close(); return; }
  const m = masks.length > 1 ? masks[1] : masks[0];
  const data = m.getAsFloat32Array();
  const w = m.width, h = m.height;
  if (!ai.calibrated && w > 8) {
    // 사람 확률은 보통 아래·가운데가 높다. 반대로 나오면 뒤집는다.
    const at = (x, y) => data[Math.min(h - 1, Math.round(y * h)) * w + Math.min(w - 1, Math.round(x * w))];
    const center = at(0.5, 0.82), corner = (at(0.06, 0.06) + at(0.94, 0.06)) / 2;
    ai.invert = center < corner;
    ai.calibrated = true;
  }
  if (ai.invert) {
    for (let i = 0; i < data.length; i++) data[i] = 1 - data[i];
  }
  keyer.setMask(data, w, h);
  masks.forEach((x) => { if (x.close) x.close(); });
  if (res.close) res.close();
}

/* ---------------- 렌더 루프 ---------------- */
let editVideo = null;
let editImage = null;
let lastFpsT = performance.now(), frames = 0, fps = 0, lowFps = 0, fpsHinted = false;

function activeSource() {
  if (S.tab === 'live') return camVideo && camVideo.readyState >= 2 ? camVideo : null;
  if (editVideo && editVideo.readyState >= 2) return editVideo;
  if (editImage && editImage.complete) return editImage;
  return null;
}

function loop(now) {
  requestAnimationFrame(loop);
  const src = activeSource();
  if (keyer && src) {
    try {
      keyer.setSource(src);

      // 배경 업로드 (정지 배경은 한 번만)
      if (S.bg.kind === 'video' && bgVideoEl && bgVideoEl.readyState >= 2) {
        keyer.setBackground(bgVideoEl);
      } else if (bgNeedsUpload) {
        applyBg();
        bgNeedsUpload = false;
      }

      // AI 마스크 (2프레임에 1번)
      const useAI = S.mode === 'ai' && ai.state === 'ready';
      if (useAI) {
        ai.frame++;
        if (ai.frame % 2 === 0) {
          const ts = Math.max(ai.lastTs + 1, now);
          ai.lastTs = ts;
          runAI(src, ts);
        }
      }
      keyer._mirrorPick = S.tab === 'live' && S.mirror;

      const raw = rec.active && S.saveRaw;
      keyer.draw({
        key: S.key,
        ...S.params,
        ...(raw ? { sens: -1, despill: 0, choke: 0, feather: 0, luma: 0, contrast: 0, sat: 0, wrap: 0, useMask: false } : {}),
        mirror: S.tab === 'live' ? S.mirror : false,
        useMask: !raw && useAI,
        bgBlur: raw ? 0 : S.params.bgBlur,
      });
    } catch (e) {
      console.error(e);
    }
  }

  frames++;
  if (now - lastFpsT > 700) {
    fps = Math.round((frames * 1000) / (now - lastFpsT));
    frames = 0; lastFpsT = now;
    const chip = $('#fpsChip');
    if (chip) chip.textContent = (src ? fps : 0) + ' fps';
    if (src && fps > 0 && fps < 18 && S.res === 1080 && !fpsHinted) {
      lowFps = lowFps + 1;
      if (lowFps >= 3) { fpsHinted = true; toast('기기가 버거우면 [녹화 설정]에서 720p로 낮춰 보세요.'); }
    } else if (fps >= 22) lowFps = 0;
  }
}

/* ---------------- 녹화 ---------------- */
const rec = new StudioRecorder();
let recTimer = null;
let recStart = 0;
let lastResult = null;

function updateRecUI(on) {
  $('#btnRec').classList.toggle('on', on);
  $('#recChip').classList.toggle('on', on);
  $('#led').classList.toggle('rec', on);
  $('#led').classList.toggle('on', !on && !!camStream);
  $('#btnRec').setAttribute('aria-label', on ? '녹화 정지' : '녹화 시작');
}

async function toggleRec() {
  if (rec.active) {
    clearInterval(recTimer);
    updateRecUI(false);
    const r = await rec.stop();
    if (r) showResult(r, S.saveRaw ? '초록 원본' : '완성본');
    else toast('녹화를 마무리하지 못했습니다.');
    return;
  }
  if (!camVideo) {
    const ok = await startCamera();
    if (!ok) return;
  }
  try {
    const m = rec.start(canvas, camStream, { bitrate: S.bitrate, preferMp4: S.preferMp4, fps: 30 });
    updateRecUI(true);
    recStart = performance.now();
    $('#recTime').textContent = '00:00';
    recTimer = setInterval(() => {
      $('#recTime').textContent = fmtTime((performance.now() - recStart) / 1000);
    }, 250);
    if (!m) toast('이 브라우저는 WebM으로 저장됩니다.');
  } catch (e) {
    console.error(e);
    toast('녹화를 시작할 수 없습니다: ' + e.message);
  }
}

function showResult(r, title) {
  lastResult = { ...r, title };
  $('#resultVideo').src = r.url;
  $('#resultVideo').play().catch(() => {});
  const stamp = new Date();
  const name = `크로마_${title}_${stamp.getFullYear()}${String(stamp.getMonth() + 1).padStart(2, '0')}${String(stamp.getDate()).padStart(2, '0')}_${String(stamp.getHours()).padStart(2, '0')}${String(stamp.getMinutes()).padStart(2, '0')}.${r.ext}`;
  const a = $('#resultSave');
  a.href = r.url;
  a.download = name;
  $('#resultName').textContent = title;
  $('#resultInfo').textContent = `${fmtTime(r.duration)} · ${fmtBytes(r.size)} · ${r.ext.toUpperCase()}`;
  $('#resultCard').hidden = false;
}

/* ---------------- 배경 교체 탭 ---------------- */
function loadSourceFile(file) {
  if (!file) return;
  const isVideo = file.type.startsWith('video');
  const url = URL.createObjectURL(file);
  if (isVideo) {
    editImage = null;
    if (editVideo) { editVideo.pause(); }
    editVideo = makeVideo(url);
    editVideo.playsInline = true;
    editVideo.loop = false;
    editVideo.muted = false;
    editVideo.addEventListener('loadedmetadata', () => {
      $('#srcBar').hidden = false;
      $('#srcTime').textContent = '00:00.0';
      $('#srcMeta').textContent = `${editVideo.videoWidth}×${editVideo.videoHeight}`;
      $('#btnExport').disabled = false;
      hideMsg();
      toast('불러왔습니다 · 배경을 고르고 [영상 저장]');
    });
    editVideo.addEventListener('timeupdate', () => {
      const d = editVideo.duration || 1;
      $('#scrub').value = String(Math.round((editVideo.currentTime / d) * 1000));
      $('#srcTime').textContent = fmtTime(editVideo.currentTime) + '.' + Math.floor((editVideo.currentTime % 1) * 10);
    });
    editVideo.addEventListener('play', () => { $('#btnPlay').textContent = '❚❚'; });
    editVideo.addEventListener('pause', () => { $('#btnPlay').textContent = '▶'; });
    editVideo.addEventListener('ended', () => { $('#btnPlay').textContent = '▶'; });
    editVideo.load();
    // 첫 프레임 잡기
    editVideo.currentTime = 0.01;
  } else {
    if (editVideo) { editVideo.pause(); editVideo = null; }
    const img = new Image();
    img.onload = () => {
      editImage = img;
      $('#srcBar').hidden = true;
      $('#srcMeta').textContent = `${img.naturalWidth}×${img.naturalHeight}`;
      $('#btnExport').disabled = true;
      hideMsg();
      toast('사진을 불러왔습니다 · [현재 장면 PNG]로 저장하세요');
    };
    img.src = url;
  }
  $('#fileDrop').classList.add('on');
}

/* 자동재생 정책 때문에 이름만 다른 생성 헬퍼 */
function makeVideo(src) {
  const v = document.createElement('video');
  v.src = src;
  v.setAttribute('playsinline', '');
  return v;
}

async function exportEditVideo() {
  if (!editVideo) return;
  if (rec.active) { toast('이미 저장 중입니다.'); return; }
  const v = editVideo;
  try {
    v.currentTime = 0;
    const audio = await audioStreamFromVideo(v);
    const m = rec.start(canvas, audio, { bitrate: S.bitrate, preferMp4: S.preferMp4, fps: 30 });
    $('#btnExport').disabled = true;
    $('#btnExport').classList.add('on');
    updateRecUI(true);
    recStart = performance.now();
    $('#recChip').classList.add('on');
    recTimer = setInterval(() => {
      $('#recTime').textContent = fmtTime((performance.now() - recStart) / 1000);
    }, 250);
    await v.play();
    const onEnd = async () => {
      v.removeEventListener('ended', onEnd);
      clearInterval(recTimer);
      updateRecUI(false);
      $('#btnExport').classList.remove('on');
      $('#btnExport').disabled = false;
      const r = await rec.stop();
      if (r) showResult(r, '배경교체');
      if (!m) toast('WebM으로 저장됩니다.');
    };
    v.addEventListener('ended', onEnd);
    v.addEventListener('error', onEnd, { once: true });
  } catch (e) {
    console.error(e);
    toast('저장할 수 없습니다: ' + e.message);
    updateRecUI(false);
  }
}

let audioCtx = null;
async function audioStreamFromVideo(v) {
  if (v.__audioStream) return v.__audioStream;
  try {
    if (v.captureStream) {
      const s = v.captureStream();
      if (s.getAudioTracks().length) { v.__audioStream = s; return s; }
    }
  } catch (e) { /* ignore */ }
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!audioCtx) audioCtx = new AC();
    if (audioCtx.state === 'suspended') await audioCtx.resume();
    const srcNode = audioCtx.createMediaElementSource(v);
    const dest = audioCtx.createMediaStreamDestination();
    srcNode.connect(dest);
    srcNode.connect(audioCtx.destination);
    v.__audioStream = dest.stream;
    return dest.stream;
  } catch (e) {
    console.warn('오디오 캡처 실패', e);
    return null;
  }
}

function saveStill() {
  canvas.toBlob((blob) => {
    if (!blob) { toast('이미지를 만들지 못했습니다.'); return; }
    const stamp = new Date();
    downloadBlob(blob, `크로마_장면_${stamp.getFullYear()}${String(stamp.getMonth() + 1).padStart(2, '0')}${String(stamp.getDate()).padStart(2, '0')}_${String(stamp.getHours()).padStart(2, '0')}${String(stamp.getMinutes()).padStart(2, '0')}.png`);
    toast('PNG로 저장했습니다.');
  }, 'image/png');
}

/* ---------------- UI 배선 ---------------- */
function setMode(mode) {
  S.mode = mode;
  $$('#modeSeg .seg-btn').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
  const note = $('#modeNote');
  if (mode === 'chroma') {
    note.textContent = '초록 커튼으로 가장 깨끗한 경계 — 커튼이 없으면 AI 모드';
  } else {
    note.textContent = ai.state === 'ready' ? 'AI 누끼 준비 완료 — 초록 커튼 없이 사람만 남깁니다' : 'AI 모델을 내려받는 중… (인터넷 필요)';
    ensureAI().then((ok) => { if (ok && S.mode === 'ai') setNote('AI 누끼 준비 완료 — 초록 커튼 없이 사람만 남깁니다'); });
  }
  if (mode !== 'ai' && keyer) keyer.clearMask();
}
function setNote(t) { $('#modeNote').textContent = t; }

function switchTab(tab) {
  if (rec.active) { toast('녹화 중에는 탭을 바꿀 수 없습니다. 먼저 정지해 주세요.'); return; }
  S.tab = tab;  $$('.tab').forEach((b) => {
    const on = b.dataset.tab === tab;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  $$('.pane').forEach((p) => { p.hidden = p.dataset.pane !== tab; });
  $('#resultCard').hidden = true;
  if (tab === 'edit') {
    stopCamera();
    if (!editVideo && !editImage) {
      setMsg('⤒', '초록 배경 영상 불러오기', '찍어 둔 원본을 넣으면 배경을 몇 번이든 바꿀 수 있습니다.', '파일 선택', () => $('#srcFile').click());
    } else hideMsg();
  } else {
    if (camVideo) hideMsg();
    else if (camWasOn) startCamera();
    else setMsg('◉', '카메라를 켜 주세요', '초록 커튼 앞에서 버튼 한 번이면 누끼가 됩니다.', '카메라 켜기', () => startCamera());
  }
}

function setMsg(icon, title, body, btn, onClick) {
  const m = $('#stageMsg');
  $('#msgIcon').textContent = icon;
  $('#msgTitle').textContent = title;
  $('#msgBody').textContent = body;
  const b = $('#msgBtn');
  if (btn) { b.hidden = false; b.textContent = btn; b.onclick = onClick; } else b.hidden = true;
  m.hidden = false;
}
function hideMsg() { $('#stageMsg').hidden = true; }
function showFatal(msg) {
  setMsg('⚠', '이 브라우저에서는 열 수 없습니다', msg, null);
}

let toastT = null;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove('on'), 2600);
}

function wireUp() {
  // 탭
  $$('.tab').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));

  // 모드
  $$('#modeSeg .seg-btn').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));

  // 스포이드
  const armPick = (on) => {
    S.pickArmed = on;
    $('#pickerVeil').classList.toggle('on', on);
    $('#btnPick').classList.toggle('on', on);
    $('#btnPick2').classList.toggle('on', on);
  };
  $('#btnPick').addEventListener('click', () => armPick(!S.pickArmed));
  $('#btnPick2').addEventListener('click', () => armPick(!S.pickArmed));
  $('#pickerVeil').addEventListener('pointerdown', (ev) => {
    const r = canvas.getBoundingClientRect();
    // 캔버스 실제 영역만 (레터박스 제외)
    const x = (ev.clientX - r.left) / r.width;
    const y = (ev.clientY - r.top) / r.height;
    if (!keyer) return;
    keyer._mirrorPick = S.tab === 'live' && S.mirror;
    const c = keyer.pick(x, y);
    if (c) {
      S.key = c;
      paintSwatches();
      toast('키 색을 잡았습니다');
    } else toast('화면 안쪽을 눌러 주세요');
    armPick(false);
  });

  // 조정 시트
  const adj = () => $('#adjSheet');
  $('#btnAdj').addEventListener('click', () => {
    adj().hidden = !adj().hidden;
    $('#btnAdj').classList.toggle('on', !adj().hidden);
    $('#btnAdj2').classList.toggle('on', !adj().hidden);
  });
  $('#btnAdj2').addEventListener('click', () => {
    adj().hidden = !adj().hidden;
    $('#btnAdj').classList.toggle('on', !adj().hidden);
    $('#btnAdj2').classList.toggle('on', !adj().hidden);
  });
  $('#adjClose').addEventListener('click', () => {
    adj().hidden = true;
    $('#btnAdj').classList.remove('on');
    $('#btnAdj2').classList.remove('on');
  });
  $('#adjReset').addEventListener('click', () => {
    S.params = { ...DEFAULTS };
    syncSliders();
    toast('조정값을 기본으로 돌렸습니다');
  });

  // 거울
  $('#btnMirror').addEventListener('click', () => {
    S.mirror = !S.mirror;
    $('#btnMirror').classList.toggle('on', S.mirror);
    $('#mirrorVal').textContent = S.mirror ? 'ON' : 'OFF';
    $('#btnMirror').setAttribute('aria-pressed', S.mirror ? 'true' : 'false');
  });

  // 저장 방식
  $('#saveToggle').addEventListener('click', () => {
    S.saveRaw = !S.saveRaw;
    const t = $('#saveToggle');
    t.classList.toggle('raw', S.saveRaw);
    t.setAttribute('aria-pressed', S.saveRaw ? 'true' : 'false');
    $('#stIcon').textContent = S.saveRaw ? '▤' : '▣';
    $('#stTitle').textContent = S.saveRaw ? '초록 원본 저장' : '완성본 저장';
    $('#stSub').textContent = S.saveRaw ? '나중에 배경 무제한 교체' : '배경까지 합성';
    toast(S.saveRaw ? '초록 배경 그대로 저장합니다 — [배경 교체] 탭에서 다시 꾸밀 수 있어요' : '배경까지 합친 완성본을 저장합니다');
  });

  // 녹화
  $('#btnRec').addEventListener('click', toggleRec);

  // 최근 영상
  $('#btnGallery').addEventListener('click', () => {
    if (!lastResult) { toast('아직 녹화한 영상이 없습니다.'); return; }
    showResult(lastResult, lastResult.title);
  });
  $('#resultClose').addEventListener('click', () => { $('#resultCard').hidden = true; });
  $('#resultSave').addEventListener('click', () => toast('저장 폴더를 확인해 주세요'));

  // 배경 업로드
  const onBgImg = (input) => input.addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    const img = new Image();
    img.onload = () => {
      bgImageEl = img;
      S.bg = { kind: 'image', name: '내 사진' };
      applyBg();
      rebuildStrips();
      toast('배경 사진을 넣었습니다');
    };
    img.src = URL.createObjectURL(f);
  });
  onBgImg($('#bgImgInput'));
  onBgImg($('#bgImgInput2'));

  const onBgVid = (input) => input.addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    if (bgVideoURL) URL.revokeObjectURL(bgVideoURL);
    bgVideoURL = URL.createObjectURL(f);
    const v = document.createElement('video');
    v.src = bgVideoURL;
    v.loop = true; v.muted = true; v.playsInline = true;
    v.setAttribute('playsinline', '');
    v.addEventListener('loadeddata', () => {
      bgVideoEl = v;
      v.play().catch(() => {});
      S.bg = { kind: 'video', name: '내 영상' };
      rebuildStrips();
      toast('배경 영상을 넣었습니다 (반복 재생)');
    });
  });
  onBgVid($('#bgVidInput'));
  onBgVid($('#bgVidInput2'));

  // 배경 교체 탭
  $('#srcFile').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    loadSourceFile(f);
  });
  $('#btnPlay').addEventListener('click', () => {
    if (!editVideo) return;
    if (editVideo.paused) editVideo.play().catch(() => {}); else editVideo.pause();
  });
  $('#scrub').addEventListener('input', (e) => {
    if (!editVideo || !editVideo.duration) return;
    editVideo.currentTime = (parseInt(e.target.value, 10) / 1000) * editVideo.duration;
  });
  $('#btnReplay').addEventListener('click', () => {
    if (editVideo) { editVideo.currentTime = 0; editVideo.play().catch(() => {}); }
  });
  $('#btnExport').addEventListener('click', exportEditVideo);
  $('#stillBtn').addEventListener('click', saveStill);

  // 설정 시트
  const sheet = $('#sheet');
  $('#btnSettings').addEventListener('click', () => {
    sheet.hidden = false;
    const m = pickMime(S.preferMp4);
    const ext = m ? extFor(m).toUpperCase() : '';
    const withRo = (w) => (/[A-Za-z]$/.test(w) ? w + '으로' : w + '로');
    $('#sheetNote').textContent = m
      ? `이 기기에서는 ${withRo(ext)} 저장됩니다. 1080p·고화질은 1분에 약 70MB입니다.`
      : '이 브라우저는 녹화를 지원하지 않습니다. 크롬 최신 버전을 권합니다.';
  });
  $('#sheetClose').addEventListener('click', () => { sheet.hidden = true; });
  sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.hidden = true; });
  $('#camSeg').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-cam]');
    if (!b) return;
    const f = b.dataset.cam;
    if (f === S.facing) return;
    S.facing = f;
    $$('#camSeg button').forEach((x) => x.classList.toggle('on', x === b));
    // 후면 카메라는 거울 보기를 끈다
    S.mirror = (f === 'user');
    $('#btnMirror').classList.toggle('on', S.mirror);
    $('#mirrorVal').textContent = S.mirror ? 'ON' : 'OFF';
    if (camStream) {
      stopCamera();
      await startCamera();
    }
    toast(f === 'user' ? '전면 카메라 (거울 보기)' : '후면 카메라 — 강의 촬영에 더 선명합니다');
  });

  $('#resSeg').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-rescon]');
    if (!b) return;
    const r = parseInt(b.dataset.rescon, 10);
    S.res = r;
    $$('#resSeg button').forEach((x) => x.classList.toggle('on', x === b));
    $('#resVal').textContent = r + 'p';
    resizeCanvas();
    toast(r + 'p로 녹화합니다');
  });
  $('#brSeg').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-br]');
    if (!b) return;
    S.bitrate = parseInt(b.dataset.br, 10);
    $$('#brSeg button').forEach((x) => x.classList.toggle('on', x === b));
  });
  $('#fmtSeg').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-mp4]');
    if (!b) return;
    S.preferMp4 = b.dataset.mp4 === '1';
    $$('#fmtSeg button').forEach((x) => x.classList.toggle('on', x === b));
  });

  // 화면 아무 곳이나 눌러 첫 카메라 시작하지 않도록, 명시 버튼으로만
  $('#pickerVeil').addEventListener('pointerdown', () => {}, { capture: true });
}

function resizeCanvas() {
  if (!keyer) return;
  const w = S.res === 720 ? 720 : 1080;
  const h = Math.round(w * 16 / 9);
  keyer.resize(w, h);
  applyBg();
  rebuildStrips();
}

/* ---------------- 시작 ---------------- */
function boot() {
  buildSliders();
  paintSwatches();
  rebuildStrips();
  wireUp();
  resizeCanvas();
  requestAnimationFrame(loop);

  const isTouch = matchMedia('(pointer: coarse)').matches;
  setMsg('◉', '카메라를 켜 주세요', isTouch ? '초록 커튼 앞에서 버튼 한 번이면 누끼가 됩니다.' : '세로 화면(9:16)으로 촬영하고 배경을 합성합니다.', '카메라 켜기', () => startCamera());
  $('#btnMirror').classList.add('on');
}

boot();
