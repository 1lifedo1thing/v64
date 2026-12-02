/* SPDX-License-Identifier: GPL-2.0-or-later */
#include <EGL/egl.h>
#include <EGL/eglext.h>

/* The browser supplies a WebGL2 context for the device's offscreen targets. */
#define eglInitialize screenplay_initialize
#define eglChooseConfig screenplay_choose_config
#define eglBindAPI screenplay_bind_api
#define eglCreateContext screenplay_create_context
#define eglMakeCurrent screenplay_make_current
#define eglGetCurrentContext screenplay_current_context
#define eglDestroyContext screenplay_destroy_context
#define eglGetPlatformDisplayEXT screenplay_platform_display
#define eglGetDisplay screenplay_display
#define eglGetConfigAttrib screenplay_config_attrib
#define eglGetError screenplay_egl_error
#define eglCreateWindowSurface screenplay_window_surface
#define eglDestroySurface screenplay_destroy_surface
#define eglQuerySurface screenplay_query_surface
#define eglSwapInterval screenplay_swap_interval
#define eglSwapBuffers screenplay_swap_buffers
#define eglTerminate screenplay_terminate
#define eglGetProcAddress screenplay_proc_address

static int epoxy_has_egl_extension(EGLDisplay, const char *);
static EGLBoolean eglInitialize(EGLDisplay, EGLint *, EGLint *);
static EGLBoolean eglChooseConfig(EGLDisplay, const EGLint *, EGLConfig *, EGLint, EGLint *);
static EGLBoolean eglBindAPI(EGLenum);
static EGLContext eglCreateContext(EGLDisplay, EGLConfig, EGLContext, const EGLint *);
static EGLBoolean eglMakeCurrent(EGLDisplay, EGLSurface, EGLSurface, EGLContext);
static EGLContext eglGetCurrentContext(void);
static EGLBoolean eglDestroyContext(EGLDisplay, EGLContext);
static EGLDisplay eglGetPlatformDisplayEXT(EGLenum, void *, const EGLint *);
static EGLDisplay eglGetDisplay(EGLNativeDisplayType);
static EGLBoolean eglGetConfigAttrib(EGLDisplay, EGLConfig, EGLint, EGLint *);
static EGLint eglGetError(void);
static EGLSurface eglCreateWindowSurface(EGLDisplay, EGLConfig, EGLNativeWindowType, const EGLint *);
static EGLBoolean eglDestroySurface(EGLDisplay, EGLSurface);
static EGLBoolean eglQuerySurface(EGLDisplay, EGLSurface, EGLint, EGLint *);
static EGLBoolean eglSwapInterval(EGLDisplay, EGLint);
static EGLBoolean eglSwapBuffers(EGLDisplay, EGLSurface);
static EGLBoolean eglTerminate(EGLDisplay);
static __eglMustCastToProperFunctionPointerType eglGetProcAddress(const char *);
