// 10B329 enumerates a physical GPU before invoking loadGLIPlugin:. Create
// the provider's sharegroup without that device-dependent enumeration.
// Native EAGL still owns context storage, dispatch TLS and ObjC lifetimes.
extern void *class_getSuperclass(void *), *objc_msgSend(void *, void *, ...);
extern int pthread_once(void *, void (*)(void));
struct objc_super_10b329 { void *receiver, *superclass; };
extern void *objc_msgSendSuper(struct objc_super_10b329 *, void *);
static void *ios6_superclass, *ios6_init, *ios6_release;
typedef void *(*group_init_ios6)(void *, void *, unsigned, signed char);
static group_init_ios6 native_group_init_ios6;

static void *init_group_ios6(void *obj, void *sel, unsigned api, signed char compute)
{
    if(compute || (api != 1 && api != 2)) return native_group_init_ios6(obj, sel, api, compute);
    struct objc_super_10b329 parent = {obj, ios6_superclass};
    obj = objc_msgSendSuper(&parent, ios6_init);
    if(!obj) return 0;
    unsigned *state = calloc(17, sizeof(*state));
    struct group *g = state && route_provider() ? create_group(api) : 0;
    if(!g)
    {
        free(state);objc_msgSend(obj, ios6_release);return 0;
    }
    // Byte 8 means a reference to native physical-plugin enumeration. Our
    // initializer never acquired one; leave it clear for native dealloc.
    state[0] = api;state[1] = 1;state[16] = (unsigned)g;
    *(unsigned **)((char *)obj + group_offset) = state;
    return obj;
}

static int install_ios6_provider(void *cls, const unsigned *image, unsigned unslid)
{
    void *init = class_getInstanceMethod(cls, sel_registerName("initWithAPI:sharedWithCompute:"));
    ios6_superclass = class_getSuperclass(cls);
    if(!init || !ios6_superclass) return 0;
    // Verified OpenGLES UUID f2ede6b206f336de82cc38619692e762.
    // Its original once routine initializes the mutex and dispatch TLS key.
    // Use image/section-relative locations: the same UUID can be placed at
    // different addresses in the N90 and N94 shared caches.
    (void)unslid;
    if(pthread_once((char *)slots - 0x50, (void (*)(void))((char *)image + 0x5AF1))) return 0;
    ios6_init = sel_registerName("init");ios6_release = sel_registerName("release");
    native_group_init_ios6 = (group_init_ios6)method_setImplementation(init, (fn)init_group_ios6);
    return 1;
}
