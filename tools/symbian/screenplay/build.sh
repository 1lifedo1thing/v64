#!/usr/bin/env bash
# Build the isolated qembian ScreenPlay renderer with Emscripten.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../../.." && pwd)
qembian=$(cd "${1:?pass a qembian checkout with its pinned graphics dependency}" && pwd)
graphics="$qembian/external/oss.FCL.sf.os.graphics"
[ "$(git -C "$qembian" rev-parse HEAD)" = a89bc13385d27e965b2e8e2e38224c916c258944 ]
[ "$(git -C "$graphics" rev-parse HEAD)" = ff133bc50e6158bfb08cc093b0f0055321dcde99 ]
git -C "$qembian" diff --exit-code HEAD -- src/syvg src/qemu-syborg/hw/arm src/hosted/glserver/shim \
    models/nokia-n8-rm596/{model.toml,egl-configs.txt}
git -C "$graphics" diff --exit-code HEAD -- openvg egl/eglinterface/include/1.4
out="${SCREENPLAY_OUT:-$root/build}"
work="$out/screenplay"
mkdir -p "$work/hw" "$work/ri" "$work/include/VG/1.1" "$work/include/VG/1.0" "$work/include/EGL" "$work/obj"
up="$qembian/src/syvg"
cp "$qembian"/src/qemu-syborg/hw/arm/syborg_gl* "$work/hw/"
cp "$qembian"/src/qemu-syborg/hw/arm/syborg.h "$work/hw/"
cp -R "$graphics/openvg/openvgrefimplementation/sfopenvg/sfopenvg/." "$work/ri/"
for patch in "$up"/patches/*.patch; do patch -s -p1 -d "$work/ri" < "$patch"; done
cp -R "$up/inc/." "$work/include/"
headers="$graphics/openvg/openvginterface/include"
cp "$headers"/{openvg,vgu}.h "$work/include/VG/"
cp "$headers"/1.1/*.h "$work/include/VG/1.1/"
cp "$headers"/1.0/*.h "$work/include/VG/1.0/"
cp "$graphics"/egl/eglinterface/include/1.4/{egl,eglext}.h "$work/include/EGL/"
python3 - "$work" "$qembian" <<'PY'
from pathlib import Path
import sys
import tomllib

work, qembian = map(Path, sys.argv[1:])
def replace(path, before, after):
    text = path.read_bytes()
    assert text.count(before) == 1, (path, before)
    path.write_bytes(text.replace(before, after))

def replace_function(path, name, body):
    text = path.read_text()
    start = text.index('\n{', text.index(name + '('))
    end = text.index('\n}', start) + 2
    path.write_text(text[:start] + '\n{\n    ' + body + '\n}' + text[end:])

# The upstream temporary arena packs a segment number above bit 39.
gl = work / 'hw/syborg_gl.c'
replace(gl, b'static size_t gl_tmp_mark', b'static uint64_t gl_tmp_mark')
replace(gl, b'(size_t)s->tmpcur << 40', b'(uint64_t)s->tmpcur << 40')
replace(gl, b'gl_tmp_release(SyborgGlState *s, size_t mark)', b'gl_tmp_release(SyborgGlState *s, uint64_t mark)')
replace(gl, b'((size_t)1 << 40)', b'((uint64_t)1 << 40)')
# The browser bridge translates and validates the whole guest range in one
# call. Its VM memory and this renderer's WebAssembly have separate buffers.
replace_function(gl, 'static int user_rw', '''if (gl_rp.on) return write ? 0 : -1;
    if (!gl_cpu() || (uint64_t)va + n > 0x100000000ull) return -1;
    const MemTxAttrs attrs = { .user = 1 };
    MemTxResult result = write ? address_space_write(&gs_user_space, va, attrs, p, n)
                               : address_space_read(&gs_user_space, va, attrs, p, n);
    return result == MEMTX_OK ? 0 : -1;''')
replace_function(gl, 'static const void *user_map_read', 'return NULL;')
# Some readbacks use offsets within the declared output window. Reject a
# window whose offsets could wrap before the bridge sees those addresses.
replace(gl, b'if (!gl_init(s) || gl_ex->len < 8 || gl_ex->len > 64 * 1024 * 1024) {',
    b'if (!gl_init(s) || gl_ex->len < 8 || gl_ex->len > 64 * 1024 * 1024 ||\n'
    b'        (uint64_t)gl_ex->out + gl_ex->outlen > 0x100000000ull) {')
gles = work / 'hw/syborg_gles.h'
replace(gles, b'size_t mark = gl_tmp_mark', b'uint64_t mark = gl_tmp_mark')
# Fixed-function GLES uses a separate implementation in v86. Belle's window
# server uses OpenVG, and this module has no native fixed-function context.
replace_function(gles, 'static int gl1_call_1', 'return 1;')
gl1 = work / 'hw/syborg_gl1.h'
replace_function(gl1, 'static void gl1_set_pointer', 'return;')
replace_function(gl1, 'static int gl1_skin', 'return -1;')
replace_function(gl1, 'static void gl1_unskin', 'return;')
replace(work / 'include/VG/1.1/openvg.h', b'typedef VGuint VGHandle;', b'#include <stdint.h>\ntypedef uintptr_t VGHandle;')

model = tomllib.loads((qembian / 'models/nokia-n8-rm596/model.toml').read_text())
(work / 'gl-identity.txt').write_text(''.join(f'{key}={value}\n' for key, value in sorted(model['gl']['identity'].items())))
PY

riegl=()
while read -r name; do riegl+=("-D$name=syvg_$name"); done < <(grep -o 'EGLAPIENTRY egl[A-Za-z]*' "$work/include/EGL/egl.h" | awk '{print $2}' | sort -u)
ri=( -O2 -std=gnu++11 -fno-exceptions -ffp-contract=off -Wno-deprecated -DNDEBUG -D__OPENVGHEADERS_USE_VG_1_1
    -I"$work/ri" -I"$work/ri/include" -I"$work/include" -I"$work/include/VG" -I"$up"
    -include "$up/syvg_shim.h" "${riegl[@]}" )
objects=()
for file in riApi riContext riFont riImage riMath riPath riPixelPipe riVGU riMiniEGL; do
    objects+=("$work/obj/$file.o")
    em++ "${ri[@]}" -c "$work/ri/$file.cpp" -o "$work/obj/$file.o"
done
for file in vghost vgraster vg2 syvg_egl syvg_eglos; do
    objects+=("$work/obj/$file.o")
    em++ "${ri[@]}" -c "$up/$file.cpp" -o "$work/obj/$file.o"
done
emcc -O2 -I"$here" -I"$qembian/src/hosted/glserver/shim" -I"$work/hw" -I"$up" \
    -c "$here/screenplay.c" -o "$work/obj/screenplay.o"
em++ -O2 --no-entry "$work/obj/screenplay.o" "${objects[@]}" \
    -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createScreenPlayModule -sENVIRONMENT=web,worker,node \
    -sMIN_WEBGL_VERSION=2 -sMAX_WEBGL_VERSION=2 -sFULL_ES3=1 \
    -sALLOW_MEMORY_GROWTH=1 -sSTACK_SIZE=1048576 -sDISABLE_DEPRECATED_FIND_EVENT_TARGET_BEHAVIOR=0 \
    -sINCOMING_MODULE_JS_API=canvas,printErr,locateFile \
    --embed-file "$work/gl-identity.txt@/gl-identity.txt" \
    --embed-file "$qembian/models/nokia-n8-rm596/egl-configs.txt@/egl-configs.txt" \
    -o "$out/syborg-screenplay-runtime.mjs"
cp "$here/screenplay.mjs" "$out/syborg-screenplay.mjs"
