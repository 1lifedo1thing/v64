// SPDX-License-Identifier: BSD-2-Clause
#include <e32base.h>
#include <e32keys.h>
#include <egl/egl.h>
#define glTexImage2D gles1_tex_image_declaration
#include <gles/gl.h>
#undef glTexImage2D
#include <gles2/gl2.h>
#include <u32std.h>
#include <w32std.h>

namespace {
constexpr TInt KSide = 272, KLeft = 44, KTop = 135;
const GLfloat KIdentity[] = { 1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1 };
const GLfloat KUV[] = { 0,0, 1,0, 0,1, 1,1 };
const GLfloat KBlueUV[] = { .25f,.75f, .25f,.75f, .25f,.75f, .25f,.75f };
const GLubyte KTile[] = { 230,40,20,255, 10,210,30,255, 20,60,240,255, 230,210,20,255 };
const char KVertex[] =
    "attribute vec3 position;attribute vec2 texcoord;uniform mat4 transform;varying vec2 uv;"
    "void main(){uv=texcoord;gl_Position=transform*vec4(position,1.0);}";
const char KFragment[] =
    "precision mediump float;uniform sampler2D tex;uniform vec4 color;varying vec2 uv;"
    "void main(){gl_FragColor=texture2D(tex,uv)*color;}";

#define COMMON_GL(X) \
    X(glEnable) X(glDisable) X(glBlendFunc) X(glClear) X(glClearColor) X(glDepthFunc) \
    X(glViewport) X(glGenTextures) X(glBindTexture) X(glTexImage2D) X(glTexParameteri) \
    X(glDrawArrays) X(glReadPixels) X(glGetError)
#define FIXED_GL(X) \
    X(glColor4f) X(glEnableClientState) X(glMatrixMode) X(glLoadMatrixf) X(glVertexPointer) X(glTexCoordPointer)
#define SHADER_GL(X) \
    X(glCreateShader) X(glShaderSource) X(glCompileShader) X(glGetShaderiv) X(glGetShaderInfoLog) X(glCreateProgram) \
    X(glAttachShader) X(glBindAttribLocation) X(glLinkProgram) X(glGetProgramiv) X(glGetProgramInfoLog) X(glUseProgram) \
    X(glGetUniformLocation) X(glUniform1i) X(glUniform4f) X(glUniformMatrix4fv) X(glEnableVertexAttribArray) X(glVertexAttribPointer)

struct API {
#define DECLARE(name) decltype(&::name) name;
    COMMON_GL(DECLARE)
    FIXED_GL(DECLARE)
    SHADER_GL(DECLARE)
#undef DECLARE

    bool Load(TInt version) {
#define LOAD(name) name = reinterpret_cast<decltype(name)>(eglGetProcAddress(#name)); if (!name) return false;
        COMMON_GL(LOAD)
        if (version == 1) { FIXED_GL(LOAD) }
        else { SHADER_GL(LOAD) }
#undef LOAD
        return true;
    }
};

struct Scene {
    API gl;
    EGLDisplay display = EGL_NO_DISPLAY;
    EGLSurface surface = EGL_NO_SURFACE;
    EGLContext context = EGL_NO_CONTEXT;
    TInt version = 1, heading = 0, status = 0;
    GLint matrix = -1, tint = -1, width = 0, height = 0;
    TUint samples[6] = {};

    ~Scene() {
        Stop();
        if (display != EGL_NO_DISPLAY) eglTerminate(display);
        eglReleaseThread();
    }

    void Stop() {
        if (display == EGL_NO_DISPLAY) return;
        eglMakeCurrent(display, EGL_NO_SURFACE, EGL_NO_SURFACE, EGL_NO_CONTEXT);
        if (context != EGL_NO_CONTEXT) eglDestroyContext(display, context);
        if (surface != EGL_NO_SURFACE) eglDestroySurface(display, surface);
        context = EGL_NO_CONTEXT;
        surface = EGL_NO_SURFACE;
    }

    GLuint Shader(GLenum kind, const char* source) {
        GLuint shader = gl.glCreateShader(kind);
        gl.glShaderSource(shader, 1, &source, nullptr);
        gl.glCompileShader(shader);
        GLint compiled = 0;
        gl.glGetShaderiv(shader, GL_COMPILE_STATUS, &compiled);
        if (!compiled) {
            char message[120] = {};
            gl.glGetShaderInfoLog(shader, sizeof(message), nullptr, message);
            TBuf<120> text;
            text.Copy(TPtrC8(reinterpret_cast<const TUint8*>(message)));
            RDebug::Print(_L("N8 3D shader: %S"), &text);
        }
        return compiled ? shader : 0;
    }

    bool Program() {
        const GLuint vertex = Shader(GL_VERTEX_SHADER, KVertex), fragment = Shader(GL_FRAGMENT_SHADER, KFragment);
        if (!vertex || !fragment) return false;
        const GLuint program = gl.glCreateProgram();
        gl.glAttachShader(program, vertex);
        gl.glAttachShader(program, fragment);
        gl.glBindAttribLocation(program, 0, "position");
        gl.glBindAttribLocation(program, 1, "texcoord");
        gl.glLinkProgram(program);
        GLint linked = 0;
        gl.glGetProgramiv(program, GL_LINK_STATUS, &linked);
        if (!linked) {
            char message[120] = {};
            gl.glGetProgramInfoLog(program, sizeof(message), nullptr, message);
            TBuf<120> text;
            text.Copy(TPtrC8(reinterpret_cast<const TUint8*>(message)));
            RDebug::Print(_L("N8 3D program: %S"), &text);
            return false;
        }
        gl.glUseProgram(program);
        matrix = gl.glGetUniformLocation(program, "transform");
        tint = gl.glGetUniformLocation(program, "color");
        gl.glUniform1i(gl.glGetUniformLocation(program, "tex"), 0);
        gl.glEnableVertexAttribArray(0);
        gl.glEnableVertexAttribArray(1);
        return matrix >= 0 && tint >= 0;
    }

    TInt Start(TInt api, RWindow& window) {
        Stop();
        version = api;
        for (TUint& sample : samples) sample = 0;
        if (display == EGL_NO_DISPLAY) {
            display = eglGetDisplay(EGL_DEFAULT_DISPLAY);
            if (display == EGL_NO_DISPLAY || !eglInitialize(display, nullptr, nullptr)) return eglGetError();
        }
        const EGLint attrs[] = { EGL_SURFACE_TYPE, EGL_WINDOW_BIT, EGL_RENDERABLE_TYPE,
            api == 1 ? EGL_OPENGL_ES_BIT : EGL_OPENGL_ES2_BIT, EGL_RED_SIZE, 8,
            EGL_GREEN_SIZE, 8, EGL_BLUE_SIZE, 8, EGL_ALPHA_SIZE, 8, EGL_DEPTH_SIZE, 16, EGL_NONE };
        const EGLint context_attrs[] = { EGL_CONTEXT_CLIENT_VERSION, api, EGL_NONE };
        EGLConfig config;
        EGLint count = 0;
        if (!eglBindAPI(EGL_OPENGL_ES_API) || !eglChooseConfig(display, attrs, &config, 1, &count)) return eglGetError();
        if (!count) return EGL_BAD_CONFIG;
        surface = eglCreateWindowSurface(display, config, reinterpret_cast<EGLNativeWindowType>(&window), nullptr);
        if (surface == EGL_NO_SURFACE) return eglGetError();
        context = eglCreateContext(display, config, EGL_NO_CONTEXT, context_attrs);
        if (context == EGL_NO_CONTEXT || !eglMakeCurrent(display, surface, surface, context)) return eglGetError();
        if (!eglQuerySurface(display, surface, EGL_WIDTH, &width) || !eglQuerySurface(display, surface, EGL_HEIGHT, &height))
            return eglGetError();
        if (!gl.Load(version)) return 3001;
        if (version == 1) {
            gl.glMatrixMode(GL_PROJECTION);
            gl.glLoadMatrixf(KIdentity);
            gl.glMatrixMode(GL_MODELVIEW);
            gl.glEnableClientState(GL_VERTEX_ARRAY);
            gl.glEnableClientState(GL_TEXTURE_COORD_ARRAY);
            gl.glEnable(GL_TEXTURE_2D);
        } else if (!Program()) return 3002;
        GLuint texture = 0;
        gl.glGenTextures(1, &texture);
        gl.glBindTexture(GL_TEXTURE_2D, texture);
        gl.glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
        gl.glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
        gl.glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA, 2, 2, 0, GL_RGBA, GL_UNSIGNED_BYTE, KTile);
        gl.glViewport(0, 0, width, height);
        gl.glEnable(GL_DEPTH_TEST);
        gl.glDepthFunc(GL_LESS);
        return gl.glGetError();
    }

    void Transform(const GLfloat* transform) {
        if (version == 1) gl.glLoadMatrixf(transform);
        else gl.glUniformMatrix4fv(matrix, 1, GL_FALSE, transform);
    }

    void Draw(const GLfloat* points, const GLfloat* coords, GLfloat light, GLfloat alpha = 1) {
        if (version == 1) {
            gl.glColor4f(light, light, light, alpha);
            gl.glVertexPointer(3, GL_FLOAT, 0, points);
            gl.glTexCoordPointer(2, GL_FLOAT, 0, coords);
        } else {
            gl.glUniform4f(tint, light, light, light, alpha);
            gl.glVertexAttribPointer(0, 3, GL_FLOAT, GL_FALSE, 0, points);
            gl.glVertexAttribPointer(1, 2, GL_FLOAT, GL_FALSE, 0, coords);
        }
        gl.glDrawArrays(GL_TRIANGLE_STRIP, 0, 4);
    }

    TInt Probe() {
        static const GLfloat board[] = { -.75f,-.75f,0, .75f,-.75f,0, -.75f,.75f,0, .75f,.75f,0 };
        static const GLfloat near_face[] = { -.5f,-.25f,-.5f, 0,-.25f,-.5f, -.5f,.25f,-.5f, 0,.25f,-.5f };
        static const GLfloat far_face[] = { -.5f,-.25f,.5f, 0,-.25f,.5f, -.5f,.25f,.5f, 0,.25f,.5f };
        static const TInt points[][2] = { {45,25}, {146,25}, {45,119}, {146,119}, {72,62}, {72,82} };
        static const TInt expected[][3] = { {230,40,20}, {10,210,30}, {20,60,240}, {230,210,20}, {125,50,130}, {20,60,240} };
        Transform(KIdentity);
        gl.glClearColor(.08f, .13f, .24f, 1);
        gl.glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);
        gl.glDisable(GL_BLEND);
        Draw(board, KUV, 1);
        gl.glEnable(GL_BLEND);
        gl.glBlendFunc(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA);
        Draw(near_face, KBlueUV, 1, .5f);
        Draw(far_face, KUV, 1);
        bool match = true;
        for (TUint i = 0; i < sizeof(samples) / sizeof(samples[0]); ++i) {
            GLubyte rgba[4] = {};
            gl.glReadPixels(points[i][0] * width / 192, points[i][1] * height / 144, 1, 1, GL_RGBA, GL_UNSIGNED_BYTE, rgba);
            samples[i] = TUint(rgba[0]) << 16 | TUint(rgba[1]) << 8 | rgba[2];
            for (TInt c = 0; c < 3; ++c) {
                const TInt delta = TInt(rgba[c]) - expected[i][c];
                if (delta < -2 || delta > 2) match = false;
            }
        }
        const TInt error = gl.glGetError();
        const TInt result = error ? error : match ? KErrNone : 3003;
        RDebug::Print(_L("N8 3D ES%d probe %d %06x %06x %06x %06x %06x %06x"), version, result,
            samples[0], samples[1], samples[2], samples[3], samples[4], samples[5]);
        return result;
    }

    TInt Frame() {
        // Six faces share a coarse checker texture. Rotate about the vertical
        // axis, with a fixed tilt that keeps three faces available to inspect.
        static const GLfloat faces[][12] = {
            { -.5f,-.5f,-.5f, .5f,-.5f,-.5f, -.5f,.5f,-.5f, .5f,.5f,-.5f },
            { .5f,-.5f,.5f, -.5f,-.5f,.5f, .5f,.5f,.5f, -.5f,.5f,.5f },
            { -.5f,-.5f,.5f, -.5f,-.5f,-.5f, -.5f,.5f,.5f, -.5f,.5f,-.5f },
            { .5f,-.5f,-.5f, .5f,-.5f,.5f, .5f,.5f,-.5f, .5f,.5f,.5f },
            { -.5f,.5f,-.5f, .5f,.5f,-.5f, -.5f,.5f,.5f, .5f,.5f,.5f },
            { -.5f,-.5f,.5f, .5f,-.5f,.5f, -.5f,-.5f,-.5f, .5f,-.5f,-.5f },
        };
        static const GLfloat cosines[] = { 1,.866f,.5f,0,-.5f,-.866f,-1,-.866f,-.5f,0,.5f,.866f };
        const GLfloat c = cosines[heading], s = cosines[(heading + 9) % 12];
        const GLfloat pose[] = { .9f*c,.35f*s,-.7f*s,0, 0,.8f,.32f,0, .9f*s,-.35f*c,.7f*c,0, 0,0,0,1 };
        static const GLfloat light[] = { 1,.52f,.67f,.75f,.90f,.46f };
        Transform(pose);
        gl.glDisable(GL_BLEND);
        gl.glClearColor(.08f, .13f, .24f, 1);
        gl.glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);
        for (TUint face = 0; face < sizeof(faces) / sizeof(faces[0]); ++face) Draw(faces[face], KUV, light[face]);
        const TInt error = gl.glGetError();
        if (error) return error;
        return eglSwapBuffers(display, surface) ? KErrNone : eglGetError();
    }

    void Select(TInt api, RWindow& window) {
        status = Start(api, window);
        if (status) { RDebug::Print(_L("N8 3D ES%d start %d"), api, status); return; }
        status = Probe();
        const TInt draw = Frame();
        if (draw) status = draw;
    }

    void Turn(TInt direction) {
        if (status && status != 3003) return;
        heading = (heading + direction + 12) % 12;
        const TInt draw = Frame();
        if (draw) status = draw;
        RDebug::Print(_L("N8 3D ES%d turn %d status %d"), version, heading, status);
    }
};

extern "C" void ReadEvent(RWsSession*, TWsEvent&) asm("_ZNK10RWsSession8GetEventER8TWsEvent");

TInt Run(RWsSession& ws, CWsScreenDevice& screen, CWindowGc& gc) {
    const TSize size = screen.SizeInPixels();
    CFont* font = nullptr;
    TInt error = screen.GetNearestFontToDesignHeightInTwips(font, TFontSpec(_L(""), 150));
    if (error) return error;
    RWindowGroup group(ws);
    RWindow shell(ws), picture(ws);
    error = group.Construct(1, ETrue);
    if (!error) error = shell.Construct(group, 2);
    if (!error) error = picture.Construct(shell, 3);
    if (!error) {
        const TInt quarter = size.iWidth >> 2, footer = size.iHeight - 65;
        group.SetOrdinalPosition(0);
        shell.SetExtent(TPoint(), size);
        shell.Activate();
        shell.SetVisible(ETrue);
        picture.SetExtent(TPoint(KLeft, KTop), TSize(KSide, KSide));
        picture.SetNonFading(ETrue);
        picture.Activate();
        picture.SetVisible(ETrue);
        ws.Flush();

        Scene scene;
        scene.Select(1, picture);
        TRequestStatus event, redraw;
        ws.EventReady(&event);
        ws.RedrawReady(&redraw);
        shell.Invalidate();
        bool running = true;
        while (running) {
            if (event == KRequestPending && redraw == KRequestPending) User::WaitForRequest(event, redraw);
            if (event != KRequestPending) {
                if (event.Int()) break;
                TWsEvent next;
                ReadEvent(&ws, next);
                if (next.Type() == EEventKey) {
                    const TInt key = next.Key()->iCode;
                    if (key == EKeyEscape) running = false;
                    if (key == EKeyLeftArrow || key == EKeyRightArrow) scene.Turn(key == EKeyLeftArrow ? -1 : 1);
                } else if (next.Type() == EEventPointer && next.Pointer()->iType == TPointerEvent::EButton1Down) {
                    const TPoint at = next.Pointer()->iPosition;
                    if (next.Handle() == 3) scene.Turn(1);
                    else if (next.Handle() == 2 && at.iY >= footer) {
                        if (at.iX < 2 * quarter) scene.Select(at.iX < quarter ? 1 : 2, picture);
                        else if (at.iX < 3 * quarter) scene.Turn(1);
                        else running = false;
                    }
                }
                if (running) { ws.EventReady(&event); shell.Invalidate(); }
            }
            if (running && redraw != KRequestPending) {
                if (redraw.Int()) break;
                TWsRedrawEvent next;
                ws.GetRedraw(next);
                if (next.Handle() == 2) {
                    shell.BeginRedraw(next.Rect());
                    gc.Activate(shell);
                    gc.SetBrushColor(TRgb(0x31231A));
                    gc.Clear();
                    gc.SetPenColor(TRgb(0xF6EFED));
                    gc.UseFont(font);
                    gc.DrawText(_L("v86 3D Lab"), TPoint(44, 47));
                    TBuf<55> line;
                    line.Append(scene.version == 1 ? _L("ES 1.1   Probe ") : _L("ES 2.0   Probe "));
                    if (scene.status) line.AppendNum(scene.status);
                    else line.Append(_L("PASS"));
                    gc.DrawText(line, TPoint(44, 79));
                    line.Zero();
                    line.Append(_L("Turn "));
                    line.AppendNum(scene.heading);
                    gc.DrawText(line, TPoint(44, 108));
                    gc.DrawText(_L("ES 1.1"), TPoint(16, footer + 35));
                    gc.DrawText(_L("ES 2.0"), TPoint(quarter + 10, footer + 35));
                    gc.DrawText(_L("Turn"), TPoint(2 * quarter + 13, footer + 35));
                    gc.DrawText(_L("Exit"), TPoint(3 * quarter + 14, footer + 35));
                    gc.DiscardFont();
                    gc.Deactivate();
                    shell.EndRedraw();
                } else if (next.Handle() == 3) { picture.BeginRedraw(next.Rect()); picture.EndRedraw(); }
                ws.RedrawReady(&redraw);
            }
            ws.Flush();
        }
        ws.EventReadyCancel();
        ws.RedrawReadyCancel();
        if (event == KRequestPending) User::WaitForRequest(event);
        if (redraw == KRequestPending) User::WaitForRequest(redraw);
        RDebug::Print(_L("N8 3D exit"));
    }
    picture.Close();
    shell.Close();
    group.Close();
    screen.ReleaseFont(font);
    return error;
}

TInt Main() {
    RWsSession ws;
    TInt error = ws.Connect();
    if (error) return error;
    {
        CWsScreenDevice screen(ws);
        error = screen.Construct();
        if (!error) {
            CWindowGc gc(&screen);
            error = gc.Construct();
            if (!error) error = Run(ws, screen, gc);
        }
    }
    ws.Close();
    return error;
}
}

extern "C" void RunSceneThread(TInt reason, SStdEpocThreadCreateInfo& info) {
    if (reason != 0 && reason != 1) User::Invariant();
    const TBool secondary = reason == 1;
    TInt error = UserHeap::SetupThreadHeap(secondary, info);
    if (!error && secondary) error = info.iFunction(info.iPtr);
    else if (!error) {
        User::InitProcess();
        CTrapCleanup* cleanup = CTrapCleanup::New();
        if (cleanup) { error = Main(); delete cleanup; }
        else error = KErrNoMemory;
    }
    User::Exit(error);
}
