#!/bin/sh
# Vercel skips on 0. Compare to the last successful deployment, including
# multi-commit pushes. Missing or shallow history must trigger a build.
set -eu
cd "$(dirname "$0")/.."
base=${1:-${VERCEL_GIT_PREVIOUS_SHA:-}}
[ -n "$base" ] || exit 1
git diff --quiet "$base" HEAD -- remote/ ios/apple-app-site-association ios/build-diagrams.sh frontend/build-remote.mjs \
  frontend/package.json frontend/package-lock.json frontend/src/remote/ \
  frontend/src/coding/pdf-viewer.tsx frontend/src/coding/pdf-viewer.css frontend/src/components/ui/button.tsx frontend/src/components/ui/input.tsx frontend/src/index.css \
  frontend/src/lib/platform.ts frontend/src/lib/utils.ts \
  frontend/src/coding/chat-parts.tsx frontend/src/coding/run-status.ts \
  frontend/src/coding/project-appearance.tsx frontend/src/coding/project-icons.ts \
  frontend/src/coding/project-appearance.css frontend/src/coding/coding.css \
  frontend/src/coding/sidebar.css frontend/src/coding/markdown.css src-tauri/icons/ || exit 1
