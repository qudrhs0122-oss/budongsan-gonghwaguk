# 토스 번들 용량 줄이기: 큰 맵 이미지를 해상도·화질을 낮춰 다시 저장 (웹 버전은 고화질 그대로)
from PIL import Image
import glob, os
for f in glob.glob('stage/img/*.webp'):
    im = Image.open(f).convert('RGB'); w = {'map.webp': 2200}.get(os.path.basename(f), 1600 if os.path.basename(f).startswith('in_') else 1100)
    if im.width > w: im = im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)
    im.save(f, quality=70, method=6)
print('shrink done', sum(os.path.getsize(x) for x in glob.glob('stage/img/*')) // 1024, 'KB')
# 웹 설치용(PWA) 파일은 토스 번들에 필요 없음
for f in glob.glob('stage/img/icon-*') + glob.glob('stage/img/shot*') + ['stage/sw.js', 'stage/manifest.webmanifest']:
    if os.path.exists(f): os.remove(f)
