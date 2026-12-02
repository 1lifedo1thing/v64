/* SPDX-License-Identifier: GPL-2.0-or-later */
/* OpenGL ES 1.1's fixed vertex and texture pipeline, on the same context and
 * framebuffer as the shared GLES raster operations. */
static GLuint fixed_program;
static GLint fixed_mvp, fixed_texture_matrix[2], fixed_mode[2], fixed_alpha_func, fixed_alpha_ref;

static bool fixed_init_program(void)
{
    if (fixed_program) return true;
    const char *vs =
        "attribute vec4 pos;attribute vec4 col;attribute vec4 uv0;attribute vec4 uv1;"
        "uniform mat4 mvp,textureMatrix0,textureMatrix1;varying vec4 color,t0,t1;"
        "void main(){gl_Position=mvp*pos;color=clamp(col,0.0,1.0);t0=textureMatrix0*uv0;t1=textureMatrix1*uv1;}";
    const char *fs =
        "precision mediump float;varying vec4 color,t0,t1;"
        "uniform sampler2D unit0,unit1;uniform int mode0,mode1,alphaFunc;uniform float alphaRef;"
        "vec4 combine(vec4 c,vec4 t,int m){"
        "if(m==2)return t;if(m==3)return vec4(min(c.rgb+t.rgb,1.0),c.a*t.a);"
        "if(m==4)return vec4(mix(c.rgb,t.rgb,t.a),c.a);return c*t;}"
        "void main(){vec4 c=color;"
        "if(mode0!=0)c=combine(c,texture2D(unit0,t0.xy/t0.w),mode0);"
        "if(mode1!=0)c=combine(c,texture2D(unit1,t1.xy/t1.w),mode1);"
        "float a=floor(c.a*255.0+.5),r=floor(alphaRef*255.0+.5);"
        "if(alphaFunc==0||(alphaFunc==1&&a>=r)||(alphaFunc==2&&a!=r)||(alphaFunc==3&&a>r)||"
        "(alphaFunc==4&&a<=r)||(alphaFunc==5&&a==r)||(alphaFunc==6&&a<r))discard;"
        "gl_FragColor=c;}";
    GLuint vertex = compile(GL_VERTEX_SHADER, vs), fragment = compile(GL_FRAGMENT_SHADER, fs);
    GLuint program = glCreateProgram();
    glAttachShader(program, vertex);
    glAttachShader(program, fragment);
    glBindAttribLocation(program, 0, "pos");
    glBindAttribLocation(program, 1, "col");
    glBindAttribLocation(program, 2, "uv0");
    glBindAttribLocation(program, 3, "uv1");
    glLinkProgram(program);
    glDeleteShader(vertex);
    glDeleteShader(fragment);
    GLint linked = 0;
    glGetProgramiv(program, GL_LINK_STATUS, &linked);
    if (!linked) {
        char log[256] = {0};
        glGetProgramInfoLog(program, sizeof(log), NULL, log);
        warn_report("syborg-gl: fixed pipeline: %s", log);
        glDeleteProgram(program);
        return false;
    }
    fixed_program = program;
    fixed_mvp = glGetUniformLocation(program, "mvp");
    fixed_texture_matrix[0] = glGetUniformLocation(program, "textureMatrix0");
    fixed_texture_matrix[1] = glGetUniformLocation(program, "textureMatrix1");
    fixed_mode[0] = glGetUniformLocation(program, "mode0");
    fixed_mode[1] = glGetUniformLocation(program, "mode1");
    fixed_alpha_func = glGetUniformLocation(program, "alphaFunc");
    fixed_alpha_ref = glGetUniformLocation(program, "alphaRef");
    glUseProgram(program);
    glUniform1i(glGetUniformLocation(program, "unit0"), 0);
    glUniform1i(glGetUniformLocation(program, "unit1"), 1);
    return true;
}

static GLfloat *fixed_matrix(ScreenplayFixed *g, unsigned which)
{
    return g->matrix[which][g->top[which]];
}

static void fixed_draw(SyborgGlState *s, Gl2HostCtx *c, bool indexed, const uint32_t *args, size_t n)
{
    ScreenplayFixed *g = &c->g1->fixed;
    if (!c->arr[GL1_SLOT_VERTEX].enabled || !fixed_init_program()) {
        if (!c->err) c->err = GL_INVALID_OPERATION;
        return;
    }
    glUseProgram(fixed_program);
    GLfloat mvp[16];
    memcpy(mvp, fixed_matrix(g, FIXED_PROJECTION), sizeof(mvp));
    m4_mul(mvp, fixed_matrix(g, FIXED_MODELVIEW));
    glUniformMatrix4fv(fixed_mvp, 1, GL_FALSE, mvp);
    glVertexAttrib4fv(1, g->color);
    glUniform1i(fixed_alpha_func, g->alpha_test ? g->alpha_func - GL_NEVER : 7);
    glUniform1f(fixed_alpha_ref, g->alpha_ref);
    for (unsigned i = 0; i < 2; i++) {
        const GLenum env = g->env[i];
        const int mode = env == GL_REPLACE ? 2 : env == GL_ADD ? 3 : env == GL_DECAL ? 4 : 1;
        glUniformMatrix4fv(fixed_texture_matrix[i], 1, GL_FALSE, fixed_matrix(g, FIXED_TEXTURE0 + i));
        glUniform1i(fixed_mode[i], g->texture[i] ? mode : 0);
    }
    gles_draw(s, c, indexed, args, n);
}

#define COMMON_FIXED_GL(X) \
    X(BindBuffer) X(BindTexture) X(BlendFunc) X(BufferData) X(BufferSubData) X(Clear) X(ClearColor) X(ClearDepthf) \
    X(ClearStencil) X(ColorMask) X(CompressedTexImage2D) X(CompressedTexSubImage2D) X(CopyTexImage2D) X(CopyTexSubImage2D) \
    X(CullFace) X(DeleteBuffers) X(DeleteTextures) X(DepthFunc) X(DepthMask) X(DepthRangef) X(Finish) X(Flush) X(FrontFace) \
    X(GenBuffers) X(GenTextures) X(GetBufferParameteriv) X(GetError) X(GetFloatv) X(GetIntegerv) X(GetBooleanv) X(GetString) \
    X(GetTexParameterfv) X(GetTexParameteriv) X(Hint) X(IsBuffer) X(IsEnabled) X(IsTexture) X(LineWidth) X(PixelStorei) \
    X(PolygonOffset) X(ReadPixels) X(SampleCoverage) X(Scissor) X(StencilFunc) X(StencilMask) X(StencilOp) \
    X(TexImage2D) X(TexParameterf) X(TexParameterfv) X(TexParameteri) X(TexParameteriv) X(TexSubImage2D) X(Viewport)

static const uint16_t fixed_common[GL1_FN_COUNT] = {
#define MAP_GL(name) [GL1_FN_gl##name] = GL2_FN_gl##name,
    COMMON_FIXED_GL(MAP_GL)
#undef MAP_GL
};

static int fixed_error(Gl2HostCtx *c, GLenum error)
{
    if (!c->err) c->err = error;
    return 0;
}

static int fixed_client_slot(const ScreenplayFixed *g, GLenum array)
{
    switch (array) {
    case GL_VERTEX_ARRAY: return GL1_SLOT_VERTEX;
    case GL_COLOR_ARRAY: return GL1_SLOT_COLOR;
    case GL_TEXTURE_COORD_ARRAY: return GL1_SLOT_TEXCOORD0 + g->client_texture;
    default: return -1;
    }
}

static int fixed_call(SyborgGlState *s, Gl2HostCtx *c, uint32_t fn, const uint32_t *a, size_t n)
{
    ScreenplayFixed *g = &c->g1->fixed;
    const unsigned stack = g->matrix_mode == GL_MODELVIEW ? FIXED_MODELVIEW :
        g->matrix_mode == GL_PROJECTION ? FIXED_PROJECTION : FIXED_TEXTURE0 + g->active_texture;
    GLfloat *m = fixed_matrix(g, stack);
    switch (fn) {
    case GL1_FN_glActiveTexture:
    case GL1_FN_glClientActiveTexture:
        if (n < 1 || a[0] < GL_TEXTURE0 || a[0] > GL_TEXTURE1) return fixed_error(c, GL_INVALID_ENUM);
        if (fn == GL1_FN_glClientActiveTexture) g->client_texture = a[0] - GL_TEXTURE0;
        else { g->active_texture = a[0] - GL_TEXTURE0; glActiveTexture(a[0]); }
        return 0;
    case GL1_FN_glEnable:
    case GL1_FN_glDisable:
        if (n < 1) break;
        if (a[0] == GL_TEXTURE_2D) g->texture[g->active_texture] = fn == GL1_FN_glEnable;
        else if (a[0] == GL_ALPHA_TEST) g->alpha_test = fn == GL1_FN_glEnable;
        else return gl2_call_1(s, c, fn == GL1_FN_glEnable ? GL2_FN_glEnable : GL2_FN_glDisable, a, n);
        return 0;
    case GL1_FN_glIsEnabled:
    case GL1_FN_glGetBooleanv: {
        const bool query = fn == GL1_FN_glGetBooleanv;
        if (n < (query ? 2 : 1)) break;
        const int slot = fixed_client_slot(g, a[0]);
        GLboolean value;
        if (a[0] == GL_TEXTURE_2D) value = g->texture[g->active_texture];
        else if (a[0] == GL_ALPHA_TEST) value = g->alpha_test;
        else if (slot >= 0) value = c->arr[slot].enabled;
        else break;
        if (!query) return gles_ret(s, value);
        gles_put(s, a[1], &value, sizeof(value));
        return 0;
    }
    case GL1_FN_glClearColorx:
        if (n >= 4) glClearColor(fx2f(a[0]), fx2f(a[1]), fx2f(a[2]), fx2f(a[3]));
        return 0;
    case GL1_FN_glClearDepthx:
        if (n >= 1) glClearDepthf(fx2f(a[0]));
        return 0;
    case GL1_FN_glDepthRangex:
        if (n >= 2) glDepthRangef(fx2f(a[0]), fx2f(a[1]));
        return 0;
    case GL1_FN_glLineWidthx:
        if (n >= 1) glLineWidth(fx2f(a[0]));
        return 0;
    case GL1_FN_glPolygonOffsetx:
        if (n >= 2) glPolygonOffset(fx2f(a[0]), fx2f(a[1]));
        return 0;
    case GL1_FN_glSampleCoveragex:
        if (n >= 2) glSampleCoverage(fx2f(a[0]), a[1] != 0);
        return 0;
    case GL1_FN_glAlphaFunc:
    case GL1_FN_glAlphaFuncx:
        if (n < 2 || a[0] < GL_NEVER || a[0] > GL_ALWAYS) return fixed_error(c, GL_INVALID_ENUM);
        g->alpha_func = a[0];
        g->alpha_ref = fminf(1, fmaxf(0, fn == GL1_FN_glAlphaFuncx ? fx2f(a[1]) : U2F(a[1])));
        return 0;
    case GL1_FN_glColor4f:
    case GL1_FN_glColor4x:
    case GL1_FN_glColor4ub:
        if (n < 4) break;
        for (unsigned i = 0; i < 4; i++)
            g->color[i] = fn == GL1_FN_glColor4ub ? (a[i] & 255) / 255.0f :
                fminf(1, fmaxf(0, fn == GL1_FN_glColor4x ? fx2f(a[i]) : U2F(a[i])));
        return 0;
    case GL1_FN_glTexEnvi:
    case GL1_FN_glTexEnvx:
    case GL1_FN_glTexEnvf: {
        if (n < 3 || a[0] != GL_TEXTURE_ENV || a[1] != GL_TEXTURE_ENV_MODE) return fixed_error(c, GL_INVALID_ENUM);
        GLenum mode = fn == GL1_FN_glTexEnvf ? (GLenum)U2F(a[2]) : a[2];
        if (mode != GL_REPLACE && mode != GL_MODULATE && mode != GL_ADD && mode != GL_DECAL)
            return fixed_error(c, GL_INVALID_ENUM);
        g->env[g->active_texture] = mode;
        return 0;
    }
    case GL1_FN_glEnableClientState:
    case GL1_FN_glDisableClientState: {
        if (n < 1) break;
        int slot = fixed_client_slot(g, a[0]);
        if (slot < 0) return fixed_error(c, GL_INVALID_ENUM);
        c->arr[slot].enabled = fn == GL1_FN_glEnableClientState;
        return 0;
    }
    case GL1_FN_glVertexPointer:
    case GL1_FN_glColorPointer:
    case GL1_FN_glTexCoordPointer: {
        if (n < 4) break;
        int slot = fn == GL1_FN_glVertexPointer ? GL1_SLOT_VERTEX : fn == GL1_FN_glColorPointer ? GL1_SLOT_COLOR :
            GL1_SLOT_TEXCOORD0 + g->client_texture;
        if (a[0] < 2 || a[0] > 4 || (int32_t)a[2] < 0 || (slot == GL1_SLOT_COLOR && a[0] != 4))
            return fixed_error(c, GL_INVALID_VALUE);
        if (a[1] != GL_FIXED && a[1] != GL_FLOAT &&
            (slot == GL1_SLOT_COLOR ? a[1] != GL_UNSIGNED_BYTE : a[1] != GL_BYTE && a[1] != GL_SHORT))
            return fixed_error(c, GL_INVALID_ENUM);
        gles_pointer(c, slot, a[0], a[1], slot == GL1_SLOT_COLOR, a[2], a[3]);
        return 0;
    }
    case GL1_FN_glDrawArrays:
    case GL1_FN_glDrawElements:
        fixed_draw(s, c, fn == GL1_FN_glDrawElements, a, n);
        return 0;
    case GL1_FN_glMatrixMode:
        if (n < 1 || (a[0] != GL_MODELVIEW && a[0] != GL_PROJECTION && a[0] != GL_TEXTURE))
            return fixed_error(c, GL_INVALID_ENUM);
        g->matrix_mode = a[0];
        return 0;
    case GL1_FN_glLoadIdentity: m4_identity(m); return 0;
    case GL1_FN_glPushMatrix:
        if (g->top[stack] + 1 == FIXED_STACK_DEPTH) return fixed_error(c, GL_STACK_OVERFLOW);
        ++g->top[stack];
        memcpy(fixed_matrix(g, stack), m, 16 * sizeof(GLfloat));
        return 0;
    case GL1_FN_glPopMatrix:
        if (!g->top[stack]) return fixed_error(c, GL_STACK_UNDERFLOW);
        --g->top[stack];
        return 0;
    case GL1_FN_glLoadMatrixf: case GL1_FN_glLoadMatrixx:
    case GL1_FN_glMultMatrixf: case GL1_FN_glMultMatrixx: {
        if (n < 1) break;
        const uint32_t *data = gles_in(s, a[0], 16 * sizeof(uint32_t));
        if (!data) return fixed_error(c, GL_INVALID_OPERATION);
        bool fixed_point = fn == GL1_FN_glLoadMatrixx || fn == GL1_FN_glMultMatrixx;
        GLfloat values[16];
        for (unsigned i = 0; i < 16; i++) values[i] = fixed_point ? fx2f(data[i]) : U2F(data[i]);
        if (fn == GL1_FN_glLoadMatrixf || fn == GL1_FN_glLoadMatrixx) memcpy(m, values, sizeof(values));
        else m4_mul(m, values);
        return 0;
    }
    case GL1_FN_glTranslatef: case GL1_FN_glTranslatex:
    case GL1_FN_glScalef: case GL1_FN_glScalex:
    case GL1_FN_glRotatef: case GL1_FN_glRotatex:
    case GL1_FN_glFrustumf: case GL1_FN_glFrustumx:
    case GL1_FN_glOrthof: case GL1_FN_glOrthox: {
        const bool fixed_point = fn == GL1_FN_glTranslatex || fn == GL1_FN_glScalex || fn == GL1_FN_glRotatex ||
            fn == GL1_FN_glFrustumx || fn == GL1_FN_glOrthox;
        GLfloat v[6] = {0};
        for (unsigned i = 0; i < MIN(n, G_N_ELEMENTS(v)); i++) v[i] = fixed_point ? fx2f(a[i]) : U2F(a[i]);
        if (n >= 3 && (fn == GL1_FN_glTranslatef || fn == GL1_FN_glTranslatex)) m4_translate(m, v[0], v[1], v[2]);
        if (n >= 3 && (fn == GL1_FN_glScalef || fn == GL1_FN_glScalex)) m4_scale(m, v[0], v[1], v[2]);
        if (n >= 4 && (fn == GL1_FN_glRotatef || fn == GL1_FN_glRotatex)) m4_rotate(m, v[0], v[1], v[2], v[3]);
        if (n >= 6 && (fn == GL1_FN_glFrustumf || fn == GL1_FN_glFrustumx)) m4_frustum(m, v[0], v[1], v[2], v[3], v[4], v[5]);
        if (n >= 6 && (fn == GL1_FN_glOrthof || fn == GL1_FN_glOrthox)) m4_ortho(m, v[0], v[1], v[2], v[3], v[4], v[5]);
        return 0;
    }
    case GL1_FN_glGetIntegerv:
        if (n >= 2 && (a[0] == GL_MAX_TEXTURE_UNITS || a[0] == GL_CLIENT_ACTIVE_TEXTURE || a[0] == GL_MATRIX_MODE)) {
            const GLint value = a[0] == GL_MAX_TEXTURE_UNITS ? 2 : a[0] == GL_CLIENT_ACTIVE_TEXTURE ?
                GL_TEXTURE0 + g->client_texture : g->matrix_mode;
            gles_put(s, a[1], &value, sizeof(value));
            return 0;
        }
        break;
    case GL1_FN_glGetFloatv:
        if (n >= 2 && (a[0] == GL_MODELVIEW_MATRIX || a[0] == GL_PROJECTION_MATRIX || a[0] == GL_TEXTURE_MATRIX)) {
            const unsigned which = a[0] == GL_MODELVIEW_MATRIX ? FIXED_MODELVIEW :
                a[0] == GL_PROJECTION_MATRIX ? FIXED_PROJECTION : FIXED_TEXTURE0 + g->active_texture;
            gles_put(s, a[1], fixed_matrix(g, which), 16 * sizeof(GLfloat));
            return 0;
        }
        break;
    }
    if (fn < GL1_FN_COUNT && fixed_common[fn]) return gl2_call_1(s, c, fixed_common[fn], a, n);
    return fixed_error(c, GL_INVALID_OPERATION);
}
