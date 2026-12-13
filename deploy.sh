#!/usr/bin/env bash
# GitHub Pages 배포 (저장소가 이미 있고, Pickle GitHub 앱이 그 저장소에 접근할 수 있어야 함)
# 사용: ./deploy.sh [owner/repo]
set -euo pipefail
REPO="${1:-triviumkorea/lecture-studio}"
cd "$(dirname "$0")"

echo "== 1. 원격 확인"
if ! gh repo view "$REPO" >/dev/null 2>&1; then
  echo "!! 저장소 $REPO 를 볼 수 없습니다. (없거나, Pickle GitHub 앱 접근 권한이 없음)"
  exit 1
fi

echo "== 2. 푸시"
git rev-parse --git-dir >/dev/null 2>&1 || { git init -b main; git add -A; git -c user.email=triviumkorea@users.noreply.github.com -c user.name=triviumkorea commit -m "크로마 스튜디오"; }
git remote remove origin >/dev/null 2>&1 || true
git remote add origin "https://github.com/$REPO.git"
git push -u origin main --force

echo "== 3. Pages 켜기"
if gh api "repos/$REPO/pages" >/dev/null 2>&1; then
  echo "   Pages 이미 켜져 있음"
else
  gh api -X POST "repos/$REPO/pages" -f "source[branch]=main" -f "source[path]=/" 2>&1 \
    || echo "   !! Pages API 권한 없음 → 저장소 Settings > Pages > Branch: main / (root) > Save 를 눌러 주세요"
fi

echo "== 4. 라이브 확인 (최대 3분)"
OWNER="${REPO%%/*}"; NAME="${REPO##*/}"
URL="https://$OWNER.github.io/$NAME/"
for i in $(seq 1 18); do
  CODE=$(curl -s -o /dev/null -w "%{http_code}" "$URL") || true
  echo "   $URL → $CODE"
  [ "$CODE" = "200" ] && break
  sleep 10
done
curl -s "$URL" | head -c 200; echo
echo "완료: $URL"
