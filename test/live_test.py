#!/usr/bin/env python3
"""라이브(GitHub Pages) 최종 검증 — 실제 URL에서 카메라·크로마키·AI·배경교체·녹화"""
import asyncio, os, json, sys

BASE = "https://triviumkorea.github.io/lecture-studio/"
ROOT = os.path.dirname(os.path.abspath(__file__))
SHOTS = os.path.join(ROOT, "shots")
MEDIA = os.path.join(os.path.dirname(os.path.dirname(ROOT)), "chroma-studio", "test")

FAKE = open(os.path.join(ROOT, "run_tests.py")).read().split('FAKE_CAM = r"""')[1].split('"""')[0]
PIX = open(os.path.join(ROOT, "run_tests.py")).read().split('PIX = r"""')[1].split('"""')[0]
OVER = open(os.path.join(ROOT, "run_tests.py")).read().split('OVERFLOW = r"""')[1].split('"""')[0]

async def main():
    from playwright.async_api import async_playwright
    errs, rep = [], {}
    async with async_playwright() as p:
        b = await p.chromium.launch(args=["--use-gl=swiftshader", "--enable-unsafe-swiftshader",
                                          "--autoplay-policy=no-user-gesture-required"])
        ctx = await b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2,
                                  permissions=["camera", "microphone"], accept_downloads=True)
        await ctx.add_init_script(FAKE)
        pg = await ctx.new_page()
        pg.on("console", lambda m: errs.append(f"{m.type}: {m.text}") if m.type == "error" else None)
        pg.on("pageerror", lambda e: errs.append(f"pageerror: {e}"))
        pg.on("requestfailed", lambda r: errs.append(f"reqfail: {r.url}") if "jsdelivr" not in r.url else None)
        await pg.goto(BASE, wait_until="load")
        await pg.wait_for_timeout(700)
        rep["title"] = await pg.title()
        await pg.screenshot(path=os.path.join(SHOTS, "L01-start.png"))

        await pg.click("#msgBtn")
        await pg.wait_for_timeout(1800)
        await pg.screenshot(path=os.path.join(SHOTS, "L02-live.png"))
        rep["pixels_live"] = await pg.evaluate(PIX)

        await pg.click("#bgStrip .bg-thumb:nth-child(4)")   # 조명 보케
        await pg.wait_for_timeout(700)
        await pg.screenshot(path=os.path.join(SHOTS, "L03-bokeh.png"))

        # 3초 녹화 → 다운로드
        await pg.click("#btnRec"); await pg.wait_for_timeout(3000); await pg.click("#btnRec")
        await pg.wait_for_timeout(1200)
        rep["record_info"] = await pg.inner_text("#resultInfo")
        await pg.screenshot(path=os.path.join(SHOTS, "L04-result.png"))
        try:
            async with pg.expect_download(timeout=8000) as dl:
                await pg.click("#resultSave")
            d = await dl.value
            out = os.path.join(SHOTS, "live-record." + d.suggested_filename.split(".")[-1])
            await d.save_as(out)
            rep["record_file"] = {"name": d.suggested_filename, "bytes": os.path.getsize(out)}
        except Exception as e:
            rep["record_file"] = {"error": str(e)}
        await pg.click("#resultClose")

        # 배경 교체 탭 + 영상 저장
        await pg.click('.tab[data-tab="edit"]')
        await pg.wait_for_timeout(300)
        await pg.set_input_files("#srcFile", os.path.join(MEDIA, "green_test.webm"))
        await pg.wait_for_timeout(1600)
        await pg.screenshot(path=os.path.join(SHOTS, "L05-edit.png"))
        rep["pixels_edit"] = await pg.evaluate(PIX)
        await pg.click("#btnExport"); await pg.wait_for_timeout(5000)
        rep["export_info"] = await pg.inner_text("#resultInfo")
        await pg.screenshot(path=os.path.join(SHOTS, "L06-export.png"))
        try:
            async with pg.expect_download(timeout=8000) as dl:
                await pg.click("#resultSave")
            d = await dl.value
            out = os.path.join(SHOTS, "live-export." + d.suggested_filename.split(".")[-1])
            await d.save_as(out)
            rep["export_file"] = {"name": d.suggested_filename, "bytes": os.path.getsize(out)}
        except Exception as e:
            rep["export_file"] = {"error": str(e)}

        rep["overflow_390"] = await pg.evaluate(OVER)

        # AI 누끼 (실제 CDN 로드)
        aip = await ctx.new_page()
        aip.on("console", lambda m: errs.append(f"[ai]{m.type}: {m.text}") if m.type == "error" else None)
        aip.on("pageerror", lambda e: errs.append(f"[ai]pageerror: {e}"))
        await aip.goto(BASE, wait_until="load")
        await aip.wait_for_timeout(400)
        await aip.click("#msgBtn"); await aip.wait_for_timeout(1500)
        await aip.click('.seg-btn[data-mode="ai"]')
        note = ""
        for _ in range(45):
            await aip.wait_for_timeout(1000)
            note = await aip.inner_text("#modeNote")
            if "준비 완료" in note or "불러오지" in note:
                break
        await aip.wait_for_timeout(2500)
        await aip.screenshot(path=os.path.join(SHOTS, "L07-ai.png"))
        rep["ai_note"] = note

        # 데스크톱
        await pg.set_viewport_size({"width": 1280, "height": 860})
        await pg.click('.tab[data-tab="live"]')
        await pg.wait_for_timeout(800)
        await pg.screenshot(path=os.path.join(SHOTS, "L08-desktop.png"))
        await b.close()
    rep["errors"] = errs
    print(json.dumps(rep, ensure_ascii=False, indent=1))

asyncio.run(main())
