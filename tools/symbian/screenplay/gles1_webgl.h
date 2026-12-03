/* SPDX-License-Identifier: GPL-2.0-or-later */
/* OpenGL ES 1.1's fixed vertex and texture pipeline, on the same context and
 * framebuffer as the shared GLES raster operations. */
#include "fixed_shaders.h"

_Static_assert(FIXED_LIGHTS == 8 && GL1_MAX_PALETTE_MATRICES == 32 && GL1_MAX_VERTEX_UNITS == 3,
               "fixed-function shader limits must match the replay");

#define FIXED_UNIFORMS(X) \
    X(projection) X(modelview) X(textureMatrix0) X(textureMatrix1) X(palette) X(paletteUnits) \
    X(lighting) X(twoSided) X(trackColor) X(normalizeNormal) X(enabledLights) X(sceneAmbient) \
    X(materialAmbient) X(materialDiffuse) X(materialSpecular) X(materialEmission) X(shininess) \
    X(lightAmbient) X(lightDiffuse) X(lightSpecular) X(lightPosition) X(lightSpot) X(lightAttenuation) \
    X(mode0) X(mode1) X(alphaFunc) X(alphaRef) X(fogMode) X(fogParameters) X(fogColor) X(flatShading)

static GLuint fixed_program;
static struct {
#define LOCATION(name) GLint name;
    FIXED_UNIFORMS(LOCATION)
#undef LOCATION
} fixed_uniform;

static bool fixed_init_program(void)
{
    if (fixed_program) return true;
    GLuint vertex = compile(GL_VERTEX_SHADER, fixed_vertex_source);
    GLuint fragment = compile(GL_FRAGMENT_SHADER, fixed_fragment_source);
    GLuint program = glCreateProgram();
    glAttachShader(program, vertex);
    glAttachShader(program, fragment);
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
#define LOAD(name) fixed_uniform.name = glGetUniformLocation(program, #name);
    FIXED_UNIFORMS(LOAD)
#undef LOAD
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
    const Gl1Array *indexes = &c->arr[GL1_SLOT_MATRIX_INDEX], *weights = &c->arr[GL1_SLOT_WEIGHT];
    if (g->palette && (!indexes->enabled || !weights->enabled || indexes->size < 1 || weights->size < indexes->size))
        return;
    if (!c->arr[GL1_SLOT_VERTEX].enabled || !fixed_init_program()) {
        if (!c->err) c->err = GL_INVALID_OPERATION;
        return;
    }
    glUseProgram(fixed_program);
    glUniformMatrix4fv(fixed_uniform.projection, 1, GL_FALSE, fixed_matrix(g, FIXED_PROJECTION));
    glUniformMatrix4fv(fixed_uniform.modelview, 1, GL_FALSE, fixed_matrix(g, FIXED_MODELVIEW));
    glUniform1i(fixed_uniform.paletteUnits, g->palette ? indexes->size : 0);
    if (g->palette) glUniformMatrix4fv(fixed_uniform.palette, GL1_MAX_PALETTE_MATRICES, GL_FALSE, c->g1->pal[0]);
    glVertexAttrib4fv(1, g->color);
    glUniform1i(fixed_uniform.lighting, g->lighting);
    glUniform1i(fixed_uniform.flatShading, g->shade_model == GL_FLAT);
    if (g->lighting) {
        glVertexAttrib3fv(4, g->normal);
        glUniform1i(fixed_uniform.twoSided, g->two_sided);
        glUniform1i(fixed_uniform.trackColor, g->color_material);
        glUniform1i(fixed_uniform.normalizeNormal, g->normalize || g->rescale);
        glUniform1i(fixed_uniform.enabledLights, g->lights);
        glUniform4fv(fixed_uniform.sceneAmbient, 1, g->scene_ambient);
        glUniform4fv(fixed_uniform.materialAmbient, 1, g->material_ambient);
        glUniform4fv(fixed_uniform.materialDiffuse, 1, g->material_diffuse);
        glUniform4fv(fixed_uniform.materialSpecular, 1, g->material_specular);
        glUniform4fv(fixed_uniform.materialEmission, 1, g->material_emission);
        glUniform1f(fixed_uniform.shininess, g->shininess);
        glUniform4fv(fixed_uniform.lightAmbient, FIXED_LIGHTS, g->light_ambient[0]);
        glUniform4fv(fixed_uniform.lightDiffuse, FIXED_LIGHTS, g->light_diffuse[0]);
        glUniform4fv(fixed_uniform.lightSpecular, FIXED_LIGHTS, g->light_specular[0]);
        glUniform4fv(fixed_uniform.lightPosition, FIXED_LIGHTS, g->light_position[0]);
        glUniform4fv(fixed_uniform.lightSpot, FIXED_LIGHTS, g->light_spot[0]);
        glUniform4fv(fixed_uniform.lightAttenuation, FIXED_LIGHTS, g->light_attenuation[0]);
    }
    const int fog_mode = g->fog_mode == GL_LINEAR ? 1 : g->fog_mode == GL_EXP ? 2 : 3;
    glUniform1i(fixed_uniform.fogMode, g->fog ? fog_mode : 0);
    if (g->fog) {
        glUniform3f(fixed_uniform.fogParameters, g->fog_density, g->fog_start, g->fog_end);
        glUniform4fv(fixed_uniform.fogColor, 1, g->fog_color);
    }
    glUniform1i(fixed_uniform.alphaFunc, g->alpha_test ? g->alpha_func - GL_NEVER : 7);
    glUniform1f(fixed_uniform.alphaRef, g->alpha_ref);
    for (unsigned i = 0; i < 2; ++i) {
        const GLenum env = g->env[i];
        const int mode = env == GL_REPLACE ? 2 : env == GL_ADD ? 3 : env == GL_DECAL ? 4 : 1;
        glUniformMatrix4fv(i ? fixed_uniform.textureMatrix1 : fixed_uniform.textureMatrix0,
                          1, GL_FALSE, fixed_matrix(g, FIXED_TEXTURE0 + i));
        glUniform1i(i ? fixed_uniform.mode1 : fixed_uniform.mode0, g->texture[i] ? mode : 0);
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

#include "gles1_lighting.h"

static int fixed_client_slot(const ScreenplayFixed *g, GLenum array)
{
    switch (array) {
    case GL_VERTEX_ARRAY: return GL1_SLOT_VERTEX;
    case GL_NORMAL_ARRAY: return GL1_SLOT_NORMAL;
    case GL_COLOR_ARRAY: return GL1_SLOT_COLOR;
    case GL1_MATRIX_INDEX_ARRAY: return GL1_SLOT_MATRIX_INDEX;
    case GL1_WEIGHT_ARRAY: return GL1_SLOT_WEIGHT;
    case GL_TEXTURE_COORD_ARRAY: return GL1_SLOT_TEXCOORD0 + g->client_texture;
    default: return -1;
    }
}

static GLboolean *fixed_cap(ScreenplayFixed *g, GLenum cap)
{
    switch (cap) {
    case GL_TEXTURE_2D: return &g->texture[g->active_texture];
    case GL_ALPHA_TEST: return &g->alpha_test;
    case GL_LIGHTING: return &g->lighting;
    case GL_COLOR_MATERIAL: return &g->color_material;
    case GL_NORMALIZE: return &g->normalize;
    case GL_RESCALE_NORMAL: return &g->rescale;
    case GL_FOG: return &g->fog;
    case GL1_MATRIX_PALETTE: return &g->palette;
    default: return NULL;
    }
}

static void fixed_track_color(ScreenplayFixed *g)
{
    memcpy(g->material_ambient, g->color, sizeof(g->color));
    memcpy(g->material_diffuse, g->color, sizeof(g->color));
}

static bool fixed_enabled(Gl2HostCtx *c, GLenum name, GLboolean *value)
{
    ScreenplayFixed *g = &c->g1->fixed;
    GLboolean *cap = fixed_cap(g, name);
    const unsigned light = name - GL_LIGHT0;
    const int slot = fixed_client_slot(g, name);
    if (cap) *value = *cap;
    else if (light < FIXED_LIGHTS) *value = (g->lights >> light) & 1;
    else if (slot >= 0) *value = c->arr[slot].enabled;
    else return false;
    return true;
}

static bool fixed_query(SyborgGlState *s, Gl2HostCtx *c, GLenum name, uint32_t address, uint32_t fn)
{
    ScreenplayFixed *g = &c->g1->fixed;
    GLfloat scalar = 0;
    const GLfloat *values = &scalar;
    unsigned count = 1;
    FixedQuery type = FIXED_QUERY_NUMBER;
    GLboolean enabled;
    if (fixed_enabled(c, name, &enabled)) {
        scalar = enabled;
    } else switch (name) {
    case GL_LIGHT_MODEL_TWO_SIDE: scalar = g->two_sided; break;
    case GL_LIGHT_MODEL_AMBIENT: values = g->scene_ambient; count = 4; type = FIXED_QUERY_COMPONENT; break;
    case GL_CURRENT_NORMAL: values = g->normal; count = 3; type = FIXED_QUERY_COMPONENT; break;
    case GL_CURRENT_COLOR: values = g->color; count = 4; type = FIXED_QUERY_COMPONENT; break;
    case GL_FOG_COLOR: values = g->fog_color; count = 4; type = FIXED_QUERY_COMPONENT; break;
    case GL_FOG_DENSITY: scalar = g->fog_density; break;
    case GL_FOG_START: scalar = g->fog_start; break;
    case GL_FOG_END: scalar = g->fog_end; break;
    case GL_FOG_MODE: scalar = g->fog_mode; type = FIXED_QUERY_ENUM; break;
    case GL_FOG_HINT: scalar = g->fog_hint; type = FIXED_QUERY_ENUM; break;
    case GL_SHADE_MODEL: scalar = g->shade_model; type = FIXED_QUERY_ENUM; break;
    case GL_MATRIX_MODE: scalar = g->matrix_mode; type = FIXED_QUERY_ENUM; break;
    case GL_MAX_LIGHTS: scalar = FIXED_LIGHTS; break;
    case GL_MAX_TEXTURE_UNITS: scalar = 2; break;
    case GL_CLIENT_ACTIVE_TEXTURE: scalar = GL_TEXTURE0 + g->client_texture; type = FIXED_QUERY_ENUM; break;
    case GL1_MAX_PALETTE: scalar = GL1_MAX_PALETTE_MATRICES; break;
    case GL1_MAX_UNITS: scalar = GL1_MAX_VERTEX_UNITS; break;
    case GL1_CURRENT_PALETTE_MATRIX: scalar = c->g1->palCur; break;
    case GL_MODELVIEW_MATRIX: values = fixed_matrix(g, FIXED_MODELVIEW); count = 16; break;
    case GL_PROJECTION_MATRIX: values = fixed_matrix(g, FIXED_PROJECTION); count = 16; break;
    case GL_TEXTURE_MATRIX: values = fixed_matrix(g, FIXED_TEXTURE0 + g->active_texture); count = 16; break;
    default: {
        // Both extension arrays and core normals expose their guest binding.
        const GLenum attributes[3][4] = {
            { GL_MATRIX_INDEX_ARRAY_SIZE_OES, GL_MATRIX_INDEX_ARRAY_TYPE_OES, GL_MATRIX_INDEX_ARRAY_STRIDE_OES,
              GL_MATRIX_INDEX_ARRAY_BUFFER_BINDING_OES },
            { GL_WEIGHT_ARRAY_SIZE_OES, GL_WEIGHT_ARRAY_TYPE_OES, GL_WEIGHT_ARRAY_STRIDE_OES, GL_WEIGHT_ARRAY_BUFFER_BINDING_OES },
            { 0, GL_NORMAL_ARRAY_TYPE, GL_NORMAL_ARRAY_STRIDE, GL_NORMAL_ARRAY_BUFFER_BINDING },
        };
        const unsigned slots[] = { GL1_SLOT_MATRIX_INDEX, GL1_SLOT_WEIGHT, GL1_SLOT_NORMAL };
        for (unsigned i = 0; i < G_N_ELEMENTS(slots); ++i) {
            const Gl1Array *array = &c->arr[slots[i]];
            if (name && name == attributes[i][0]) scalar = array->size;
            else if (name == attributes[i][1]) {
                scalar = array->type ? array->type : i == 0 ? GL_UNSIGNED_BYTE : GL_FLOAT;
                type = FIXED_QUERY_ENUM;
            } else if (name == attributes[i][2]) scalar = array->stride;
            else if (name == attributes[i][3]) scalar = gl2_guest(c, GL2_N_BUF, array->buf);
            else continue;
            fixed_write_values(s, address, fn, &scalar, 1, type);
            return true;
        }
        return false;
    }
    }
    fixed_write_values(s, address, fn, values, count, type);
    return true;
}

static int fixed_call(SyborgGlState *s, Gl2HostCtx *c, uint32_t fn, const uint32_t *a, size_t n)
{
    ScreenplayFixed *g = &c->g1->fixed;
    const unsigned stack = g->matrix_mode == GL_MODELVIEW ? FIXED_MODELVIEW :
        g->matrix_mode == GL_PROJECTION ? FIXED_PROJECTION : FIXED_TEXTURE0 + g->active_texture;
    const bool palette_mode = g->matrix_mode == GL1_MATRIX_PALETTE;
    GLfloat *m = palette_mode ? c->g1->pal[c->g1->palCur] : fixed_matrix(g, stack);
    switch (fn) {
    case GL1_FN_glActiveTexture:
    case GL1_FN_glClientActiveTexture:
        if (n < 1 || a[0] < GL_TEXTURE0 || a[0] > GL_TEXTURE1) return fixed_error(c, GL_INVALID_ENUM);
        if (fn == GL1_FN_glClientActiveTexture) g->client_texture = a[0] - GL_TEXTURE0;
        else { g->active_texture = a[0] - GL_TEXTURE0; glActiveTexture(a[0]); }
        return 0;
    case GL1_FN_glEnable:
    case GL1_FN_glDisable: {
        if (n < 1) break;
        GLboolean *cap = fixed_cap(g, a[0]);
        const unsigned light = a[0] - GL_LIGHT0;
        const bool enabled = fn == GL1_FN_glEnable;
        if (cap) {
            *cap = enabled;
            if (a[0] == GL_COLOR_MATERIAL && enabled) fixed_track_color(g);
        } else if (light < FIXED_LIGHTS) {
            if (enabled) g->lights |= 1u << light;
            else g->lights &= ~(1u << light);
        }
        else return gl2_call_1(s, c, fn == GL1_FN_glEnable ? GL2_FN_glEnable : GL2_FN_glDisable, a, n);
        return 0;
    }
    case GL1_FN_glIsEnabled: {
        if (n < 1) break;
        GLboolean value;
        if (fixed_enabled(c, a[0], &value)) return gles_ret(s, value);
        break;
    }
    case GL1_FN_glLightf: case GL1_FN_glLightx: case GL1_FN_glLightfv: case GL1_FN_glLightxv:
    case GL1_FN_glGetLightfv: case GL1_FN_glGetLightxv:
        return fixed_light(s, c, fn, a, n);
    case GL1_FN_glMaterialf: case GL1_FN_glMaterialx: case GL1_FN_glMaterialfv: case GL1_FN_glMaterialxv:
    case GL1_FN_glGetMaterialfv: case GL1_FN_glGetMaterialxv:
        return fixed_material(s, c, fn, a, n);
    case GL1_FN_glLightModelf: case GL1_FN_glLightModelx: case GL1_FN_glLightModelfv: case GL1_FN_glLightModelxv:
        return fixed_light_model(s, c, fn, a, n);
    case GL1_FN_glFogf: case GL1_FN_glFogx: case GL1_FN_glFogfv: case GL1_FN_glFogxv:
        return fixed_fog(s, c, fn, a, n);
    case GL1_FN_glHint:
        if (n >= 2 && a[0] == GL_FOG_HINT) {
            if (a[1] != GL_DONT_CARE && a[1] != GL_FASTEST && a[1] != GL_NICEST)
                return fixed_error(c, GL_INVALID_ENUM);
            g->fog_hint = a[1];
            return 0;
        }
        break;
    case GL1_FN_glShadeModel:
        if (n < 1 || (a[0] != GL_FLAT && a[0] != GL_SMOOTH)) return fixed_error(c, GL_INVALID_ENUM);
        g->shade_model = a[0];
        return 0;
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
        if (g->color_material) fixed_track_color(g);
        return 0;
    case GL1_FN_glNormal3f:
    case GL1_FN_glNormal3x:
        if (n < 3) break;
        for (unsigned i = 0; i < 3; ++i)
            g->normal[i] = fn == GL1_FN_glNormal3x ? fx2f(a[i]) : U2F(a[i]);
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
    case GL1_FN_glNormalPointer:
        if (n < 3) break;
        if (a[0] != GL_FLOAT && a[0] != GL_FIXED && a[0] != GL_BYTE && a[0] != GL_SHORT)
            return fixed_error(c, GL_INVALID_ENUM);
        if ((int32_t)a[1] < 0) return fixed_error(c, GL_INVALID_VALUE);
        gles_pointer(c, GL1_SLOT_NORMAL, 3, a[0], true, a[1], a[2]);
        return 0;
    case GL1_FN_glMatrixIndexPointerOES: case GL1_FN_glWeightPointerOES: {
        if (n < 4) break;
        const bool index = fn == GL1_FN_glMatrixIndexPointerOES;
        if (index ? a[1] != GL_UNSIGNED_BYTE : a[1] != GL_FLOAT && a[1] != GL_FIXED)
            return fixed_error(c, GL_INVALID_ENUM);
        if (a[0] < 1 || a[0] > GL1_MAX_VERTEX_UNITS || (int32_t)a[2] < 0)
            return fixed_error(c, GL_INVALID_VALUE);
        gles_pointer(c, index ? GL1_SLOT_MATRIX_INDEX : GL1_SLOT_WEIGHT, a[0], a[1], false, a[2], a[3]);
        return 0;
    }
    case GL1_FN_glGetPointerv: {
        if (n < 2) break;
        int slot;
        switch (a[0]) {
        case GL_VERTEX_ARRAY_POINTER: slot = GL1_SLOT_VERTEX; break;
        case GL_NORMAL_ARRAY_POINTER: slot = GL1_SLOT_NORMAL; break;
        case GL_COLOR_ARRAY_POINTER: slot = GL1_SLOT_COLOR; break;
        case GL_TEXTURE_COORD_ARRAY_POINTER: slot = GL1_SLOT_TEXCOORD0 + g->client_texture; break;
        case GL_MATRIX_INDEX_ARRAY_POINTER_OES: slot = GL1_SLOT_MATRIX_INDEX; break;
        case GL_WEIGHT_ARRAY_POINTER_OES: slot = GL1_SLOT_WEIGHT; break;
        default: return fixed_error(c, GL_INVALID_ENUM);
        }
        const Gl1Array *array = &c->arr[slot];
        const uint32_t pointer = array->buf ? array->off : array->va;
        gles_put(s, a[1], &pointer, sizeof(pointer));
        return 0;
    }
    case GL1_FN_glDrawArrays:
    case GL1_FN_glDrawElements:
        fixed_draw(s, c, fn == GL1_FN_glDrawElements, a, n);
        return 0;
    case GL1_FN_glMatrixMode:
        if (n < 1 || (a[0] != GL_MODELVIEW && a[0] != GL_PROJECTION && a[0] != GL_TEXTURE && a[0] != GL1_MATRIX_PALETTE))
            return fixed_error(c, GL_INVALID_ENUM);
        g->matrix_mode = a[0];
        return 0;
    case GL1_FN_glLoadIdentity: m4_identity(m); return 0;
    case GL1_FN_glCurrentPaletteMatrixOES:
        if (n < 1 || a[0] >= GL1_MAX_PALETTE_MATRICES) return fixed_error(c, GL_INVALID_VALUE);
        c->g1->palCur = a[0];
        return 0;
    case GL1_FN_glLoadPaletteFromModelViewMatrixOES:
        memcpy(c->g1->pal[c->g1->palCur], fixed_matrix(g, FIXED_MODELVIEW), 16 * sizeof(GLfloat));
        return 0;
    case GL1_FN_glPushMatrix:
        if (palette_mode) return fixed_error(c, GL_INVALID_OPERATION);
        if (g->top[stack] + 1 == FIXED_STACK_DEPTH) return fixed_error(c, GL_STACK_OVERFLOW);
        ++g->top[stack];
        memcpy(fixed_matrix(g, stack), m, 16 * sizeof(GLfloat));
        return 0;
    case GL1_FN_glPopMatrix:
        if (palette_mode) return fixed_error(c, GL_INVALID_OPERATION);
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
    case GL1_FN_glGetBooleanv: case GL1_FN_glGetIntegerv: case GL1_FN_glGetFloatv: case GL1_FN_glGetFixedv:
        if (n >= 2 && fixed_query(s, c, a[0], a[1], fn)) return 0;
        break;
    }
    if (fn < GL1_FN_COUNT && fixed_common[fn]) return gl2_call_1(s, c, fixed_common[fn], a, n);
    return fixed_error(c, GL_INVALID_OPERATION);
}
