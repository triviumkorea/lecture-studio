#!/usr/bin/env python3
"""크로마 스튜디오 로컬 검증 — Playwright(chromium headless)
   - 콘솔 에러 0 / 390px 가로 넘침 0 / 크로마키·디스필·배경 합성 픽셀 검증
   - 실제 녹화 → 파일 다운로드 / 촬영 후 배경 교체 → 새 영상 저장
"""
import asyncio, http.server, socketserver, threading, os, sys, json, functools

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHOTS = os.path.join(ROOT, "test", "shots")
os.makedirs(SHOTS, exist_ok=True)
PORT = 8781

FAKE_CAM = r"""
(() => {
  const W = 720, H = 1280;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d');
  let t0 = performance.now();
  function draw(){
    const t = (performance.now() - t0) / 1000;
    x.fillStyle = '#00b140'; x.fillRect(0, 0, W, H);       // 초록 커튼
    const cx = W/2 + Math.sin(t*1.2)*18, cy = H*0.42;
    x.fillStyle = '#26304e'; x.beginPath(); x.ellipse(cx, cy+420, 250, 300, 0, 0, 7); x.fill();   // 셔츠
    x.fillStyle = '#c4987a'; x.fillRect(cx-42, cy+100, 84, 110);                                   // 목
    x.fillStyle = '#e0b292'; x.beginPath(); x.ellipse(cx, cy-10, 105, 140, 0, 0, 7); x.fill();     // 얼굴
    x.fillStyle = '#2e221e'; x.beginPath(); x.ellipse(cx, cy-95, 118, 78, 0, 0, 7); x.fill();      // 머리
    x.fillStyle = '#28201c';
    x.beginPath(); x.ellipse(cx-37, cy-24, 15, 11, 0, 0, 7); x.fill();
    x.beginPath(); x.ellipse(cx+37, cy-24, 15, 11, 0, 0, 7); x.fill();
    requestAnimationFrame(draw);
  }
  draw();
  const vs = c.captureStream(30);
  let audioTrack = null;
  try {
    const ac = new (window.AudioContext || window.webkitAudioContext)();
    const o = ac.createOscillator(); o.frequency.value = 220;
    const g = ac.createGain(); g.gain.value = 0.02;
    const d = ac.createMediaStreamDestination();
    o.connect(g); g.connect(d); o.start();
    audioTrack = d.stream.getAudioTracks()[0];
  } catch (e) {}
  navigator.mediaDevices.getUserMedia = async () => {
    const s = new MediaStream(vs.getVideoTracks());
    if (audioTrack) s.addTrack(audioTrack);
    return s;
  };
})();
"""

PIX = r"""
() => {
  const cv = document.getElementById('canvas');
  const t = document.createElement('canvas'); t.width = cv.width; t.height = cv.height;
  const c2 = t.getContext('2d', { willReadFrequently: true });
  c2.drawImage(cv, 0, 0);
  const get = (fx, fy) => Array.from(c2.getImageData(Math.round(fx*(cv.width-1)), Math.round(fy*(cv.height-1)), 1, 1).data).slice(0,3);
  return {
    corner: get(0.06, 0.06), corner2: get(0.94, 0.06),
    face: get(0.5, 0.40), shirt: get(0.5, 0.80),
    neckEdge: get(0.5, 0.575), hairEdge: get(0.5, 0.245),
    w: cv.width, h: cv.height
  };
}
"""

OVERFLOW = r"""
() => {
  const vw = window.innerWidth;
  const bad = [];
  document.querySelectorAll('body *').forEach(el => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return;
    if (r.right > vw + 0.6 || r.left < -0.6) bad.push({t: el.tagName + '.' + (el.className||''), l: Math.round(r.left), r: Math.round(r.right)});
  });
  return {vw, scrollW: document.documentElement.scrollWidth, bodyScrollW: document.body.scrollWidth, bad: bad.slice(0, 8)};
}
"""

def run():
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT)
    socketserver.TCPServer.allow_reuse_address = True
    httpd = socketserver.TCPServer(("127.0.0.1", PORT), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    try:
        asyncio.run(main())
    finally:
        httpd.shutdown()

async def main():
    from playwright.async_api import async_playwright
    report = {}
    errors = []
    async with async_playwright() as p:
        browser = await p.chromium.launch(args=[
            "--use-gl=swiftshader", "--enable-unsafe-swiftshader",
            "--autoplay-policy=no-user-gesture-required",
        ])
        ctx = await browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2,
                                        permissions=["camera", "microphone"],
                                        accept_downloads=True)
        await ctx.add_init_script(FAKE_CAM)
        page = await ctx.new_page()
        page.on("console", lambda m: errors.append(f"{m.type}: {m.text}") if m.type in ("error",) else None)
        page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
        await page.goto(f"http://127.0.0.1:{PORT}/index.html", wait_until="load")
        await page.wait_for_timeout(600)
        await page.screenshot(path=os.path.join(SHOTS, "01-start-390.png"))

        # --- 카메라 켜기 ---
        await page.click("#msgBtn")
        await page.wait_for_timeout(1800)
        await page.screenshot(path=os.path.join(SHOTS, "02-live-library-default.png"))
        px = await page.evaluate(PIX)
        report["pixels_default"] = px

        # --- 프리셋 '서재'로 변경 ---
        await page.click('#bgStrip .bg-thumb:nth-child(2)')  # 없음 다음 = 서재
        await page.wait_for_timeout(700)
        await page.screenshot(path=os.path.join(SHOTS, "03-bg-library.png"))
        report["pixels_library"] = await page.evaluate(PIX)

        # --- 배경 없음(체커) ---
        await page.click('#bgStrip .bg-thumb:nth-child(1)')
        await page.wait_for_timeout(500)
        report["pixels_none"] = await page.evaluate(PIX)
        await page.screenshot(path=os.path.join(SHOTS, "04-bg-none.png"))

        # --- 조정 시트 ---
        await page.click('#bgStrip .bg-thumb:nth-child(3)')
        await page.click("#btnAdj")
        await page.wait_for_timeout(400)
        await page.screenshot(path=os.path.join(SHOTS, "05-adjust-sheet.png"))
        await page.click("#adjClose")

        # --- 3초 녹화 ---
        await page.click("#btnRec")
        await page.wait_for_timeout(3200)
        await page.screenshot(path=os.path.join(SHOTS, "06-recording.png"))
        await page.click("#btnRec")
        await page.wait_for_timeout(1200)
        card_hidden = await page.get_attribute("#resultCard", "hidden")
        info = await page.inner_text("#resultInfo")
        report["record"] = {"card_hidden": card_hidden, "info": info}
        await page.screenshot(path=os.path.join(SHOTS, "07-result.png"))
        try:
            async with page.expect_download(timeout=8000) as dl:
                await page.click("#resultSave")
            d = await dl.value
            out = os.path.join(SHOTS, "recorded." + d.suggested_filename.split(".")[-1])
            await d.save_as(out)
            report["record"]["download"] = os.path.basename(out)
            report["record"]["bytes"] = os.path.getsize(out)
            report["record"]["filename"] = d.suggested_filename
        except Exception as e:
            report["record"]["download_error"] = str(e)

        await page.click("#resultClose")

        # --- 배경 교체 탭 ---
        await page.click('.tab[data-tab="edit"]')
        await page.wait_for_timeout(300)
        await page.set_input_files("#srcFile", os.path.join(ROOT, "test", "green_test.webm"))
        await page.wait_for_timeout(1500)
        await page.screenshot(path=os.path.join(SHOTS, "08-edit-loaded.png"))
        report["pixels_edit"] = await page.evaluate(PIX)
        await page.click('#bgStrip2 .bg-thumb:nth-child(2)')
        await page.wait_for_timeout(500)
        await page.screenshot(path=os.path.join(SHOTS, "09-edit-library.png"))

        # --- 배경 교체 → 영상 저장 ---
        await page.click("#btnExport")
        await page.wait_for_timeout(5200)
        card2 = await page.get_attribute("#resultCard", "hidden")
        report["export"] = {"card_hidden": card2, "info": await page.inner_text("#resultInfo")}
        await page.screenshot(path=os.path.join(SHOTS, "10-export-result.png"))
        try:
            async with page.expect_download(timeout=8000) as dl:
                await page.click("#resultSave")
            d = await dl.value
            out = os.path.join(SHOTS, "exported." + d.suggested_filename.split(".")[-1])
            await d.save_as(out)
            report["export"]["bytes"] = os.path.getsize(out)
            report["export"]["filename"] = d.suggested_filename
            report["export"]["file"] = out
        except Exception as e:
            report["export"]["download_error"] = str(e)

        # --- 넘침 검사 (390 / 360) ---
        report["overflow_390"] = await page.evaluate(OVERFLOW)
        await page.set_viewport_size({"width": 360, "height": 740})
        await page.wait_for_timeout(400)
        report["overflow_360"] = await page.evaluate(OVERFLOW)
        await page.screenshot(path=os.path.join(SHOTS, "11-360.png"))

        # --- 데스크톱 ---
        await page.set_viewport_size({"width": 1280, "height": 860})
        await page.wait_for_timeout(500)
        await page.click('.tab[data-tab="live"]')
        await page.wait_for_timeout(400)
        await page.screenshot(path=os.path.join(SHOTS, "12-desktop.png"))
        report["overflow_desktop"] = await page.evaluate(OVERFLOW)

        # --- AI 누끼 ---
        ai_page = await ctx.new_page()
        ai_page.on("console", lambda m: errors.append(f"[ai]{m.type}: {m.text}") if m.type == "error" else None)
        ai_page.on("pageerror", lambda e: errors.append(f"[ai]pageerror: {e}"))
        await ai_page.set_viewport_size({"width": 390, "height": 844})
        await ai_page.goto(f"http://127.0.0.1:{PORT}/index.html", wait_until="load")
        await ai_page.wait_for_timeout(400)
        await ai_page.click("#msgBtn")
        await ai_page.wait_for_timeout(1500)
        await ai_page.click('.seg-btn[data-mode="ai"]')
        note = ""
        for _ in range(40):
            await ai_page.wait_for_timeout(1000)
            note = await ai_page.inner_text("#modeNote")
            if "준비 완료" in note or "불러오지" in note:
                break
        await ai_page.wait_for_timeout(2500)
        await ai_page.click('#bgStrip .bg-thumb:nth-child(3)')
        await ai_page.wait_for_timeout(1200)
        await ai_page.screenshot(path=os.path.join(SHOTS, "13-ai-mode.png"))
        report["ai"] = {"note": note, "pixels": await ai_page.evaluate(PIX)}

        await browser.close()

    report["console_errors"] = errors
    print(json.dumps(report, ensure_ascii=False, indent=1))

if __name__ == "__main__":
    run()
