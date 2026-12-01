// OpenGLES 13G37 uses libGFXShared for sharegroups and passes a larger
// dispatch table to the provider. Keep the framework's context, drawable
// and TLS methods and supply the provider for the two APIs on N94.
enum { N94_DISPATCH_WORDS = 0x102c / sizeof(driver_word) };
_Static_assert(N90_GL_TABLE_WORDS <= 5 + N94_DISPATCH_WORDS, "13G37 dispatch exceeds native context storage");

extern void *class_getSuperclass(void *), *objc_msgSend(void *, void *, ...);
extern int pthread_once(void *, void (*)(void));
struct objc_super_13g37 { void *receiver, *superclass; };
extern void *objc_msgSendSuper(struct objc_super_13g37 *, void *);

static void *ios9_group_superclass, *ios9_init, *ios9_release;

static void *init_group_ios9(void *obj, void *sel, unsigned api, signed char compute)
{
    if(compute || (api != 1 && api != 2))
    {
        objc_msgSend(obj, ios9_release);
        return 0;
    }
    struct objc_super_13g37 parent = { obj, ios9_group_superclass };
    obj = objc_msgSendSuper(&parent, ios9_init);
    if(!obj) return 0;

    unsigned *state = calloc(5, sizeof(*state));
    struct group *g = state ? create_group(api) : 0;
    if(!g)
    {
        free(state);
        objc_msgSend(obj, ios9_release);
        return 0;
    }
    state[0] = api;
    state[1] = 1;
    state[4] = (unsigned)g;
    *(unsigned **)((char *)obj + group_offset) = state;
    return obj;
}

static void dispose_group_ios9(void *obj, void *sel)
{
    dispose_group_state(group_state(obj), 4);
    original_dispose(obj, sel);
}

static int create_context_ios9(void **out, const void *format, struct group *group,
    driver_word *primary, driver_word *original_functions, const void *opts)
{
    struct group *g = registered_group(group);
    // The alternate slots are initialized by native EAGL on first override.
    return g ? create_host_context(out, g, primary, N94_DISPATCH_WORDS) : 1;
}

static int bind_view_ios9(struct context *ctx, struct native_window *window, unsigned retained,
    unsigned flags, unsigned format)
{
    return bind_view(ctx, window, retained, format);
}

static int install_ios9_provider(void *group_class, void *dispose, const unsigned *image, unsigned unslid)
{
    void *init = class_getInstanceMethod(group_class, sel_registerName("initWithAPI:sharedWithCompute:"));
    ios9_group_superclass = class_getSuperclass(group_class);
    if(!init || !ios9_group_superclass || slots[0] || slots[6] || slots[7] || slots[17]) return 0;

    // The native group initializer normally runs this once before opening
    // a device. It initializes the mutex and creates the second TLS key
    // that +setCurrentContext: writes after the reserved dispatch slot.
    const unsigned slide = (unsigned)image - unslid;
    void *once = (void *)(slide + 0x371819D0u);
    void (*init_thread_keys)(void) = (void (*)(void))(slide + 0x2268BA9Du);
    if(pthread_once(once, init_thread_keys)) return 0;

    ios9_init = sel_registerName("init");
    ios9_release = sel_registerName("release");
    // These GLI entry positions are loaded by the 13G37 EAGLContext methods.
    slots[6] = (fn)create_context_ios9;
    slots[7] = (fn)destroy_context;
    slots[10] = (fn)unavailable;
    slots[17] = (fn)bind_view_ios9;
    slots[18] = (fn)present_view;
    original_dispose = (dispose_method)method_setImplementation(dispose, (fn)dispose_group_ios9);
    method_setImplementation(init, (fn)init_group_ios9);
    return 1;
}
