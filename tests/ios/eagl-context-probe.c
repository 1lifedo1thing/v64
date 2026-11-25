// Compiled only into the explicit --check-host-contexts test library. Run
// on a separate iOS thread after dyld/Objective-C finish initializers.
#include "gl-slots.h"

typedef __UINTPTR_TYPE__ word;
extern void *objc_getClass(const char *), *sel_registerName(const char *);
extern void objc_msgSend(void);
extern void *objc_autoreleasePoolPush(void), objc_autoreleasePoolPop(void *);
extern int pthread_create(void **, const void *, void *(*)(void *), void *), pthread_detach(void *);
extern void *dlsym(void *, const char *);
extern int strcmp(const char *, const char *), getpid(void);
extern void syslog(int, const char *, ...);

static void *send(void *obj, const char *name)
{
    return ((void *(*)(void *, void *))objc_msgSend)(obj, sel_registerName(name));
}

static void release_object(void *obj)
{
    if(obj) ((void (*)(void *,void *))objc_msgSend)(obj, sel_registerName("release"));
}

static int bind_context(void *cls, void *ctx)
{
    return ((signed char (*)(void *,void *,void *))objc_msgSend)(cls, sel_registerName("setCurrentContext:"), ctx);
}

#ifdef IOS_OPEN_GLES_13G37
static void check_native_display(void)
{
    int (*get_display)(void **) = dlsym((void *)-2, "IOMobileFramebufferGetMainDisplay");
    int (*get_size)(void *, float *) = dlsym((void *)-2, "IOMobileFramebufferGetDisplaySize");
    extern void CFRelease(void *);
    void *display = 0;
    float size[2] = {0, 0};
    int opened = get_display ? get_display(&display) : -1;
    int sized = !opened && display && get_size ? get_size(display, size) : -1;
    int step = opened || !display ? 1 : sized ? 2 : size[0] != 640 || size[1] != 960 ? 3 : 0;
    syslog(5, "V86 native display pid %d step %d open %x size %x %dx%d",
        getpid(), step, (unsigned)opened, (unsigned)sized, (int)size[0], (int)size[1]);
    if(display) CFRelease(display);
}

static void check_fixed_context(void *cls, const char *(*get_string)(unsigned))
{
    void *fixed = ((void *(*)(void *, void *, unsigned))objc_msgSend)(send(cls, "alloc"), sel_registerName("initWithAPI:"), 1);
    int ok = fixed && get_string && bind_context(cls, fixed) && send(cls, "currentContext") == fixed &&
        (word)send(fixed, "API") == 1;
    const char *renderer = ok ? get_string(0x1f01) : 0;
    ok = renderer && !strcmp(renderer, "v86 GLES (WebGPU)");
#ifdef N90_CHECK_SURFACES
    extern int n94_fixed_pixels(void);
    if(ok) syslog(5, "V86 ES 1.1 framebuffer pid %d step %d", getpid(), n94_fixed_pixels());
#endif
    if(!bind_context(cls, 0) || send(cls, "currentContext")) ok = 0;
    release_object(fixed);
    syslog(5, "V86 ES 1.1 lifecycle pid %d %s", getpid(), ok ? "passed" : "failed");
}
#endif

// Core Animation requests these properties when it creates its renderer.
static void *renderer_context(void *cls, void *group)
{
    void *dict = send(objc_getClass("NSMutableDictionary"), "dictionary");
    void *yes = ((void *(*)(void *,void *,signed char))objc_msgSend)(objc_getClass("NSNumber"),
        sel_registerName("numberWithBool:"), 1);
    const char *keys[] = { "EAGLContextPropertyAccelerated", "EAGLContextPropertyClientRetainRelease", "EAGLContextPropertySharegroup" };
    void *values[] = { yes, yes, group };
    for(unsigned i = 0; i < 3; i++)
    {
        void *key = ((void *(*)(void *,void *,const char *))objc_msgSend)(objc_getClass("NSString"),
            sel_registerName("stringWithUTF8String:"), keys[i]);
        ((void (*)(void *,void *,void *,void *))objc_msgSend)(dict, sel_registerName("setObject:forKey:"), values[i], key);
    }
    return ((void *(*)(void *,void *,unsigned,void *))objc_msgSend)(send(cls, "alloc"),
        sel_registerName("initWithAPI:properties:"), 2, dict);
}

static void *exercise(void *unused)
{
    void *pool = objc_autoreleasePoolPush();
    void *cls = objc_getClass("EAGLContext");
    void *first = ((void *(*)(void *,void *,unsigned))objc_msgSend)(send(cls, "alloc"), sel_registerName("initWithAPI:"), 2);
    void *group = first ? send(first, "sharegroup") : 0;
    void *second = group ? ((void *(*)(void *,void *,unsigned,void *))objc_msgSend)(send(cls, "alloc"),
        sel_registerName("initWithAPI:sharegroup:"), 2, group) : 0;
    const char *(*get_string)(unsigned) = dlsym((void *)-2, "glGetString");
    unsigned (*create_shader)(unsigned) = dlsym((void *)-2, "glCreateShader");
    unsigned char (*is_shader)(unsigned) = dlsym((void *)-2, "glIsShader");
    void (*delete_shader)(unsigned) = dlsym((void *)-2, "glDeleteShader");
    void *third = group ? renderer_context(cls, group) : 0;
    unsigned shader = 0;
    int ok = create_shader && is_shader && delete_shader && first && second && third && first != second && first != third && second != third &&
        send(second, "sharegroup") == group && send(third, "sharegroup") == group && get_string;
    if(!ok) syslog(5, "V86 EAGL setup pid %d first %p second %p renderer %p group %p",
        getpid(), first, second, third, group);
    void *both[] = { first, second, third, first };
    for(int i = 0; ok && i < 4; i++)
    {
        ok = bind_context(cls, both[i]) && send(cls, "currentContext") == both[i] &&
            (word)send(both[i], "API") == 2;
        if(!ok) { syslog(5, "V86 EAGL binding pid %d context index %d", getpid(), i); break; }
        const char *renderer = get_string(0x1f01);
        ok = renderer && !strcmp(renderer, "v86 GLES (WebGPU)") && get_string(0x1f01) == renderer;
        if(!ok) { syslog(5, "V86 EAGL renderer query pid %d context index %d", getpid(), i); break; }
        if(i == 0) { shader = create_shader(0x8b31); ok = shader != 0; }
        else if(i == 3) { delete_shader(shader); ok = !is_shader(shader); }
        else ok = is_shader(shader);
        if(!ok) syslog(5, "V86 EAGL shared object pid %d context index %d shader %u", getpid(), i, shader);
    }
#ifdef N90_CHECK_SURFACES
    extern int n90_surface_pixels(void *, void *, void *);
    int surface_step = ok ? n90_surface_pixels(cls, first, second) : -1;
    syslog(5, "V86 IOSurface pixels pid %d step %d", getpid(), surface_step);
#endif
#ifdef N90_CHECK_WINDOW
    extern int n90_window_pixels(void *, int);
    int window_step = surface_step ? -1 : n90_window_pixels(first, 0);
    syslog(5, "V86 native window pid %d step %d", getpid(), window_step);
    int layer_step = window_step ? -1 : n90_window_pixels(first, 1);
    syslog(5, "V86 CAEAGLLayer pid %d step %d", getpid(), layer_step);
#endif
    if(!bind_context(cls, 0) || send(cls, "currentContext")) ok = 0;
    release_object(third);
    release_object(second);
    release_object(first);
#ifdef IOS_OPEN_GLES_13G37
    check_fixed_context(cls, get_string);
    check_native_display();
#endif
    objc_autoreleasePoolPop(pool);
    syslog(5, "V86 GLI lifecycle and shared shader pid %d %s", getpid(), ok ? "passed" : "failed");
    return 0;
}

void n90_check_contexts(void)
{
    void *thread;
    if(!pthread_create(&thread, 0, exercise, 0)) pthread_detach(thread);
}
