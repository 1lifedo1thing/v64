// EAGL owns its Objective-C objects and the thread-local dispatch state.
// The build-specific provider fills the dispatch entries used by that state.
#include "gles-transport.h"
#include "gles-driver.h"
#include "gl-scalar.h"

typedef __SIZE_TYPE__ usize;
typedef void (*fn)(void);
extern void *calloc(usize, usize), *malloc(usize);
extern void free(void *);
extern int strcmp(const char *, const char *), memcmp(const void *, const void *, usize);
extern void *memcpy(void *, const void *, usize), *memset(void *, int, usize);
extern void *objc_getClass(const char *), *sel_registerName(const char *);
extern void *class_getInstanceMethod(void *, void *), *class_getInstanceVariable(void *, const char *);
extern long ivar_getOffset(void *);
extern fn method_getImplementation(void *), method_setImplementation(void *, fn);
extern int getpid(void);
extern void syslog(int, const char *, ...);
struct image_info { const char *file; void *base; const char *symbol; void *address; };
extern int dladdr(const void *, struct image_info *);
extern void *dlsym(void *, const char *);
extern void *dlopen(const char *, int);
extern void OSSpinLockLock(volatile int *), OSSpinLockUnlock(volatile int *);

#define N90_ATTRIBS 16
#define N90_TEXTURE_UNITS 32
struct client_attrib {
    const void *data;
    unsigned type;
    int size, stride;
    unsigned char normalized, enabled, client;
};

struct buffer_mapping {
    struct buffer_mapping *next;
    unsigned name, size, access;
    unsigned char bytes[];
};

struct context {
    struct n90_driver driver;    // also the opaque argument of public GL calls
    struct context *next;
    struct group *group;
    unsigned handle, error, api;
    unsigned framebuffer, frame_dirty;
    unsigned active_texture, texture_limit, textures[N90_TEXTURE_UNITS];
    unsigned unpack_row_bytes, client_storage;
    char *strings[5];
    struct client_attrib attribs[N90_ATTRIBS];
    unsigned client_texture;
    struct client_attrib fixed_arrays[4 + N90_TEXTURE_UNITS];
};
struct group {
    struct group *next;
    struct binding *bindings;
    struct buffer_mapping *mapped_buffers;
    struct debug_label *labels;
    unsigned connection, handle, api;
    unsigned surface_textures;
};
static struct context *contexts;
static struct group *groups;
static volatile int lock;
static long group_offset, context_offset;
static fn original[18], *slots;
#ifdef IOS_OPEN_GLES_13G37
static unsigned diagnostic_errors, diagnostic_surfaces, diagnostic_missing_count, diagnostic_missing[8];
static int diagnostic_report(unsigned *count)
{
    OSSpinLockLock(&lock);
    int report = *count < 8;
    if(report) (*count)++;
    OSSpinLockUnlock(&lock);
    return report;
}
#endif
typedef void (*load_method)(void *, void *, const unsigned *, signed char);
typedef void (*dispose_method)(void *, void *);
static load_method original_load;
static dispose_method original_dispose;
typedef signed char (*present_method)(void *, void *, unsigned);
static present_method original_present;
static const char *const symbols[] = {
    "gliChoosePixelFormat", "gliDestroyPixelFormat", "gliQueryRendererInfo", "gliDestroyRendererInfo",
    "gliCreateContext", "gliCreateContextWithShared", "gliDestroyContext", "gliAttachDrawable",
    "gliAttachDrawableWithOptions", "gliSetInteger", "gliGetInteger", "gliGetAttribute", "gliSetAttribute",
    "gliCopyAttributes", "gliGetVersion", "gliBindViewES", "gliPresentViewES",
};

static int create_handle(unsigned *connection, unsigned *handle, unsigned share, unsigned api)
{
    int c = gles_open();
    if(c < 0) return 0;
    if(!SEND(c, rc_rcCreateContext, 3, share, api) || !gles_read(c, handle, 4) || !*handle)
    {
        gles_call(5, 0, 0, c);
        return 0;
    }
    *connection = c;
    return 1;
}

static void close_handle(unsigned connection, unsigned handle)
{
    SEND(connection, rc_rcDestroyContext, handle);
    gles_call(5, 0, 0, connection);
}

static unsigned invalid_operation(struct context *ctx)
{
    if(!ctx->error) ctx->error = 0x502;
#ifdef IOS_OPEN_GLES_13G37
    unsigned caller = (unsigned)__builtin_return_address(0), i;
    int report = 0;
    OSSpinLockLock(&lock);
    for(i = 0; i < diagnostic_missing_count && diagnostic_missing[i] != caller; i++) {}
    if(i == diagnostic_missing_count && i < 8)
    { diagnostic_missing[diagnostic_missing_count++] = caller; report = 1; }
    OSSpinLockUnlock(&lock);
    if(report) syslog(5, "V86 GLI unsupported native entry api=%u caller=%p", ctx->api, (void *)caller);
#endif
    return 0;
}

static void release_buffer_mapping(struct group *, unsigned);
static void delete_debug_label(struct context *, unsigned, unsigned);
#include "gli-surface.h"
#include "gli-draw.h"
#include "gli-texture.h"
#include "gli-query.h"
#include "gli-uniform.h"
#include "gli-fixed.h"
#include "gli-debug.h"

static unsigned get_error(struct context *ctx)
{
    unsigned error = ctx->error;
#ifdef IOS_OPEN_GLES_13G37
    const int transport_ok = ctx->driver.ok;
#endif
    ctx->error = 0;
    if(!ctx->driver.ok) { ctx->driver.ok = 1; if(!error) error = 0x502; }
    if(!error && (!SEND(ctx->driver.connection, gles2_glGetError) || !gles_read(ctx->driver.connection, &error, 4))) return 0x502;
#ifdef IOS_OPEN_GLES_13G37
    if(error && diagnostic_report(&diagnostic_errors))
        syslog(5, "V86 GLI error api=%u code=0x%x transport=%d framebuffer=%u", ctx->api, error, transport_ok, ctx->framebuffer);
#endif
    return error;
}

static const char *get_string(struct context *ctx, unsigned name)
{
    if(ctx->api == 1 && name == 0x8b8c) { draw_error(ctx,0x500);return 0; }
    unsigned i = name - 0x1f00;
    if(name == 0x8b8c) i = 4;
    if(i >= 5) { if(!ctx->error) ctx->error = 0x500; return 0; }
    if(ctx->strings[i]) return ctx->strings[i];
    int size = 0, count = 0;
    unsigned conn = ctx->driver.connection;
    if(!SEND(conn, rc_rcGetGLString, name, 0, 0) || !gles_read(conn, &size, 4) || size >= 0 || size < -65536) return 0;
    size = -size;
    static const char map_extension[] = " GL_OES_mapbuffer";
    char *text = malloc(size + (name == 0x1f03 ? sizeof(map_extension) : 0));
    if(!text) { if(!ctx->error) ctx->error = 0x505; return 0; }
    if(!SEND(conn, rc_rcGetGLString, name, size, size) || !gles_read(conn, text, size) ||
        !gles_read(conn, &count, 4) || count != size || text[size - 1])
    {
        free(text);
        return 0;
    }
    if(name == 0x1f03)
    {
        native_extensions(text);
        memcpy(text + fragment_size(text, -1, size), map_extension, sizeof(map_extension));
    }
    return ctx->strings[i] = text;
}

// GLEngine's public glDeleteShader and glDeleteProgram are identical
// wrappers on 10B329. Both types share one host name space.
static void delete_object(struct context *ctx, unsigned name)
{
    if(!name) return;
    if(driver_glIsShader(&ctx->driver, name))
    {
        ctx->driver.ok &= SEND(ctx->driver.connection, gles2_glDeleteShader, name);
        if(!driver_glIsShader(&ctx->driver, name)) delete_debug_label(ctx, 0x8b48, name);
    }
    else if(driver_glIsProgram(&ctx->driver, name))
    {
        ctx->driver.ok &= SEND(ctx->driver.connection, gles2_glDeleteProgram, name);
        if(!driver_glIsProgram(&ctx->driver, name)) delete_debug_label(ctx, 0x8b40, name);
    }
    else if(!ctx->error) ctx->error = 0x501;
}

typedef int (*create_fn)(void **, const void *, struct group *, driver_word *, driver_word *, const void *);
static struct group *registered_group(struct group *group)
{
    OSSpinLockLock(&lock);
    struct group *g = groups;
    while(g && g != group) g = g->next;
    OSSpinLockUnlock(&lock);
    return g;
}

static int create_host_context(void **out, struct group *g, driver_word *primary, unsigned entries)
{
    struct context *ctx = calloc(1, sizeof(*ctx));
    if(!ctx) return 1;
    if(!create_handle(&ctx->driver.connection, &ctx->handle, g->handle, g->api)) { free(ctx); return 1; }
    unsigned ok = 0;
    if(!SEND(ctx->driver.connection, rc_rcMakeCurrent, ctx->handle, 0, 0) ||
        !gles_read(ctx->driver.connection, &ok, 4) || !ok)
    {
        close_handle(ctx->driver.connection, ctx->handle);
        free(ctx);
        return 1;
    }
    ctx->group = g;
    ctx->api = g->api;
    ctx->driver.ok = 1;
    int texture_limit = 0;
    if(!integer_value(ctx, ctx->api == 1 ? 0x84e2 : 0x8b4d, &texture_limit) || texture_limit < 1 || texture_limit > N90_TEXTURE_UNITS)
    { close_handle(ctx->driver.connection, ctx->handle); free(ctx); return 1; }
    ctx->texture_limit = texture_limit;
    // GLI receives pointers to the function arrays; OpenGLES public
    // wrappers index from the start of the enclosing EAGL private state.
    for(unsigned i = 0; i < entries; i++) primary[i] = (driver_word)invalid_operation;
    install_frame_functions(primary);
    install_scalar_functions(primary);
    install_surface_functions(primary);
    install_draw_functions(primary);
    install_texture_functions(primary);
    install_query_functions(primary);
    install_uniform_functions(primary);
    install_debug_functions(primary);
    if(ctx->api == 1) { install_fixed_scalar_functions(primary); install_fixed_functions(primary); }
    primary[N90_glDeleteShader - 5] = (driver_word)delete_object;
    primary[N90_glGetError - 5] = (driver_word)get_error;
    primary[N90_glGetString - 5] = (driver_word)get_string;
    OSSpinLockLock(&lock);
    ctx->next = contexts;
    contexts = ctx;
    OSSpinLockUnlock(&lock);
    *out = ctx;
    syslog(5, "V86 GLI created pid %d context %u share %u", getpid(), ctx->handle, g->handle);
    return 0;
}

static int create_context(void **out, const void *format, struct group *group, driver_word *primary, driver_word *alternate, const void *opts)
{
    struct group *g = registered_group(group);
    if(!g) return ((create_fn)original[6])(out, format, group, primary, alternate, opts);
    if(create_host_context(out, g, primary, 914)) return 1;
    memcpy(alternate, primary, 914 * sizeof(driver_word));
    return 0;
}

static int destroy_context(struct context *ctx)
{
    OSSpinLockLock(&lock);
    struct context **p = &contexts;
    while(*p && *p != ctx) p = &(*p)->next;
    if(*p) *p = ctx->next;
    free_debug_labels(ctx->group, ctx);
    OSSpinLockUnlock(&lock);
    close_handle(ctx->driver.connection, ctx->handle);
    for(int i = 0; i < 5; i++) free(ctx->strings[i]);
    free(ctx);
    return 0;
}

static int unavailable(void) { return 1; }


static signed char present(void *obj, void *sel, unsigned target)
{
    struct context *ctx = host_context(obj);
    if(ctx) return target == 0x8d41 && present_view(ctx);
    return original_present(obj, sel, target);
}
fn n90_gli_target(unsigned slot, void *const *args)
{
    OSSpinLockLock(&lock);
    fn target = original[slot];
    for(struct context *c = contexts; c; c = c->next)
    {
        if(args[0] == c || args[1] == c || args[2] == c || args[3] == c)
        {
            if(slot == 7 && args[0] == c) target = (fn)destroy_context;
            else if(slot == 16 && args[0] == c) target = (fn)bind_view;
            else if(slot == 17 && args[0] == c) target = (fn)present_view;
            else target = (fn)unavailable;
            break;
        }
    }
    OSSpinLockUnlock(&lock);
    return target;
}

extern void n90_gli_5(void), n90_gli_7(void), n90_gli_8(void), n90_gli_9(void), n90_gli_10(void),
    n90_gli_11(void), n90_gli_12(void), n90_gli_13(void), n90_gli_14(void), n90_gli_16(void), n90_gli_17(void);
static fn const gates[18] = { 0, 0, 0, 0, 0, n90_gli_5, (fn)create_context, n90_gli_7, n90_gli_8,
    n90_gli_9, n90_gli_10, n90_gli_11, n90_gli_12, n90_gli_13, n90_gli_14, 0, n90_gli_16, n90_gli_17 };

static int route_provider(void)
{
    // Native plugin enumeration closes GLEngine when the physical GPU is
    // absent. Resolve this supported build's engine directly, retaining it
    // while our dispatch gates refer to its original exports.
    static void *engine;
    if(!engine)
    {
        engine = dlopen("/System/Library/Frameworks/OpenGLES.framework/GLEngine.bundle/GLEngine", 1);
        if(!engine) return 0;
    }
    fn resolved[18];
    for(unsigned i = 1; i < 18; i++)
    {
        resolved[i] = (fn)dlsym(engine, symbols[i-1]);
        if(!resolved[i]) return 0;
    }
    int ok = 1;
    OSSpinLockLock(&lock);
    for(unsigned i = 1; i < 18; i++)
        if(slots[i] && slots[i] != resolved[i] && !(gates[i] && slots[i] == gates[i] && original[i] == resolved[i])) ok = 0;
    if(ok)
    {
        slots[0] = (fn)engine;
        for(unsigned i = 1; i < 18; i++)
        {
            original[i] = resolved[i];
            slots[i] = gates[i] ? gates[i] : resolved[i];
        }
    }
    OSSpinLockUnlock(&lock);
    return ok;
}

static unsigned *group_state(void *obj) { return *(unsigned **)((char *)obj + group_offset); }
static struct group *create_group(unsigned api)
{
    struct group *g = calloc(1, sizeof(*g));
    if(!g) return 0;
    g->api = api;
    if(!create_handle(&g->connection, &g->handle, 0, api)) { free(g); return 0; }
    OSSpinLockLock(&lock);
    g->next = groups;
    groups = g;
    OSSpinLockUnlock(&lock);
    return g;
}

static void load_group(void *obj, void *sel, const unsigned *format, signed char compute)
{
    unsigned *state = group_state(obj);
    if(!state || (state[0] != 1 && state[0] != 2) || compute || !route_provider())
    {
        original_load(obj, sel, format, compute);
        return;
    }
    struct group *g = create_group(state[0]);
    if(!g) return;
    memcpy(state + 3, format, 52);
    state[3] = 0;
    state[16] = (unsigned)g;
    state[1] = 1;
}

static void dispose_group_state(unsigned *state, unsigned shared_offset)
{
    struct group *g = 0;
    if(state)
    {
        OSSpinLockLock(&lock);
        struct group **p = &groups;
        while(*p && (unsigned)*p != state[shared_offset]) p = &(*p)->next;
        if(*p) { g = *p; *p = g->next; state[shared_offset] = 0; }
        OSSpinLockUnlock(&lock);
    }
    if(g)
    {
        while(g->bindings)
        {
            struct binding *b = g->bindings;
            g->bindings = b->next;
            release_binding(b);
        }
        while(g->mapped_buffers) release_buffer_mapping(g, g->mapped_buffers->name);
        free_debug_labels(g, 0);
        close_handle(g->connection, g->handle);
        free(g);
    }
}

static void dispose_group(void *obj, void *sel)
{
    dispose_group_state(group_state(obj), 16);
    original_dispose(obj, sel);
}

#ifdef IOS_OPEN_GLES_13G37
#include "gli-context-ios9.h"
#else
#include "gli-context-ios6.h"
#endif

int n90_install_contexts(void)
{
    void *cls = objc_getClass("EAGLSharegroup");
    void *load = class_getInstanceMethod(cls, sel_registerName("loadGLIPlugin:sharedWithCompute:"));
    void *dispose = class_getInstanceMethod(cls, sel_registerName("dealloc"));
    void *ivar = class_getInstanceVariable(cls, "_private");
    void *eagl = objc_getClass("EAGLContext");
    void *present_sel = class_getInstanceMethod(eagl, sel_registerName("presentRenderbuffer:"));
    void *ctx_ivar = class_getInstanceVariable(eagl, "_private");
    void *surface_sel = class_getInstanceMethod(eagl, sel_registerName(
        "texImageIOSurface:target:internalFormat:width:height:format:type:plane:invert:"));
    struct image_info info;
    if(!load || !dispose || !ivar || !present_sel || !surface_sel || !ctx_ivar || !dladdr((void *)method_getImplementation(load), &info)) return 0;
    const unsigned *hdr = info.base;
    if(hdr[0] != 0xfeedface || hdr[1] != 12) return 0;
    const unsigned *cmd = hdr + 7;
    unsigned unslid = 0, table = 0;
    int uuid_matches = 0;
#ifdef IOS_OPEN_GLES_13G37
    const unsigned char uuid[16] = {0x7c,0xe3,0xef,0x00,0x50,0x4a,0x3a,0xf8,0xad,0x99,0x35,0xaa,0xa4,0xce,0x92,0x21};
    const char *data_segment = "__DATA_DIRTY";
    const unsigned table_bytes = 80;
#else
    const unsigned char uuid[16] = {0xf2,0xed,0xe6,0xb2,0x06,0xf3,0x36,0xde,0x82,0xcc,0x38,0x61,0x96,0x92,0xe7,0x62};
    const char *data_segment = "__DATA";
    const unsigned table_bytes = 76;
#endif
    for(unsigned i = 0; i < hdr[4]; i++)
    {
        if(cmd[0] == 0x1b && cmd[1] == 24) uuid_matches = !memcmp(cmd + 2, uuid, 16);
        if(cmd[0] == 1 && !strcmp((const char *)(cmd + 2), "__TEXT")) unslid = cmd[6];
        if(cmd[0] == 1 && !strcmp((const char *)(cmd + 2), data_segment))
            for(unsigned j = 0; j < cmd[12]; j++)
            {
                const unsigned *sect = cmd + 14 + j * 17;
                if(!strcmp((const char *)sect, "__common") && sect[9] == table_bytes) table = sect[8];
            }
        cmd += cmd[1] / 4;
    }
    if(!uuid_matches || !unslid || !table) return 0;
    slots = (fn *)((unsigned)hdr + table - unslid);
    group_offset = ivar_getOffset(ivar);
    context_offset = ivar_getOffset(ctx_ivar);
#ifdef IOS_OPEN_GLES_13G37
    if(!install_ios9_provider(cls, dispose, hdr, unslid)) return 0;
#else
    if(!install_ios6_provider(cls, hdr, unslid)) return 0;
    original_dispose = (dispose_method)method_setImplementation(dispose, (fn)dispose_group);
    original_load = (load_method)method_setImplementation(load, (fn)load_group);
#endif
    native_surface = (surface_method)method_setImplementation(surface_sel, (fn)attach_surface);
    original_present = (present_method)method_setImplementation(present_sel, (fn)present);
    install_swap_layer();
    return 1;
}
