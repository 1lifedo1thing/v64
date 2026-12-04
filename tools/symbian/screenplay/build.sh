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
python3 - "$work" "$qembian" "$here" <<'PY'
import json
from pathlib import Path
import sys
import tomllib

work, qembian, here = map(Path, sys.argv[1:])
with (work / 'hw/fixed_shaders.h').open('w') as out:
    for filename, name in [('gles1.vert', 'vertex'), ('gles1.frag', 'fragment')]:
        out.write(f'static const char fixed_{name}_source[] =\n')
        out.writelines(json.dumps(line) + '\n' for line in (here / filename).read_text().splitlines(keepends=True))
        out.write(';\n')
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
# WebGL2 can resolve samples into a texture, but cannot blit a texture into
# a multisampled framebuffer. Use the existing textured draw on adoption.
replace(gl, b'if (adopt && adopt->w == w', b'if (adopt && !g->msfbo && adopt->w == w')
# SURF2TEX transfers the color attachment to the image. The outgoing FBO is
# about to be freed. Its replacement texture name may never have been bound.
replace(gl, b'g->color = old;\n        glBindFramebuffer(GL_FRAMEBUFFER, g->fbo);\n'
    b'        glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, g->color, 0);',
    b'g->color = old;\n        glBindFramebuffer(GL_FRAMEBUFFER, g->fbo);\n'
    b'        glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, 0, 0);')
# The Belle postprocessor submits UYVY layers (SYGL format 7). Capture the
# guest bytes as usual so replay can perform the same conversion. The RGB
# scratch buffer and the guest-memory staging buffer have separate lifetimes.
replace(gl, b'static int scan_upload(SyborgGlState', b'#include "uyvy.h"\nstatic int scan_upload(SyborgGlState')
replace(gl, b'uint32_t bpp = l->fmt == 3 ? 2 : 4;', b'''uint32_t bpp = l->fmt == 3 || l->fmt == 7 ? 2 : 4;
    uint32_t row_width = l->fmt == 7 ? (l->w + 1u) & ~1u : l->w;''')
replace(gl, b'l->stride < l->w * bpp', b'l->stride < row_width * bpp')
replace(gl, b'(l->h - 1) + l->w * bpp', b'(l->h - 1) + row_width * bpp')
replace(gl, b'    GLenum fmt = bpp == 2', b'''    uint32_t stride = l->stride;
    if (l->fmt == 7) {
        if (GL_ROOM(s->pix, s->pixcap, (size_t)l->w * l->h * 4)) return -1;
        uyvy_to_rgba(px, stride, s->pix, l->w, l->h);
        px = s->pix;
        bpp = 4;
        stride = l->w * bpp;
    }
    GLenum fmt = bpp == 2''')
replace(gl, b'l->stride % bpp', b'stride % bpp')
replace(gl, b'l->stride / bpp', b'stride / bpp')
replace(gl, b'px + (size_t)y * l->stride', b'px + (size_t)y * stride')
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
replace(gles, b'            } else if (fl) {\n                glGetVertexAttribfv', b'''            } else if (a[1] == GL_CURRENT_VERTEX_ATTRIB) {
                if (!r) {
                    if (!c->err) c->err = GL_INVALID_VALUE;
                    break;
                }
                screenplay_current_attribs(a[0], 1, v, !fl);
                cnt = 4;
            } else if (fl) {
                glGetVertexAttribfv''')
replace(gles, b'size_t mark = gl_tmp_mark', b'uint64_t mark = gl_tmp_mark')
replace(gles, b'uint32_t e = c->err ? c->err : glGetError();',
    b'uint32_t e = c->err ? c->err : screenplay_context_error();')
replace(gles, b'''                    glDeleteProgram(h);
                } else {
                    glDeleteShader(h);
                }
                gl2_unmap(c, prog ? GL2_N_PROG : GL2_N_SHADER, a[0]);''', b'''                    screenplay_delete_program(c, a[0], h);
                } else {
                    glDeleteShader(h);
                    gl2_unmap(c, GL2_N_SHADER, a[0]);
                }''')
gl2_cases = work / 'hw/syborg_gl2_cases.h'
replace(gl2_cases, b'glUseProgram(n_program);', b'screenplay_use_program(c, v_program, n_program);')
replace(gl2_cases, b'glGetProgramiv(n_program, v_pname, (GLint *)h_params);', b'''if (v_pname == GL_DELETE_STATUS && h_params && screenplay_deleted_program(c, v_program)) {
            *(GLint *)h_params = GL_TRUE;
        } else {
            glGetProgramiv(n_program, v_pname, (GLint *)h_params);
        }''')
gl1 = work / 'hw/syborg_gl1.h'
# Map the guest's fixed client arrays to the attributes of the WebGL shader.
replace(gl1, b'typedef struct Gl1State {', b'#include "gles1_state.h"\ntypedef struct Gl1State {\n    ScreenplayFixed fixed;')
replace(gl1, b'c->g1 = g;', b'c->g1 = g;\n    fixed_init(&g->fixed);')
replace_function(gl1, 'static void gl1_set_pointer', '''int attrib = fixed_attrib(slot);
    if (attrib >= 0 && !fixed_repack(type, stride, (uintptr_t)p))
        glVertexAttribPointer(attrib, size, type, slot == GL1_SLOT_COLOR || slot == GL1_SLOT_NORMAL, stride, p);''')
replace(gl1, b'static void gl1_set_pointer', b'''static int fixed_attrib(int slot)
{
    if (slot == GL1_SLOT_VERTEX) return 0;
    if (slot == GL1_SLOT_COLOR) return 1;
    if (slot == GL1_SLOT_TEXCOORD0 || slot == GL1_SLOT_TEXCOORD0 + 1) return 2 + slot - GL1_SLOT_TEXCOORD0;
    if (slot == GL1_SLOT_NORMAL) return 4;
    if (slot == GL1_SLOT_MATRIX_INDEX) return 5;
    if (slot == GL1_SLOT_WEIGHT) return 6;
    return -1;
}

static bool fixed_repack(GLenum type, int stride, uintptr_t offset)
{
    const unsigned width = type == GL_BYTE || type == GL_UNSIGNED_BYTE ? 1 : type == GL_SHORT ? 2 : 4;
    return type == GL_FIXED || stride > 255 || (stride % width) || (offset % width);
}

static void gl1_set_pointer''')
replace_function(gl1, 'static int gl1_skin', 'return -1;')
replace_function(gl1, 'static void gl1_unskin', 'return;')
read_buffer = '''uint8_t *copy = gl_try_alloc0(len);
    if (!copy) return NULL;
    GLint available = 0;
    glGetBufferParameteriv(target, GL_BUFFER_SIZE, &available);
    if (available < 0 || off > (size_t)available || len > (size_t)available - off ||
        !screenplay_buffer_read(target, off, copy, len)) {
        g_free(copy);
        return NULL;
    }
    return copy;'''
replace_function(gl1, 'static uint8_t *gl1_read_bound', read_buffer)
replace_function(gles, 'static uint8_t *gl2_read_bound', read_buffer)
replace(gles, b'/* ---- OpenGL ES 1.1 */', b'/* ---- OpenGL ES 1.1 */\n#include "gles1_webgl.h"')
replace_function(gles, 'static int gl1_call_1', 'return fixed_call(s, c, fn, a, n);')
# WebGL2 needs VBOs for local vertex arrays and a conversion for GLES1 GL_FIXED.
replace(gles, b'static int gles_draw_arrays', b'#include "gles_webgl_arrays.h"\nstatic int gles_draw_arrays')
replace_function(gles, 'static int gles_draw_arrays', 'return screenplay_draw_arrays(s, c, lo, hi);')
replace(gles, b'if (c->arr[i].enabled && c->arr[i].va) {',
    b'''const Gl1Array *array = &c->arr[i];
        if (array->enabled && (array->va || (c->api == 1 && array->buf &&
            fixed_repack(array->type, array->stride, array->off)))) {''')
replace(gles, b'        size_t ib = (size_t)a[1] * isz;', b'''        if (a[2] != GL_UNSIGNED_BYTE && a[2] != GL_UNSIGNED_SHORT && a[2] != GL_UNSIGNED_INT) {
            if (!c->err) c->err = GL_INVALID_ENUM;
            return;
        }
        const uint64_t bytes = (uint64_t)a[1] * isz;
        if (bytes > (64u << 20)) { if (!c->err) c->err = GL_OUT_OF_MEMORY; return; }
        const size_t ib = bytes;''')
replace(gles, b'        glDrawElements(a[0], a[1], a[2], idx ? (const void *)idx : (const void *)(uintptr_t)a[3]);',
    b'''        if (idx) {
            glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, screenplay_draw_buffer(16));
            glBufferData(GL_ELEMENT_ARRAY_BUFFER, ib, idx, GL_STREAM_DRAW);
        }
        glDrawElements(a[0], a[1], a[2], (const void *)(uintptr_t)(idx ? 0 : a[3]));
        if (idx) glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, 0);''')
gl2 = work / 'hw/syborg_gl2.h'
replace(gl2, b'typedef struct Gl2Share {', b'typedef struct Gl2Share {\n    GHashTable *deleted_programs;')
replace(gl2, b'typedef struct Gl2HostCtx {', b'typedef struct Gl2HostCtx {\n    uint32_t program;')
replace(gl2, b'/* results go to the guest', b'#include "gles_webgl_programs.h"\n\n/* results go to the guest')
replace(gl2, b'        c->sg = g_new0(Gl2Share, 1);',
    b'        c->sg = g_new0(Gl2Share, 1);\n        c->sg->deleted_programs = g_hash_table_new(g_direct_hash, g_direct_equal);')
replace(gl2, b'    g_free(g);', b'    g_hash_table_destroy(g->deleted_programs);\n    g_free(g);')
# Unlike native EGL, closing a logical browser context does not delete its FBOs.
replace(gl2, b'    eglDestroyContext(s->dpy, c->hc);', b'''    GHashTable *framebuffers[] = { c->names[GL2_N_FBO], c->sfbo };
    for (unsigned i = 0; i < G_N_ELEMENTS(framebuffers); i++) {
        if (!framebuffers[i]) continue;
        GHashTableIter each;
        gpointer key, value;
        g_hash_table_iter_init(&each, framebuffers[i]);
        while (g_hash_table_iter_next(&each, &key, &value)) {
            GLuint fbo = GPOINTER_TO_UINT(value);
            glDeleteFramebuffers(1, &fbo);
        }
    }
    const uint32_t previous = c->program;
    c->program = 0;
    screenplay_reap_program(c, previous);
    eglDestroyContext(s->dpy, c->hc);''')
replace(work / 'include/VG/1.1/openvg.h', b'typedef VGuint VGHandle;', b'#include <stdint.h>\ntypedef uintptr_t VGHandle;')

model = tomllib.loads((qembian / 'models/nokia-n8-rm596/model.toml').read_text())
identity = model['gl']['identity']
# Advertise the guest-facing extensions implemented by the WebGL2 adapter.
identity['extensions'] = 'GL_OES_matrix_palette'
(work / 'gl-identity.txt').write_text(''.join(f'{key}={value}\n' for key, value in sorted(identity.items())))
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
