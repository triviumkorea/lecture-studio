/* ==========================================================================
   녹화 — MediaRecorder (MP4 우선 → WebM 폴백) + 마이크 오디오
   ========================================================================== */

const MP4_TYPES = [
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4;codecs=avc1.640028,mp4a.40.2',
  'video/mp4;codecs=h264,aac',
  'video/mp4',
];
const WEBM_TYPES = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm;codecs=vp9',
  'video/webm',
];

export function pickMime(preferMp4 = true) {
  if (typeof MediaRecorder === 'undefined') return null;
  const ok = (t) => { try { return MediaRecorder.isTypeSupported(t); } catch (e) { return false; } };
  const explicitMp4 = MP4_TYPES.slice(0, 3).find(ok);
  const safari = /^((?!chrome|android|crios).)*safari/i.test(navigator.userAgent);
  if (preferMp4) {
    // H.264+AAC 를 명시적으로 지원할 때만 MP4 (아이폰·사진첩 호환)
    if (explicitMp4) return explicitMp4;
    // 사파리는 MP4 하나뿐이고 그게 H.264 다
    if (safari && ok('video/mp4')) return 'video/mp4';
  }
  for (const t of WEBM_TYPES) if (ok(t)) return t;
  if (ok('video/mp4')) return 'video/mp4';
  return '';
}

export function extFor(mime) {
  if (!mime) return 'webm';
  if (mime.includes('mp4')) return 'mp4';
  return 'webm';
}

export class StudioRecorder {
  constructor() {
    this.rec = null;
    this.chunks = [];
    this.stream = null;
    this.mime = null;
    this.startedAt = 0;
  }

  get active() { return !!this.rec && this.rec.state === 'recording'; }

  start(canvas, audioStream, opts = {}) {
    if (typeof MediaRecorder === 'undefined') throw new Error('이 브라우저는 녹화(MediaRecorder)를 지원하지 않습니다.');
    const fps = opts.fps || 30;
    const videoStream = canvas.captureStream(fps);
    let stream = videoStream;
    if (audioStream && audioStream.getAudioTracks().length) {
      // 빌려온 오디오 트랙은 녹화가 끝나도 끄지 않는다 (마이크·원본 소리 유지)
      const at = audioStream.getAudioTracks();
      at.forEach((t) => { t.__keep = true; });
      stream = new MediaStream([...videoStream.getVideoTracks(), ...at]);
    }
    this.mime = pickMime(opts.preferMp4 !== false);
    const cfg = { videoBitsPerSecond: opts.bitrate || 9000000, audioBitsPerSecond: 128000 };
    if (this.mime) cfg.mimeType = this.mime;
    this.chunks = [];
    this.rec = new MediaRecorder(stream, cfg);
    this.rec.ondataavailable = (e) => { if (e.data && e.data.size) this.chunks.push(e.data); };
    this.stream = stream;
    this.startedAt = performance.now();
    this.rec.start(250);
    return this.mime;
  }

  stop() {
    return new Promise((resolve) => {
      if (!this.rec || this.rec.state === 'inactive') { resolve(null); return; }
      const rec = this.rec;
      rec.onstop = () => {
        const type = (this.mime || 'video/webm').split(';')[0];
        const blob = new Blob(this.chunks, { type });
        const url = URL.createObjectURL(blob);
        const dur = (performance.now() - this.startedAt) / 1000;
        this._cleanup();
        resolve({ blob, url, mime: type, ext: extFor(type), duration: dur, size: blob.size });
      };
      try { rec.stop(); } catch (e) { this._cleanup(); resolve(null); }
    });
  }

  _cleanup() {
    try { this.stream && this.stream.getTracks().forEach((t) => { if (!t.__keep) t.stop(); }); } catch (e) { /* ignore */ }
    this.rec = null;
    this.stream = null;
  }
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 4000);
  return url;
}

export function fmtTime(sec) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export function fmtBytes(n) {
  if (n > 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + 'MB';
  if (n > 1024) return (n / 1024).toFixed(0) + 'KB';
  return n + 'B';
}
