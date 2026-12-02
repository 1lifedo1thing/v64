#!/usr/bin/env bash
# Build the native GLES lab against the same Symbian^3 SDK as Belle.
set -euo pipefail
src=$(cd "$(dirname "$0")" && pwd)
qembian=$(cd "${1:?pass the pinned qembian checkout}" && pwd)
sdk=$(cd "${2:?pass the Symbian^3 SDK epoc32 directory}" && pwd)
mkdir -p "${3:?pass the output directory}"
out=$(cd "$3" && pwd)
[ "$(git -C "$qembian" rev-parse HEAD)" = a89bc13385d27e965b2e8e2e38224c916c258944 ]
source "$qembian/tools/clang/symbian-clang.sh"
mkdir -p "$out/include"
for header_dir in EGL GLES GLES2 KHR; do
    lower=$(printf '%s' "$header_dir" | tr '[:upper:]' '[:lower:]')
    ln -sfn "$sdk/include/$lower" "$out/include/$header_dir"
done
sc_cxxflags "$sdk" symbian_os.hrh -D__EXE__ -DV86_BELLE -I"$out/include" -I"$sdk/include/platform" -I"$sdk/include/graphics"
sc_cc "$out/start.o" "$src/../notes/start.S" --target=arm-none-eabi -march=armv5t -DV86_BELLE -DRunNotesThread=RunSceneThread
sc_cc "$out/app.o" "$src/app.cc" "${SC_CXXFLAGS[@]}" -std=c++11 -O2 -fdeclspec -Wno-reserved-user-defined-literal \
    -march=armv6k -mfloat-abi=softfp -mfpu=vfpv2 \
    -fno-unwind-tables -fno-asynchronous-unwind-tables
sc_cc "$out/memory.o" "$qembian/src/khr/support.c" --target=arm-none-eabi -march=armv5t -O2 -ffreestanding \
    -fno-builtin -ffunction-sections -fno-unwind-tables
link='v86_scene{000a0000}[e0860606].exe'
sc_link exe "$out/v86_scene.elf" "$link" _E32Startup "$out/start.o" "$out/app.o" "$out/memory.o" -- euser ws32 gdi libegl
sc_e32 "$out/v86_scene.elf" "$out/v86_scene.exe" --targettype=EXE --linkas="$link" \
    --uid1=0x1000007a --uid2=0 --uid3=0xE0860606 --sid=0xE0860606 --vid=0 \
    --capability=None --fpu=softvfp --heap=0x1000,0x100000 --stack=0x5000 --time=0xe1a38b,0x91b16000
