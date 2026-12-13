#!/usr/bin/env python3
"""배경 교체 탭 크로마키 품질만 빠르게 확인"""
import asyncio, http.server, socketserver, threading, os, functools, json

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHOTS = os.path.join(ROOT, "test", "shots")
os.makedirs(SHOTS, exist_ok=True)
PORT = 8783

EDGE = r"""
() => {
  const cv = document.getElementById('canvas');
  const t = document.createElement('canvas'); t.width = cv.width; t.height = cv.height;
  const c2 = t.getContext('2d', { willReadFrequently: true });
  c2.drawImage(cv, 0, 0);
  const d = c2.getImageData(0, 0, cv.width, cv.height).data;
  let maxGreen = 0, count = 0, sum = 0;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i+1], b = d[i+2];
    const gr = g - Math.max(r, b);
    if (gr > 12) { count++; sum += gr; if (gr > maxGreen) maxGreen = gr; }
  }
  const px = (x, y) => Array.from(c2.getImageData(x, y, 1, 1).data).slice(0,3);
  return { greenPixels: count, greenPct: +(count / (d.length/4) * 100).toFixed(2), maxGreen, avgGreen: count ? +(sum/count).toFixed(1) : 0,
           w: cv.width, h: cv.height };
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
    errors = []
    async with async_playwright() as p:
        b = await p.chromium.launch(args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required"])
        ctx = await b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2)
        page = await ctx.new_page()
        page.on("console", lambda m: errors.append(f"{m.type}: {m.text}"))
        await page.goto(f"http://127.0.0.1:{PORT}/index.html")
        await page.click('.tab[data-tab="edit"]')
        await page.wait_for_timeout(300)
        await page.set_input_files("#srcFile", os.path.join(ROOT, "test", "green_test.webm"))
        await page.wait_for_timeout(1600)
        await page.click('#bgStrip2 .bg-thumb:nth-child(2)')
        await page.wait_for_timeout(800)
        print("edge", json.dumps(await page.evaluate(EDGE), ensure_ascii=False))
        await page.screenshot(path=os.path.join(SHOTS, "q-edit.png"))
        # 확대 컷: 얼굴/어깨 경계
        await page.screenshot(path=os.path.join(SHOTS, "q-edit-crop.png"),
                              clip={"x": 90, "y": 300, "width": 400, "height": 400})
        await b.close()
    print("errors", errors)

if __name__ == "__main__":
    run()
