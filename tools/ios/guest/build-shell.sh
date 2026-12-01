#!/bin/sh
# Build a local ARMv7 recovery diagnostic on macOS. iOS 9 uses dyld.
set -eu
out=${1:?usage: build-shell.sh output-directory [--gles|--native-gles cache|--nand|--n94-restore|--n94-install|--n94-ios9-install|--n94-ios9-install-data|--n94-data|--n94-ios9-restore|--n94-ios9-write|--n94-ios9-read|--n94-ios9-write-large|--n94-ios9-read-large|--n94-ios9-keybag|--n94-ios9-format-data boot-media|--n94-ios9-gles cache]}
mkdir -p "$out"
src=$(dirname "$0")
native_object=
ios9=
entitlements=
native_keybag=
protected_data=
case "${2:-}" in
    "") set -- ;;
    --nand) set -- -DN90_TEST_NAND ;;
    --n94-restore) set -- -DN94_TEST_RESTORE ;;
    --n94-install) set -- -DN94_TEST_RESTORE -DN94_INSTALL_RESTORE ;;
    --n94-ios9-install) ios9=1; set -- -DN94_TEST_RESTORE -DN94_INSTALL_RESTORE -DN94_INSTALL_LARGE ;;
    --n94-ios9-install-data)
        ios9=1; native_keybag=1; protected_data=1
        set -- -DN94_TEST_DATA -DN94_INSTALL_DATA ;;
    --n94-data) set -- -DN94_TEST_DATA ;;
    --n94-ios9-restore) ios9=1; set -- -DN94_TEST_RESTORE ;;
    --n94-ios9-write) ios9=1; set -- -DN94_TEST_DATA -DN94_TEST_IOS9 ;;
    --n94-ios9-read) ios9=1; set -- -DN94_TEST_DATA -DN94_TEST_IOS9 -DN94_TEST_READ_ONLY ;;
    --n94-ios9-write-large) ios9=1; set -- -DN94_TEST_DATA -DN94_TEST_IOS9 -DN94_TEST_LARGE_DATA ;;
    --n94-ios9-read-large) ios9=1; set -- -DN94_TEST_DATA -DN94_TEST_IOS9 -DN94_TEST_LARGE_DATA -DN94_TEST_READ_ONLY ;;
    --n94-ios9-keybag) ios9=1; native_keybag=1; set -- -DN94_TEST_DATA -DN94_TEST_IOS9 -DN94_TEST_KEYBAG ;;
    --n94-ios9-format-data)
        ios9=1; native_keybag=1; protected_data=1
        node "$src/n94-stock-data.mjs" "${3:?expected the local 13G37 boot media}" > "$out/n94-stock-data.h"
        set -- -DN94_TEST_DATA -DN94_TEST_IOS9 -DN94_TEST_PROTECTED_DATA -I "$out" ;;
    --native-gles|--n94-ios9-gles)
        if [ "$2" = --n94-ios9-gles ]; then ios9=1; fi
        node "$src/gl-frame-wrappers.mjs" "${3:?expected the local armv7 shared cache}" "$out"
        xcrun clang -target armv7-apple-ios6.0 -c "$out/gl-frame-wrappers.s" -o "$out/gl-frame-wrappers.o"
        node "$src/gles-opcodes.mjs" > "$out/gles-opcodes.h"
        set -- -DN90_TEST_GLES -DN90_NATIVE_GL -I "$out"
        if [ -n "$ios9" ]; then set -- "$@" -DN94_TEST_GLES; else set -- "$@" -mthumb; fi
        native_object=$out/gl-frame-wrappers.o ;;
    --gles) node "$src/gles-opcodes.mjs" > "$out/gles-opcodes.h"; set -- -mthumb -DN90_TEST_GLES -I "$out" ;;
    *) echo "unknown recovery-shell option" >&2; exit 2 ;;
esac
xcrun clang -target armv7-apple-ios6.0 -marm -Os -ffreestanding -fno-builtin \
    -fno-stack-protector "$@" -c "$src/recovery-shell.c" -o "$out/recovery-shell.o"
set -- "$out/recovery-shell.o"
if [ -n "${native_object:-}" ]; then set -- "$@" "$native_object"; fi
if [ -n "$ios9" ]; then
    system_symbols=dyld_stub_binder
    if [ -n "$protected_data" ]; then
        system_symbols="$system_symbols, _fork, _execv, __exit, _waitpid, _copyfile, ___error, _memcpy, _memset, _lseek, _open_dprotected_np"
    fi
    cat > "$out/libSystem.tbd" <<EOF
--- !tapi-tbd-v3
archs: [ armv7 ]
platform: ios
install-name: /usr/lib/libSystem.B.dylib
exports:
  - archs: [ armv7 ]
    symbols: [ $system_symbols ]
...
EOF
    if [ -n "$native_keybag" ]; then
        cat > "$out/libMobileKeyBag.tbd" <<'EOF'
--- !tapi-tbd-v3
archs: [ armv7 ]
platform: ios
install-name: /System/Library/PrivateFrameworks/MobileKeyBag.framework/MobileKeyBag
exports:
  - archs: [ armv7 ]
    symbols: [ _MKBKeyBagCreateSystem ]
...
EOF
        set -- "$@" -lMobileKeyBag
    fi
    xcrun ld -arch armv7 -segalign 0x1000 -e _start -platform_version ios 9.0 9.3 \
        -L "$out" -lSystem -o "$out/recovery-shell" "$@"
    entitlements=$out/recovery-entitlements.plist
    {
        cat <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>com.apple.private.security.disk-device-access</key><true/>
EOF
        if [ -n "$native_keybag" ]; then printf '%s\n' '<key>com.apple.keystore.device</key><true/>'; fi
        printf '%s\n' '</dict></plist>'
    } > "$entitlements"
else
    xcrun ld -arch armv7 -static -e _start -platform_version ios 6.0 6.1 \
        -o "$out/recovery-shell" "$@"
fi
set --
if [ -n "$entitlements" ]; then set -- --entitlements "$entitlements"; fi
codesign -f -s - --identifier org.v86.recovery-shell --digest-algorithm=sha1,sha256 "$@" "$out/recovery-shell"
