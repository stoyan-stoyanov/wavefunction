#!/bin/sh
# Xcode build phase. No network or source generation in the running app.
set -eu
cd "$SRCROOT/Channel"
export PATH="$HOME/Library/Developer/Wavefunction/go1.27.5/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
command -v go >/dev/null || { echo "error: Install Go 1.27.5 before building Wavefunction Remote."; exit 1; }
export CGO_ENABLED=1 GOOS=ios GOARCH=arm64
export CC="$(xcrun --sdk "$PLATFORM_NAME" --find clang)"
case "$PLATFORM_NAME" in
  iphonesimulator) suffix="-simulator" ;;
  iphoneos) suffix="" ;;
  *) echo "error: Select an iOS device or simulator."; exit 1 ;;
esac
export CGO_CFLAGS="-target arm64-apple-ios${IPHONEOS_DEPLOYMENT_TARGET}${suffix} -isysroot \"$SDKROOT\""
export CGO_LDFLAGS="$CGO_CFLAGS"
go build -trimpath -buildmode=c-archive -mod=readonly -o "$DERIVED_FILE_DIR/libWave.a" .
