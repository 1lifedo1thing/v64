/* SPDX-License-Identifier: GPL-2.0-or-later */
#include "qemu_shim.h"
#include <emscripten.h>
#include <emscripten/html5_webgl.h>
#include <epoxy/gl.h>
static unsigned screenplay_context_error(void);
static unsigned screenplay_draw_buffer(unsigned slot);

// Current generic attribute values are independent of the enabled arrays.
// Emscripten's FULL_ES3 getter warns for any enabled array, including a VBO.
EM_JS(void, screenplay_current_attribs, (unsigned first, unsigned count, void *out, int integer), {
    const heap = integer ? HEAP32 : HEAPF32;
    let offset = out >>> 2;
    for(let i = 0; i < count; ++i, offset += 4)
    {
        const current = GLctx.getVertexAttrib(first + i, GLctx.CURRENT_VERTEX_ATTRIB);
        if(current) heap.set(current, offset);
    }
});

// Track state set by both GLES front ends, including the fixed-function shim.
static void screenplay_active_texture(GLenum texture);
static void screenplay_vertex_attrib(GLuint index, GLfloat x, GLfloat y, GLfloat z, GLfloat w);
static void screenplay_vertex_attrib_vector(GLuint index, const GLfloat *value, unsigned components);
#define glActiveTexture screenplay_active_texture
#define glVertexAttrib1f(i, x) screenplay_vertex_attrib(i, x, 0, 0, 1)
#define glVertexAttrib2f(i, x, y) screenplay_vertex_attrib(i, x, y, 0, 1)
#define glVertexAttrib3f(i, x, y, z) screenplay_vertex_attrib(i, x, y, z, 1)
#define glVertexAttrib4f screenplay_vertex_attrib
#define glVertexAttrib1fv(i, v) screenplay_vertex_attrib_vector(i, v, 1)
#define glVertexAttrib2fv(i, v) screenplay_vertex_attrib_vector(i, v, 2)
#define glVertexAttrib3fv(i, v) screenplay_vertex_attrib_vector(i, v, 3)
#define glVertexAttrib4fv(i, v) screenplay_vertex_attrib_vector(i, v, 4)
#include "syborg_gl.c"
#undef glActiveTexture
#undef glVertexAttrib1f
#undef glVertexAttrib2f
#undef glVertexAttrib3f
#undef glVertexAttrib4f
#undef glVertexAttrib1fv
#undef glVertexAttrib2fv
#undef glVertexAttrib3fv
#undef glVertexAttrib4fv
#include "egl_state.h"

AddressSpace address_space_memory = { 0 };
AddressSpace gs_user_space = { 1 };
static CPUState cpu;
CPUState *current_cpu = &cpu;
static SyborgGlState renderer;

static EMSCRIPTEN_WEBGL_CONTEXT_HANDLE webgl;
static EGLContext current_context;
static ScreenplayContext *bound_context;

static void screenplay_active_texture(GLenum texture)
{
    unsigned unit = texture - GL_TEXTURE0;
    if (bound_context && unit < context_texture_units) {
        bound_context->texture_units = MAX(bound_context->texture_units, unit + 1);
    }
    glActiveTexture(texture);
}

static void screenplay_vertex_attrib(GLuint index, GLfloat x, GLfloat y, GLfloat z, GLfloat w)
{
    if (bound_context && index < CONTEXT_VERTEX_ATTRIBUTES) {
        GLfloat *value = bound_context->constant_attrib[index];
        value[0] = x;
        value[1] = y;
        value[2] = z;
        value[3] = w;
    }
    glVertexAttrib4f(index, x, y, z, w);
}

static void screenplay_vertex_attrib_vector(GLuint index, const GLfloat *value, unsigned components)
{
    if (!value) return;
    screenplay_vertex_attrib(index, value[0], components >= 2 ? value[1] : 0,
        components >= 3 ? value[2] : 0, components >= 4 ? value[3] : 1);
}

static const GLenum context_errors[] = {
    GL_INVALID_ENUM, GL_INVALID_VALUE, GL_INVALID_OPERATION,
    GL_INVALID_FRAMEBUFFER_OPERATION, GL_OUT_OF_MEMORY,
};

static void save_context_errors(ScreenplayContext *context)
{
    GLenum error;
    while ((error = glGetError()) != GL_NO_ERROR) {
        if (!context) continue;
        for (unsigned i = 0; i < G_N_ELEMENTS(context_errors); ++i) {
            if (context_errors[i] == error) context->errors |= 1u << i;
        }
    }
}

static unsigned screenplay_context_error(void)
{
    if (bound_context && bound_context->errors) {
        for (unsigned i = 0; i < G_N_ELEMENTS(context_errors); ++i) {
            if (!(bound_context->errors & (1u << i))) continue;
            bound_context->errors &= ~(1u << i);
            return context_errors[i];
        }
    }
    return glGetError();
}

static unsigned screenplay_draw_buffer(unsigned slot)
{
    if (!bound_context || slot >= G_N_ELEMENTS(bound_context->draw_buffers)) return 0;
    GLuint *buffer = &bound_context->draw_buffers[slot];
    if (!*buffer) glGenBuffers(1, buffer);
    return *buffer;
}

static int epoxy_has_egl_extension(EGLDisplay display, const char *name) { return 1; }
static EGLDisplay eglGetDisplay(EGLNativeDisplayType device) { return (EGLDisplay)1; }
static EGLDisplay eglGetPlatformDisplayEXT(EGLenum platform, void *device, const EGLint *attrs) { return (EGLDisplay)1; }
static EGLBoolean eglInitialize(EGLDisplay display, EGLint *major, EGLint *minor) { return webgl != 0; }
static EGLBoolean eglBindAPI(EGLenum api) { return api == EGL_OPENGL_ES_API; }
static EGLBoolean eglChooseConfig(EGLDisplay display, const EGLint *attrs, EGLConfig *cfg, EGLint count, EGLint *total)
{
    if(count > 0) *cfg = (EGLConfig)1;
    *total = 1;
    return EGL_TRUE;
}
static EGLBoolean eglGetConfigAttrib(EGLDisplay display, EGLConfig config, EGLint name, EGLint *value)
{
    *value = name == EGL_RENDERABLE_TYPE ? EGL_OPENGL_ES_BIT | EGL_OPENGL_ES2_BIT | EGL_OPENGL_ES3_BIT : 0;
    return EGL_TRUE;
}
static EGLContext eglCreateContext(EGLDisplay display, EGLConfig config, EGLContext share, const EGLint *attrs)
{
    return (EGLContext)context_new();
}
static EGLBoolean eglMakeCurrent(EGLDisplay display, EGLSurface draw, EGLSurface read, EGLContext context)
{
    if (emscripten_webgl_make_context_current(context ? webgl : 0) != EMSCRIPTEN_RESULT_SUCCESS) return EGL_FALSE;
    ScreenplayContext *next = (ScreenplayContext *)context;
    if (next && next != bound_context) {
        if (!context_texture_units) {
            GLint units = 0;
            glGetIntegerv(GL_MAX_COMBINED_TEXTURE_IMAGE_UNITS, &units);
            context_texture_units = MIN(units, CONTEXT_TEXTURE_UNITS);
        }
        save_context_errors(bound_context);
        if (bound_context) context_read(bound_context);
        if (!next->initial_vao) {
            glGenVertexArrays(1, &next->initial_vao);
            next->vao = next->initial_vao;
        }
        context_apply(next, bound_context);
        GLenum error;
        while ((error = glGetError()) != GL_NO_ERROR)
            warn_report("syborg-gl: WebGL context switch error %#x", error);
        bound_context = next;
    }
    current_context = context;
    return EGL_TRUE;
}
static EGLContext eglGetCurrentContext(void) { return current_context; }
static EGLBoolean eglDestroyContext(EGLDisplay display, EGLContext context)
{
    ScreenplayContext *state = (ScreenplayContext *)context;
    if (!state) return EGL_FALSE;
    if (state->initial_vao && !emscripten_is_webgl_context_lost(webgl)) {
        emscripten_webgl_make_context_current(webgl);
        glDeleteVertexArrays(1, &state->initial_vao);
        glDeleteBuffers(G_N_ELEMENTS(state->draw_buffers), state->draw_buffers);
    }
    if (bound_context == state) bound_context = NULL;
    if (current_context == context) current_context = EGL_NO_CONTEXT;
    if (current_context == EGL_NO_CONTEXT) emscripten_webgl_make_context_current(0);
    free(state);
    return EGL_TRUE;
}
static EGLint eglGetError(void) { return EGL_SUCCESS; }
static EGLSurface eglCreateWindowSurface(EGLDisplay dpy, EGLConfig cfg, EGLNativeWindowType win, const EGLint *attrs) { return EGL_NO_SURFACE; }
static EGLBoolean eglDestroySurface(EGLDisplay display, EGLSurface surface) { return EGL_FALSE; }
static EGLBoolean eglQuerySurface(EGLDisplay display, EGLSurface surface, EGLint name, EGLint *value) { return EGL_FALSE; }
static EGLBoolean eglSwapInterval(EGLDisplay display, EGLint interval) { return EGL_FALSE; }
static EGLBoolean eglSwapBuffers(EGLDisplay display, EGLSurface surface) { return EGL_FALSE; }
static EGLBoolean eglTerminate(EGLDisplay display) { return EGL_TRUE; }
static __eglMustCastToProperFunctionPointerType eglGetProcAddress(const char *name) { return NULL; }

EM_JS(int, read_guest, (uint32_t address, void *dst, uint32_t length, int virt), {
    const offset = dst >>> 0;
    const end = offset + (length >>> 0);
    return end <= HEAPU8.length && Module["screenplayRead"](address >>> 0, HEAPU8.subarray(offset, end), !!virt);
});
EM_JS(int, write_guest, (uint32_t address, const void *src, uint32_t length, int virt), {
    const offset = src >>> 0;
    const end = offset + (length >>> 0);
    return end <= HEAPU8.length && Module["screenplayWrite"](address >>> 0, HEAPU8.subarray(offset, end), !!virt);
});
EM_JS(void, send_frame, (uint32_t width, uint32_t height, const void *pixels), {
    const offset = pixels >>> 0;
    const end = offset + 4 * width * height;
    if(width > 0 && width <= 2048 && height > 0 && height <= 2048 && end <= HEAPU8.length)
        Module["screenplayFrame"](width, height, HEAPU8.subarray(offset, end));
});

EM_JS(int, screenplay_buffer_read_js, (GLenum target, size_t offset, void *dest, size_t length), {
    const start = dest >>> 0;
    if(start + (length >>> 0) > HEAPU8.length) return 0;
    GLctx.getBufferSubData(target, offset >>> 0, HEAPU8, start, length >>> 0);
    return 1;
});

static int screenplay_buffer_read(GLenum target, size_t offset, void *dest, size_t length)
{
    return screenplay_buffer_read_js(target, offset, dest, length);
}

MemTxResult address_space_read(AddressSpace *space, hwaddr address, MemTxAttrs attrs, void *dst, hwaddr length)
{
    return address <= UINT32_MAX && length <= UINT32_MAX && read_guest(address, dst, length, space->virt) ? MEMTX_OK : MEMTX_ERROR;
}

MemTxResult address_space_write(AddressSpace *space, hwaddr address, MemTxAttrs attrs, const void *src, hwaddr length)
{
    return address <= UINT32_MAX && length <= UINT32_MAX && write_guest(address, src, length, space->virt) ? MEMTX_OK : MEMTX_ERROR;
}

void qemu_log_mask(int mask, const char *fmt, ...) { }
static void log_message(const char *fmt, va_list args)
{
    vfprintf(stderr, fmt, args);
    fputc('\n', stderr);
}
void warn_report(const char *fmt, ...) { va_list args; va_start(args, fmt); log_message(fmt, args); va_end(args); }
void info_report(const char *fmt, ...) { va_list args; va_start(args, fmt); log_message(fmt, args); va_end(args); }
void error_report(const char *fmt, ...) { va_list args; va_start(args, fmt); log_message(fmt, args); va_end(args); }
void error_setg_shim(Error **errp, const char *fmt, ...) { va_list args; va_start(args, fmt); log_message(fmt, args); va_end(args); }

int64_t get_clock(void) { return (int64_t)(emscripten_get_now() * 1000000); }
int64_t qemu_clock_get_ns(int clock) { return get_clock(); }
int64_t qemu_clock_get_ms(int clock) { return get_clock() / 1000000; }
QEMUTimer *timer_new_ms(int clock, void (*cb)(void *), void *opaque)
{
    QEMUTimer *timer = calloc(1, sizeof(*timer));
    *timer = (QEMUTimer){ .cb = cb, .opaque = opaque };
    return timer;
}
void timer_mod(QEMUTimer *timer, int64_t deadline) { timer->deadline_ms = deadline; }
void timer_del(QEMUTimer *timer) { timer->deadline_ms = 0; }

EMSCRIPTEN_KEEPALIVE int screenplay_init(void)
{
    EmscriptenWebGLContextAttributes attrs;
    emscripten_webgl_init_context_attributes(&attrs);
    attrs.majorVersion = 2;
    attrs.antialias = false;
    attrs.alpha = false;
    webgl = emscripten_webgl_create_context("#canvas", &attrs);
    if(webgl <= 0) return 0;
    setenv("SYBORG_GL_SYNC_READBACK", "1", 1);
    renderer.identity = "/gl-identity.txt";
    renderer.egl_configs = "/egl-configs.txt";
    renderer.gpu_mem_mb = 64;
    syborg_gl_instance_init(OBJECT(&renderer));
    syborg_gl_realize((DeviceState *)&renderer, NULL);
    if(!gl_init(&renderer)) return 0;
    emscripten_webgl_make_context_current(webgl);
    const GLuint programs[] = { renderer.prog, renderer.vgProg, renderer.cpProg };
    int ready = 1;
    for(size_t i = 0; i < G_N_ELEMENTS(programs); i++)
    {
        GLint linked = 0;
        glGetProgramiv(programs[i], GL_LINK_STATUS, &linked);
        ready &= linked != 0;
    }
    emscripten_webgl_make_context_current(0);
    return ready;
}

EMSCRIPTEN_KEEPALIVE uint32_t screenplay_read(uint32_t offset, int user, uint64_t ttbr0)
{
    uint64_t value = 0;
    cpu.env.ttbr0 = ttbr0;
    syborg_gl_read(&renderer, offset, &value, 4, (MemTxAttrs){ .user = user });
    return value;
}

EMSCRIPTEN_KEEPALIVE void screenplay_write(uint32_t offset, uint32_t value, int user, uint64_t ttbr0)
{
    cpu.env.ttbr0 = ttbr0;
    const uint64_t frames = renderer.st_compose;
    syborg_gl_write(&renderer, offset, value, 4, (MemTxAttrs){ .user = user });
    if(frames != renderer.st_compose)
    {
        uint32_t width, height;
        const uint8_t *pixels;
        if(syborg_gl_frame(&width, &height, &pixels))
        {
            send_frame(width, height, pixels);
            syborg_gl_frame_done();
        }
    }
}

EMSCRIPTEN_KEEPALIVE void screenplay_reset(void) { syborg_gl_reset((DeviceState *)&renderer); }

EMSCRIPTEN_KEEPALIVE void screenplay_destroy(void)
{
    if(webgl <= 0) return;
    if(!emscripten_is_webgl_context_lost(webgl)) syborg_gl_reset((DeviceState *)&renderer);
    if(renderer.ctx != EGL_NO_CONTEXT) eglDestroyContext(renderer.dpy, renderer.ctx);
    emscripten_webgl_destroy_context(webgl);
    webgl = 0;
}
