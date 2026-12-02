#!/usr/bin/env bash
# Rebuild the Notes executables against the pinned Symbian^3 SDK.
set -euo pipefail
src=$(cd "$(dirname "$0")" && pwd)
qembian=$(cd "${1:?pass the pinned qembian checkout}" && pwd)
sdk=$(cd "${2:?pass the Symbian^3 SDK epoc32 directory}" && pwd)
mkdir -p "${3:?pass the output directory}"
out=$(cd "$3" && pwd)
[ "$(git -C "$qembian" rev-parse HEAD)" = a89bc13385d27e965b2e8e2e38224c916c258944 ]
source "$qembian/tools/clang/symbian-clang.sh"
sc_cxxflags "$sdk" symbian_os.hrh -D__EXE__ -DV86_BELLE -I"$sdk/include/platform" -I"$sdk/include/graphics"
sc_cc "$out/start.o" "$src/start.S" --target=arm-none-eabi -march=armv5t -DV86_BELLE
link='v86_notes{000a0000}[e0860505].exe'
for version in 1 2; do
    stem="$out/notes-belle-v$version"
    sc_cc "$stem.o" "$src/app.cc" "${SC_CXXFLAGS[@]}" -O2 -fno-unwind-tables -fno-asynchronous-unwind-tables \
        -DNOTES_VERSION="$version"
    sc_link exe "$stem.elf" "$link" _E32Startup "$out/start.o" "$stem.o" -- euser efsrv ws32 gdi
    sc_e32 "$stem.elf" "$stem.exe" --targettype=EXE --linkas="$link" \
        --uid1=0x1000007a --uid2=0 --uid3=0xE0860505 --sid=0xE0860505 --vid=0 \
        --capability=None --fpu=softvfp --heap=0x1000,0x100000 --stack=0x5000 --time=0xe1a38b,0x91b16000
done
