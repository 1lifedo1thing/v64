// iOS 9 exposes installation through Launch Services in MobileCoreServices.
// The guest still submits the archive to installd and checks the registered executable.
static void *workspace, *application_proxy;

static int ios9_load_installer(void)
{
    // This build's MobileCoreServices has no Foundation dependency. The
    // installer sends NSString messages to constant CoreFoundation strings.
    if(!dlopen("/System/Library/Frameworks/Foundation.framework/Foundation", 1)) return 0;
    if(!dlopen("/System/Library/Frameworks/MobileCoreServices.framework/MobileCoreServices", 1)) return 0;
    void *pool = objc_autoreleasePoolPush();
    workspace = send0(objc_getClass("LSApplicationWorkspace"), "defaultWorkspace");
    application_proxy = objc_getClass("LSApplicationProxy");
    objc_autoreleasePoolPop(pool);
    return workspace && application_proxy;
}

static int ios9_install(const char *filename, void (*callback)(CFDictionaryRef))
{
    void *pool = objc_autoreleasePoolPush(), *error = 0;
    CFStringRef path = string(filename);
    void *url = CFURLCreateWithFileSystemPath(0, path, 0, 0);
    CFMutableDictionaryRef options = user_options();
    signed char ok = url && ((signed char (*)(void *, void *, void *, void *, void **))objc_msgSend)
        (workspace, sel_registerName("installApplication:withOptions:error:"), url, options, &error);
    if(!ok && callback)
    {
        char domain[64] = "", description[160] = "", message[256];
        const char *fallback = "The native iOS installer rejected the IPA";
        CFStringRef underlying_key = string("NSUnderlyingError"), key = string("Error");
        void *cause = error;
        for(unsigned depth = 0; cause && depth < 4; depth++)
        {
            void *underlying = send1(send0(cause, "userInfo"), "objectForKey:", (void *)underlying_key);
            if(!underlying || underlying == cause) break;
            cause = underlying;
        }
        if(cause)
        {
            CFStringRef name = send0(cause, "domain"), detail = send0(cause, "localizedDescription");
            long code = ((long (*)(void *, void *))objc_msgSend)(cause, sel_registerName("code"));
            int named = name && CFStringGetCString(name, domain, sizeof(domain), UTF8);
            int described = detail && CFStringGetCString(detail, description, sizeof(description), UTF8);
            snprintf(message, sizeof(message), "%s 0x%08lx: %s", named ? domain : "LaunchServices",
                (unsigned long)code, described ? description : fallback);
        }
        else snprintf(message, sizeof(message), "%s", fallback);
        CFStringRef report = string(message);
        CFMutableDictionaryRef status = CFDictionaryCreateMutable(0, 0, kCFTypeDictionaryKeyCallBacks, kCFTypeDictionaryValueCallBacks);
        CFDictionarySetValue(status, key, report);
        callback(status);
        CFRelease(status);
        CFRelease(report);
        CFRelease(key);
        CFRelease(underlying_key);
    }
    if(url) CFRelease(url);
    CFRelease(options);
    CFRelease(path);
    objc_autoreleasePoolPop(pool);
    return ok ? 0 : 1;
}

static int ios9_lookup(const char *bundle, struct app_identity *identity)
{
    void *pool = objc_autoreleasePoolPush();
    CFStringRef id = string(bundle);
    void *proxy = send1(application_proxy, "applicationProxyForIdentifier:", (void *)id);
    int ok = 0;
    if(proxy && ((signed char (*)(void *, void *))objc_msgSend)(proxy, sel_registerName("isInstalled")))
    {
        CFStringRef version = send0(proxy, "shortVersionString");
        if(!version) version = send0(proxy, "bundleVersion");
        if(version) CFStringGetCString(version, identity->version, sizeof(identity->version), UTF8);
        void *url = send0(proxy, "bundleURL"), *app = url ? CFBundleCreate(0, url) : 0;
        void *binary = app ? CFBundleCopyExecutableURL(app) : 0;
        if(binary && CFURLGetFileSystemRepresentation(binary, 1, (unsigned char *)identity->executable, sizeof(identity->executable)))
            ok = app_code_hash(identity->executable, identity->cdhash);
        if(binary) CFRelease(binary);
        if(app) CFRelease(app);
    }
    CFRelease(id);
    objc_autoreleasePoolPop(pool);
    return ok;
}
