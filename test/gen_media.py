#!/usr/bin/env python3
"""테스트용 초록 스크린 인물 이미지/영상 생성 (크로마키 검증용)"""
import os
from PIL import Image, ImageDraw, ImageFilter
import numpy as np

W, H = 720, 1280
OUT = os.path.dirname(os.path.abspath(__file__))

def frame(shift=0.0):
    img = Image.new("RGB", (W, H), (0, 177, 64))  # 표준 크로마 그린
    d = ImageDraw.Draw(img)

    cx = W // 2 + int(28 * shift)
    cy = int(H * 0.42)

    # 어깨 (네이비 셔츠)
    d.ellipse([cx - 250, cy + 150, cx + 250, cy + 720], fill=(38, 48, 78))
    # 목
    d.rectangle([cx - 42, cy + 100, cx + 42, cy + 210], fill=(196, 152, 122))
    # 얼굴
    d.ellipse([cx - 105, cy - 150, cx + 105, cy + 130], fill=(224, 178, 146))
    # 머리카락
    d.ellipse([cx - 118, cy - 172, cx + 118, cy + 20], fill=(46, 34, 30))
    d.ellipse([cx - 100, cy - 120, cx + 100, cy + 40], fill=(224, 178, 146))
    # 눈·입
    d.ellipse([cx - 52, cy - 34, cx - 22, cy - 12], fill=(40, 32, 28))
    d.ellipse([cx + 22, cy - 34, cx + 52, cy - 12], fill=(40, 32, 28))
    d.arc([cx - 38, cy + 32, cx + 38, cy + 84], 10, 170, fill=(150, 84, 78), width=7)

    a = np.asarray(img).astype(np.float32)

    # 초록 스필: 인물 경계에서 초록이 번진 상태를 흉내
    green = np.array([0, 177, 64], dtype=np.float32)
    person = (np.abs(a - green).sum(axis=2) > 30).astype(np.float32)
    pm = Image.fromarray((person * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(18))
    edge = np.asarray(pm).astype(np.float32) / 255.0
    edge = np.clip(edge * 2.2, 0, 1) * (1 - np.clip((edge - 0.55) * 3, 0, 1))
    a = a * (1 - 0.55 * edge[..., None]) + green * (0.55 * edge[..., None])

    # 살짝 그레인 + 조명 불균일 (실제 촬영 조건)
    yy, xx = np.mgrid[0:H, 0:W]
    falloff = 1.0 - 0.10 * (((xx - W / 2) ** 2 + (yy - H / 2) ** 2) ** 0.5 / (W * 1.2))
    a = a * falloff[..., None]
    noise = np.random.default_rng(3).normal(0, 2.2, (H, W, 1))
    a = np.clip(a + noise, 0, 255).astype(np.uint8)
    return Image.fromarray(a)

f0 = frame(0)
f0.save(os.path.join(OUT, "green_portrait.png"))
f0.save(os.path.join(OUT, "frames_%03d.jpg" % 0), quality=92)
for i in range(1, 90):
    frame(np.sin(i / 12.0) * 1.6).save(os.path.join(OUT, "frames_%03d.jpg" % i), quality=92)
print("frames done")
