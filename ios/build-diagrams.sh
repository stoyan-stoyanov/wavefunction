#!/bin/sh
# Pin the standalone, offline renderer. Verify the npm archive before extracting anything.
set -eu
archive="$DERIVED_FILE_DIR/mermaid-12.4.1.tgz"
expected="451500a73f3f24f6c973ba489dd12cdefa393511d14c3425037b5ba022a34dd6"
verified() {
    [ -f "$archive" ] && echo "$expected  $archive" | shasum -a 256 -c - >/dev/null
}
if ! verified; then
    curl --proto '=https' --fail --silent --show-error --retry 2 \
        https://registry.npmjs.org/mermaid/-/mermaid-12.4.1.tgz -o "$archive"
    verified || { echo 'error: Mermaid archive failed the checksum check.'; exit 1; }
fi
resources="$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH"
mkdir -p "$resources"
tar -xzOf "$archive" package/dist/mermaid.min.js > "$resources/mermaid.min.js"
tar -xzOf "$archive" package/LICENSE > "$resources/Mermaid-LICENSE.txt"
