/* ==========================================================================
   크로마 스튜디오 — WebGL2 크로마키 코어
   YCbCr 크로마 거리 키잉 + 방향성 디스필 + 피부톤 보호 + 촉크/페더
   + 배경(사진/영상/프리셋) 커버 합성 + 저해상도 가우시안 배경 블러 + 라이트랩
   ========================================================================== */

const VS = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main(){ vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }`;

/* 배경을 캔버스에 꽉 차게(cover) 그리는 패스 */
const FS_BG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uTex;
uniform mat3 uUvMat;
uniform float uHasBg;
uniform float uChecker;
uniform float uFlip;   // 1: DOM 요소(위→아래 행) 텍스처, 0: FBO(GL 방향)
void main(){
  if (uHasBg < 0.5) {
    // 투명 배경: 스튜디오 체커보드
    vec2 g = floor(gl_FragCoord.xy / 24.0);
    float c = mod(g.x + g.y, 2.0);
    vec3 col = mix(vec3(0.13,0.145,0.155), vec3(0.18,0.20,0.21), c);
    outColor = vec4(col, 1.0);
    return;
  }
  vec2 base = vec2(vUv.x, uFlip > 0.5 ? 1.0 - vUv.y : vUv.y);
  vec2 uv = (uUvMat * vec3(base, 1.0)).xy;
  outColor = vec4(texture(uTex, uv).rgb, 1.0);
}`;

/* 분리형 가우시안 (저해상도에서) */
const FS_BLUR = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uTex;
uniform vec2 uDir;      // texel * 방향
uniform float uSigma;
void main(){
  float w0 = 0.2270270270, w1 = 0.3162162162, w2 = 0.0702702703;
  vec3 sum = texture(uTex, vUv).rgb * w0;
  sum += texture(uTex, vUv + uDir * 1.3846153846).rgb * w1;
  sum += texture(uTex, vUv - uDir * 1.3846153846).rgb * w1;
  sum += texture(uTex, vUv + uDir * 3.2307692308).rgb * w2;
  sum += texture(uTex, vUv - uDir * 3.2307692308).rgb * w2;
  outColor = vec4(sum, 1.0);
}`;

/* 메인 합성 */
const FS_MAIN = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;

uniform sampler2D uSrc;     // 카메라/영상 프레임
uniform sampler2D uBg;      // 배경(블러 처리된 것일 수 있음)
uniform sampler2D uMask;    // AI 인물 마스크 (R)
uniform vec2  uTexel;       // 1/해상도
uniform vec2  uSrcScale;    // 소스 cover 배율
uniform float uMirror;
uniform float uHasBg;
uniform float uUseMask;

// 키 파라미터
uniform vec3  uKey;
uniform float uSens;      // 감도: 클수록 초록을 더 많이 지움
uniform float uSoft;      // 경계 부드러움
uniform float uDespill;   // 초록 번짐 제거
uniform float uChoke;     // 경계 조이기
uniform float uFeather;   // 경계 페더 픽셀
uniform float uLuma;      // 인물 밝기
uniform float uContrast;  // 인물 대비
uniform float uSat;       // 인물 채도
uniform float uWrap;      // 라이트랩(배경빛 번짐)
uniform float uMaskSoft;  // AI 마스크 경계 부드러움
uniform float uKeyAlpha;  // 키잉 전체 강도(모드 전환용)

float luma(vec3 c){ return dot(c, vec3(0.299, 0.587, 0.114)); }
vec2 chroma(vec3 c){
  return vec2(
    -0.168736 * c.r - 0.331264 * c.g + 0.500000 * c.b,
     0.500000 * c.r - 0.418688 * c.g - 0.081312 * c.b
  );
}
vec3 fromYcc(float y, vec2 ch){
  return vec3(
    y + 1.402 * ch.y,
    y - 0.344136 * ch.x - 0.714136 * ch.y,
    y + 1.772 * ch.x
  );
}

// 피부톤 가능성 (YCbCr 타원 근사)
float skinAt(vec3 c){
  float y = luma(c);
  vec2 ch = chroma(c);
  float cr = ch.y, cb = ch.x;
  float m = smoothstep(0.025, 0.055, cr) * (1.0 - smoothstep(0.130, 0.180, cr));
  m *= smoothstep(-0.165, -0.100, cb) * (1.0 - smoothstep(-0.020, 0.020, cb));
  m *= smoothstep(0.12, 0.22, y) * (1.0 - smoothstep(0.88, 0.96, y));
  return m;
}

vec3 sampleSrc(vec2 uv){ return texture(uSrc, uv).rgb; }

// 한 지점의 알파(인물=1). 디스필까지 반영한 색과 오염도를 함께 돌려준다.
void subjectAt(vec2 uv, out vec3 col, out float a, out float contam){
  vec3 c = sampleSrc(uv);
  vec2 ch = chroma(c);
  vec2 kc = chroma(uKey);
  float klen = max(length(kc), 1e-4);
  vec2 kdir = kc / klen;
  float proj = dot(ch, kdir);          // 키 색 방향으로 얼마나 오염됐나
  contam = clamp(proj / klen, 0.0, 1.0);

  float t = mix(0.040, 0.300, uSens);
  float s = mix(0.004, 0.110, uSoft);
  float d = length(ch - kc);
  float a1 = smoothstep(t, t + s, d);

  // 오염된 경계 픽셀은 반투명으로 남기지 않고 덜어낸다 (초록 테두리·후광 방지)
  a1 *= 1.0 - uDespill * 0.95 * smoothstep(0.08, 0.55, contam);

  // 피부톤 보호: 초록 조명을 뒤집어쓴 얼굴이 뚫리지 않게
  float skin = skinAt(c);
  a1 = max(a1, skin * 0.92);

  // 디스필: 키 방향 크로마 성분만 걷어낸다 (초록/파랑 키 모두)
  if (proj > 0.0) {
    // 경계 근처에서는 더 강하게 — 초록 테두리(림) 제거
    float edgeZone = max(1.0 - smoothstep(0.30, 0.92, a1), smoothstep(0.06, 0.40, contam));
    float take = proj * clamp(uDespill * (0.72 + 0.28 * (1.0 - a1)) * (1.0 + 1.1 * edgeZone), 0.0, 1.3);
    ch -= kdir * min(take, proj);
    // 피부는 색이 죽지 않도록 덜 걷어낸다
    ch = mix(ch, mix(chroma(c), ch, 0.35), skin * 0.8);
    c = clamp(fromYcc(luma(c), ch), 0.0, 1.0);
  }
  col = c;
  a = clamp(a1, 0.0, 1.0);
}

void main(){
  // DOM 요소 텍스처는 첫 행이 위쪽 → 화면 좌표(vUv는 아래가 0)와 y를 뒤집는다
  vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
  if (uMirror > 0.5) uv.x = 1.0 - uv.x;
  vec2 suv = (uv - 0.5) * uSrcScale + 0.5;

  vec3 col; float a; float contam;
  subjectAt(suv, col, a, contam);

  // 페더: 경계 알파를 몇 점 평균해 계단을 없앤다
  if (uFeather > 0.0) {
    vec2 o = uFeather * uTexel * 1.35;
    vec3 tmp; float b; float ct;
    float acc = a * 2.0; float wsum = 2.0;
    subjectAt(suv + vec2( o.x,  o.y * 0.5), tmp, b, ct); acc += b; wsum += 1.0;
    subjectAt(suv + vec2(-o.x,  o.y * 0.5), tmp, b, ct); acc += b; wsum += 1.0;
    subjectAt(suv + vec2( o.x * 0.4,  o.y), tmp, b, ct); acc += b; wsum += 1.0;
    subjectAt(suv + vec2(-o.x * 0.4, -o.y), tmp, b, ct); acc += b; wsum += 1.0;
    a = acc / wsum;
  }

  // 촉크: 경계를 안쪽으로 조여 초록 테두리 제거
  a = clamp((a - uChoke) / max(0.001, 1.0 - uChoke), 0.0, 1.0);
  a *= uKeyAlpha;

  // AI 마스크 모드 (초록이 섞인 경계는 마스크가 남겨도 덜어낸다)
  if (uUseMask > 0.5) {
    float m = texture(uMask, suv).r;
    float lo = 0.5 - uMaskSoft * 0.62, hi = 0.5 + uMaskSoft * 0.62;
    m = smoothstep(lo, hi, m);
    float clean = 1.0 - uDespill * 0.9 * smoothstep(0.08, 0.55, contam);
    a = mix(a, m * uKeyAlpha * clean, 1.0);
  }

  // 인물 그레이딩
  vec3 sub = col;
  sub = (sub - 0.5) * (1.0 + uContrast * 1.2) + 0.5;
  sub = sub * (1.0 + uLuma * 0.9);
  float l = luma(sub);
  sub = mix(vec3(l), sub, 1.0 + uSat);
  sub = clamp(sub, 0.0, 1.0);

  vec3 bg;
  if (uHasBg < 0.5) {
    vec2 g = floor(gl_FragCoord.xy / 22.0);
    float c2 = mod(g.x + g.y, 2.0);
    bg = mix(vec3(0.13,0.145,0.155), vec3(0.19,0.21,0.22), c2);
  } else {
    bg = texture(uBg, vUv).rgb;
  }

  // 라이트랩: 경계에 배경빛을 살짝 섞어 붙여준 느낌
  float edge = clamp(a * (1.0 - a) * 4.0, 0.0, 1.0);
  vec3 sub2 = mix(sub, mix(bg, sub, 0.62), edge * uWrap);

  vec3 outc = mix(bg, sub2, a);
  outColor = vec4(outc, 1.0);
}`;

export class Keyer {
  constructor(canvas) {
    this.canvas = canvas;
    const opts = {
      alpha: false, antialias: false, depth: false, stencil: false,
      premultipliedAlpha: false, preserveDrawingBuffer: true, powerPreference: 'high-performance'
    };
    const gl = canvas.getContext('webgl2', opts);
    if (!gl) throw new Error('이 브라우저는 WebGL2를 지원하지 않습니다. 크롬/사파리 최신 버전에서 열어 주세요.');
    this.gl = gl;
    this.fbos = {};
    this.srcTex = null;
    this.bgTex = null;
    this.maskTex = null;
    this.srcSize = [0, 0];
    this.bgSize = [0, 0];
    this.maskSize = [0, 0];
    this.hasBgTex = false;
    this.hasMask = false;

    this.progBG = this._program(VS, FS_BG);
    this.progBlur = this._program(VS, FS_BLUR);
    this.progMain = this._program(VS, FS_MAIN);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    this.quadBuf = buf;
    this.vao = gl.createVertexArray();

    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    this._allocFbos();
  }

  _shader(type, src) {
    const gl = this.gl;
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      throw new Error('셰이더 오류: ' + gl.getShaderInfoLog(sh));
    }
    return sh;
  }

  _program(vs, fs) {
    const gl = this.gl;
    const p = gl.createProgram();
    gl.attachShader(p, this._shader(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, this._shader(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, 'aPos');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      throw new Error('프로그램 링크 오류: ' + gl.getProgramInfoLog(p));
    }
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(p, i);
      u[info.name] = gl.getUniformLocation(p, info.name);
    }
    return { p, u };
  }

  _tex(w, h, data = null) {
    const gl = this.gl;
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    return t;
  }

  _allocFbos() {
    const gl = this.gl;
    const w = this.canvas.width, h = this.canvas.height;
    Object.values(this.fbos).forEach((f) => { gl.deleteFramebuffer(f.fb); gl.deleteTexture(f.tex); });
    this.fbos = {};
    const mk = (name, tw, th) => {
      const tex = this._tex(tw, th);
      const fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.fbos[name] = { fb, tex, w: tw, h: th };
    };
    mk('bg', w, h);
    const q = 4;
    mk('small', Math.max(32, Math.round(w / q)), Math.max(32, Math.round(h / q)));
    mk('blurA', Math.max(32, Math.round(w / q)), Math.max(32, Math.round(h / q)));
    mk('blurB', Math.max(32, Math.round(w / q)), Math.max(32, Math.round(h / q)));
  }

  resize(w, h) {
    if (this.canvas.width === w && this.canvas.height === h) return;
    this.canvas.width = w;
    this.canvas.height = h;
    this._allocFbos();
  }

  /* 소스: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement */
  setSource(src) {
    const gl = this.gl;
    const w = src.videoWidth || src.naturalWidth || src.width;
    const h = src.videoHeight || src.naturalHeight || src.height;
    if (!w || !h) return;
    if (!this.srcTex || this.srcSize[0] !== w || this.srcSize[1] !== h) {
      if (this.srcTex) gl.deleteTexture(this.srcTex);
      this.srcTex = this._tex(w, h);
      this.srcSize = [w, h];
    }
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, src);
    this.srcAspect = w / h;
  }

  setBackground(src) {
    const gl = this.gl;
    const w = src.videoWidth || src.naturalWidth || src.width;
    const h = src.videoHeight || src.naturalHeight || src.height;
    if (!w || !h) return;
    if (!this.bgTex || this.bgSize[0] !== w || this.bgSize[1] !== h) {
      if (this.bgTex) gl.deleteTexture(this.bgTex);
      this.bgTex = this._tex(w, h);
      this.bgSize = [w, h];
    }
    gl.bindTexture(gl.TEXTURE_2D, this.bgTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, src);
    this.bgAspect = w / h;
    this.hasBgTex = true;
  }

  clearBackground() { this.hasBgTex = false; }

  setMask(mask, w, h) {
    // mask: Float32Array | Uint8Array (person 확률)
    const gl = this.gl;
    if (!this.maskTex || this.maskSize[0] !== w || this.maskSize[1] !== h) {
      if (this.maskTex) gl.deleteTexture(this.maskTex);
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, null);
      this.maskTex = t;
      this.maskSize = [w, h];
    }
    const bytes = (mask instanceof Uint8Array) ? mask : this._f32ToU8(mask);
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RED, gl.UNSIGNED_BYTE, bytes);
    this.hasMask = true;
  }

  _f32ToU8(f32) {
    if (!this._u8 || this._u8.length !== f32.length) this._u8 = new Uint8Array(f32.length);
    const o = this._u8;
    for (let i = 0; i < f32.length; i++) o[i] = Math.max(0, Math.min(255, f32[i] * 255));
    return o;
  }

  clearMask() { this.hasMask = false; }

  _fit(aspect, cover = true) {
    // 반환: mat3 (uv affine), 이미 y축 반전 없음
    const outA = this.canvas.width / this.canvas.height;
    const a = aspect || outA;
    let sx = 1, sy = 1;
    if (a > outA) { sx = outA / a; } else { sy = a / outA; }
    // (vUv - 0.5) * s + 0.5
    return new Float32Array([sx, 0, 0, 0, sy, 0, 0.5 - 0.5 * sx, 0.5 - 0.5 * sy, 1]);
  }

  draw(st) {
    const gl = this.gl;
    const w = this.canvas.width, h = this.canvas.height;
    if (!this.srcTex) return;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    // 1) 배경 패스
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos.bg.fb);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.BLEND);
    gl.useProgram(this.progBG.p);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.bgTex || this.srcTex);
    gl.uniform1i(this.progBG.u.uTex, 0);
    gl.uniform1f(this.progBG.u.uHasBg, this.hasBgTex ? 1 : 0);
    gl.uniform1f(this.progBG.u.uChecker, st.checker || 0);
    gl.uniform1f(this.progBG.u.uFlip, 1);
    const bgMat = this._fit(this.hasBgTex ? this.bgAspect : 1);
    // 배경 줌(블러 시 가장자리 여유)
    const zoom = 1.0 + 0.07 * Math.min(1, (st.bgBlur || 0) / 26);
    bgMat[0] /= zoom; bgMat[4] /= zoom;
    bgMat[6] = 0.5 - 0.5 * bgMat[0];
    bgMat[7] = 0.5 - 0.5 * bgMat[4];
    gl.uniformMatrix3fv(this.progBG.u.uUvMat, false, bgMat);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // 2) 배경 블러 (저해상도 2패스)
    let bgTexToUse = this.fbos.bg.tex;
    const blurPx = st.bgBlur || 0;
    if (blurPx > 0.05 && this.hasBgTex) {
      // 다운샘플
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos.small.fb);
      gl.viewport(0, 0, this.fbos.small.w, this.fbos.small.h);
      gl.useProgram(this.progBG.p);
      gl.bindTexture(gl.TEXTURE_2D, this.fbos.bg.tex);
      const idMat = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
      gl.uniformMatrix3fv(this.progBG.u.uUvMat, false, idMat);
      gl.uniform1f(this.progBG.u.uHasBg, 1);
      gl.uniform1f(this.progBG.u.uFlip, 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      const sig = Math.min(1.0, blurPx / 26) * 3.0 + 0.6;
      gl.useProgram(this.progBlur.p);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos.blurA.fb);
      gl.viewport(0, 0, this.fbos.blurA.w, this.fbos.blurA.h);
      gl.bindTexture(gl.TEXTURE_2D, this.fbos.small.tex);
      gl.uniform2f(this.progBlur.u.uDir, sig / this.fbos.small.w, 0);
      gl.uniform1f(this.progBlur.u.uSigma, sig);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos.blurB.fb);
      gl.bindTexture(gl.TEXTURE_2D, this.fbos.blurA.tex);
      gl.uniform2f(this.progBlur.u.uDir, 0, sig / this.fbos.small.h);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      bgTexToUse = this.fbos.blurB.tex;
    }

    // 3) 메인 합성
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    const P = this.progMain;
    gl.useProgram(P.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.uniform1i(P.u.uSrc, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, bgTexToUse);
    gl.uniform1i(P.u.uBg, 1);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.maskTex || this.srcTex);
    gl.uniform1i(P.u.uMask, 2);

    const srcAspect = st.srcAspect || this.srcAspect || (w / h);
    const outA = w / h;
    let ss = [1, 1];
    if (srcAspect > outA) ss = [outA / srcAspect, 1]; else ss = [1, srcAspect / outA];
    gl.uniform2f(P.u.uTexel, 1 / w, 1 / h);
    gl.uniform2f(P.u.uSrcScale, ss[0], ss[1]);
    gl.uniform1f(P.u.uMirror, st.mirror ? 1 : 0);
    gl.uniform1f(P.u.uHasBg, this.hasBgTex ? 1 : 0);
    gl.uniform1f(P.u.uUseMask, st.useMask && this.hasMask ? 1 : 0);
    gl.uniform3fv(P.u.uKey, st.key || [0.09, 0.72, 0.29]);
    gl.uniform1f(P.u.uSens, st.sens != null ? st.sens : 0.55);
    gl.uniform1f(P.u.uSoft, st.soft != null ? st.soft : 0.35);
    gl.uniform1f(P.u.uDespill, st.despill != null ? st.despill : 0.85);
    gl.uniform1f(P.u.uChoke, st.choke != null ? st.choke : 0.12);
    gl.uniform1f(P.u.uFeather, st.feather != null ? st.feather : 1.6);
    gl.uniform1f(P.u.uLuma, st.luma || 0);
    gl.uniform1f(P.u.uContrast, st.contrast || 0);
    gl.uniform1f(P.u.uSat, st.sat || 0);
    gl.uniform1f(P.u.uWrap, st.wrap != null ? st.wrap : 0.35);
    gl.uniform1f(P.u.uMaskSoft, st.maskSoft != null ? st.maskSoft : 0.35);
    gl.uniform1f(P.u.uKeyAlpha, st.useMask ? 1.0 : 1.0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /* 스포이드: 캔버스에 보이는 좌표(0..1, 좌상단 기준)의 '원본 카메라' 색을 읽는다 */
  pick(x01, y01) {
    const gl = this.gl;
    if (!this.srcTex) return null;
    const w = this.canvas.width, h = this.canvas.height;
    let uvx = x01, uvy = y01;
    if (this._mirrorPick) uvx = 1 - uvx;
    const outA = w / h;
    const a = this.srcAspect || outA;
    let sx = 1, sy = 1;
    if (a > outA) sx = outA / a; else sy = a / outA;
    const suvx = (uvx - 0.5) * sx + 0.5;
    const suvy = (uvy - 0.5) * sy + 0.5;
    if (suvx < 0 || suvx > 1 || suvy < 0 || suvy > 1) return null;

    if (!this.pickFbo) {
      this.pickTex = this._tex(1, 1);
      this.pickFbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.pickFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.pickTex, 0);
    }
    gl.bindVertexArray(this.vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.pickFbo);
    gl.viewport(0, 0, 1, 1);
    gl.useProgram(this.progBG.p);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.uniform1i(this.progBG.u.uTex, 0);
    gl.uniform1f(this.progBG.u.uHasBg, 1);
    gl.uniform1f(this.progBG.u.uFlip, 0);
    // 상수 uv 를 만드는 affine: vUv * 0 + (suvx, suvy)
    gl.uniformMatrix3fv(this.progBG.u.uUvMat, false, new Float32Array([0, 0, 0, 0, 0, 0, suvx, suvy, 1]));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    const buf = new Uint8Array(4);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    return [buf[0] / 255, buf[1] / 255, buf[2] / 255];
  }
}
