#!/usr/bin/env bash
# Build the public MMF probe against the pinned Symbian^3 SDK.
set -euo pipefail
src=$(cd "$(dirname "$0")" && pwd)
qembian=$(cd "${1:?pass the pinned qembian checkout}" && pwd)
sdk=$(cd "${2:?pass the Symbian^3 SDK epoc32 directory}" && pwd)
mkdir -p "${3:?pass the output directory}"
out=$(cd "$3" && pwd)
[ "$(git -C "$qembian" rev-parse HEAD)" = a89bc13385d27e965b2e8e2e38224c916c258944 ]
source "$qembian/tools/clang/symbian-clang.sh"
SC_EXCEPTIONS=1 sc_cxxflags "$sdk" symbian_os.hrh -D__EXE__ -DV86_BELLE -I"$sdk/include/platform"
sc_cc "$out/start.o" "$src/../notes/start.S" --target=arm-none-eabi -march=armv5t -DV86_BELLE -DRunNotesThread=RunAudioThread
sc_cc "$out/app.o" "$src/app.cc" "${SC_CXXFLAGS[@]}" -O2 -std=c++11 -funwind-tables
link='v86_audio{000a0000}[e0860707].exe'
sc_link exe "$out/v86_audio.elf" "$link" _E32Startup "$out/start.o" "$out/app.o" -- euser mediaclientaudio scppnwdl drtaeabi dfpaeabi
sc_e32 "$out/v86_audio.elf" "$out/v86_audio.exe" --targettype=EXE --linkas="$link" \
    --uid1=0x1000007a --uid2=0 --uid3=0xE0860707 --sid=0xE0860707 --vid=0 --capability=None \
    --fpu=softvfp --heap=0x1000,0x100000 --stack=0x5000 --time=0xe1a38b,0x91b16000
