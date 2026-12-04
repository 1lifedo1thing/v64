/* SPDX-License-Identifier: GPL-2.0-or-later */
/* The logical EGL contexts share WebGL objects. Bindings and switches are
 * context state, so they have to follow the logical context on this host. */
enum { CONTEXT_TEXTURE_UNITS = 64, CONTEXT_VERTEX_ATTRIBUTES = 16 };
static const GLenum context_caps[] = {
    GL_BLEND, GL_CULL_FACE, GL_DEPTH_TEST, GL_DITHER, GL_POLYGON_OFFSET_FILL,
    GL_SAMPLE_ALPHA_TO_COVERAGE, GL_SAMPLE_COVERAGE, GL_SCISSOR_TEST, GL_STENCIL_TEST,
};
typedef struct {
    GLint func, ref, check, mask, fail, zfail, zpass;
} ScreenplayStencil;
typedef struct {
    GLint program, vao, array, element, draw_fb, read_fb, rb, pack_buffer, unpack_buffer;
    GLint pack, unpack, active_texture, texture_2d[CONTEXT_TEXTURE_UNITS], texture_cube[CONTEXT_TEXTURE_UNITS];
    unsigned texture_units;
    GLint viewport[4], scissor[4], depth_func, cull_face, front_face;
    GLint blend_src_rgb, blend_dst_rgb, blend_src_alpha, blend_dst_alpha, blend_eq_rgb, blend_eq_alpha;
    GLint clear_stencil;
    GLboolean caps[G_N_ELEMENTS(context_caps)], color_mask[4], depth_mask, sample_invert;
    GLfloat clear_color[4], blend_color[4], clear_depth, depth_range[2], offset_factor, offset_units, sample_value;
    GLfloat line_width;
    GLfloat constant_attrib[CONTEXT_VERTEX_ATTRIBUTES][4];
    ScreenplayStencil stencil[2];
    GLuint initial_vao;
    GLuint draw_buffers[CONTEXT_VERTEX_ATTRIBUTES + 1]; /* client attributes and the index buffer */
    unsigned errors;
} ScreenplayContext;

static unsigned context_texture_units;

static void context_read(ScreenplayContext *s)
{
#define INT(p, f) glGetIntegerv(p, &s->f)
#define FLOAT(p, f) glGetFloatv(p, &s->f)
    INT(GL_CURRENT_PROGRAM, program); INT(GL_VERTEX_ARRAY_BINDING, vao);
    INT(GL_ARRAY_BUFFER_BINDING, array); INT(GL_ELEMENT_ARRAY_BUFFER_BINDING, element);
    INT(GL_DRAW_FRAMEBUFFER_BINDING, draw_fb); INT(GL_READ_FRAMEBUFFER_BINDING, read_fb);
    INT(GL_RENDERBUFFER_BINDING, rb);
    INT(GL_PACK_ALIGNMENT, pack); INT(GL_UNPACK_ALIGNMENT, unpack);
    INT(GL_PIXEL_PACK_BUFFER_BINDING, pack_buffer); INT(GL_PIXEL_UNPACK_BUFFER_BINDING, unpack_buffer);
    INT(GL_ACTIVE_TEXTURE, active_texture);
    for (unsigned i = 0; i < s->texture_units; i++) {
        glActiveTexture(GL_TEXTURE0 + i);
        INT(GL_TEXTURE_BINDING_2D, texture_2d[i]); INT(GL_TEXTURE_BINDING_CUBE_MAP, texture_cube[i]);
    }
    glActiveTexture(s->active_texture);
    glGetIntegerv(GL_VIEWPORT, s->viewport); glGetIntegerv(GL_SCISSOR_BOX, s->scissor);
    INT(GL_DEPTH_FUNC, depth_func); INT(GL_CULL_FACE_MODE, cull_face); INT(GL_FRONT_FACE, front_face);
    INT(GL_BLEND_SRC_RGB, blend_src_rgb); INT(GL_BLEND_DST_RGB, blend_dst_rgb);
    INT(GL_BLEND_SRC_ALPHA, blend_src_alpha); INT(GL_BLEND_DST_ALPHA, blend_dst_alpha);
    INT(GL_BLEND_EQUATION_RGB, blend_eq_rgb); INT(GL_BLEND_EQUATION_ALPHA, blend_eq_alpha);
    INT(GL_STENCIL_CLEAR_VALUE, clear_stencil);
    INT(GL_STENCIL_FUNC, stencil[0].func); INT(GL_STENCIL_REF, stencil[0].ref);
    INT(GL_STENCIL_VALUE_MASK, stencil[0].check); INT(GL_STENCIL_WRITEMASK, stencil[0].mask);
    INT(GL_STENCIL_FAIL, stencil[0].fail); INT(GL_STENCIL_PASS_DEPTH_FAIL, stencil[0].zfail);
    INT(GL_STENCIL_PASS_DEPTH_PASS, stencil[0].zpass);
    INT(GL_STENCIL_BACK_FUNC, stencil[1].func); INT(GL_STENCIL_BACK_REF, stencil[1].ref);
    INT(GL_STENCIL_BACK_VALUE_MASK, stencil[1].check); INT(GL_STENCIL_BACK_WRITEMASK, stencil[1].mask);
    INT(GL_STENCIL_BACK_FAIL, stencil[1].fail); INT(GL_STENCIL_BACK_PASS_DEPTH_FAIL, stencil[1].zfail);
    INT(GL_STENCIL_BACK_PASS_DEPTH_PASS, stencil[1].zpass);
    for (unsigned i = 0; i < G_N_ELEMENTS(context_caps); i++) s->caps[i] = glIsEnabled(context_caps[i]);
    glGetBooleanv(GL_COLOR_WRITEMASK, s->color_mask); glGetBooleanv(GL_DEPTH_WRITEMASK, &s->depth_mask);
    glGetBooleanv(GL_SAMPLE_COVERAGE_INVERT, &s->sample_invert);
    glGetFloatv(GL_COLOR_CLEAR_VALUE, s->clear_color); glGetFloatv(GL_BLEND_COLOR, s->blend_color);
    glGetFloatv(GL_DEPTH_RANGE, s->depth_range);
    FLOAT(GL_DEPTH_CLEAR_VALUE, clear_depth); FLOAT(GL_POLYGON_OFFSET_FACTOR, offset_factor);
    FLOAT(GL_POLYGON_OFFSET_UNITS, offset_units); FLOAT(GL_SAMPLE_COVERAGE_VALUE, sample_value);
    FLOAT(GL_LINE_WIDTH, line_width);
#undef FLOAT
#undef INT
}

static void context_apply(const ScreenplayContext *s, const ScreenplayContext *old)
{
    glUseProgram(s->program);
    glBindVertexArray(s->vao);
    glBindBuffer(GL_ARRAY_BUFFER, s->array); glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, s->element);
    glBindBuffer(GL_PIXEL_PACK_BUFFER, s->pack_buffer); glBindBuffer(GL_PIXEL_UNPACK_BUFFER, s->unpack_buffer);
    glBindFramebuffer(GL_DRAW_FRAMEBUFFER, s->draw_fb); glBindFramebuffer(GL_READ_FRAMEBUFFER, s->read_fb);
    glBindRenderbuffer(GL_RENDERBUFFER, s->rb);
    glPixelStorei(GL_PACK_ALIGNMENT, s->pack); glPixelStorei(GL_UNPACK_ALIGNMENT, s->unpack);
    // Most contexts only touch a few texture units. Restore the union so
    // unused bindings are cleared when switching away from a busy context.
    unsigned units = old ? MAX(s->texture_units, old->texture_units) : context_texture_units;
    for (unsigned i = 0; i < units; i++) {
        bool tex2d = !old || old->texture_2d[i] != s->texture_2d[i];
        bool cube = !old || old->texture_cube[i] != s->texture_cube[i];
        if (tex2d || cube) glActiveTexture(GL_TEXTURE0 + i);
        if (tex2d) glBindTexture(GL_TEXTURE_2D, s->texture_2d[i]);
        if (cube) glBindTexture(GL_TEXTURE_CUBE_MAP, s->texture_cube[i]);
    }
    glActiveTexture(s->active_texture);
    glViewport(s->viewport[0], s->viewport[1], s->viewport[2], s->viewport[3]);
    glScissor(s->scissor[0], s->scissor[1], s->scissor[2], s->scissor[3]);
    for (unsigned i = 0; i < G_N_ELEMENTS(context_caps); i++) {
        if (s->caps[i]) glEnable(context_caps[i]); else glDisable(context_caps[i]);
    }
    glColorMask(s->color_mask[0], s->color_mask[1], s->color_mask[2], s->color_mask[3]);
    glDepthMask(s->depth_mask); glDepthFunc(s->depth_func);
    glDepthRangef(s->depth_range[0], s->depth_range[1]);
    glClearDepthf(s->clear_depth);
    glCullFace(s->cull_face); glFrontFace(s->front_face);
    glBlendFuncSeparate(s->blend_src_rgb, s->blend_dst_rgb, s->blend_src_alpha, s->blend_dst_alpha);
    glBlendEquationSeparate(s->blend_eq_rgb, s->blend_eq_alpha);
    glBlendColor(s->blend_color[0], s->blend_color[1], s->blend_color[2], s->blend_color[3]);
    glClearColor(s->clear_color[0], s->clear_color[1], s->clear_color[2], s->clear_color[3]);
    glClearStencil(s->clear_stencil);
    for (unsigned i = 0; i < 2; i++) {
        const GLenum face = i ? GL_BACK : GL_FRONT;
        const ScreenplayStencil *t = &s->stencil[i];
        glStencilFuncSeparate(face, t->func, t->ref, t->check);
        glStencilMaskSeparate(face, t->mask);
        glStencilOpSeparate(face, t->fail, t->zfail, t->zpass);
    }
    glPolygonOffset(s->offset_factor, s->offset_units);
    glSampleCoverage(s->sample_value, s->sample_invert);
    glLineWidth(s->line_width);
    for (unsigned i = 0; i < CONTEXT_VERTEX_ATTRIBUTES; ++i) {
        if (!old || memcmp(s->constant_attrib[i], old->constant_attrib[i], sizeof(s->constant_attrib[i])))
            glVertexAttrib4fv(i, s->constant_attrib[i]);
    }
}

static ScreenplayContext *context_new(void)
{
    ScreenplayContext *s = calloc(1, sizeof(*s));
    if (!s) return NULL;
    s->active_texture = GL_TEXTURE0;
    s->texture_units = 1;
    s->pack = s->unpack = 4;
    s->viewport[2] = s->viewport[3] = s->scissor[2] = s->scissor[3] = 1;
    s->caps[3] = GL_TRUE; /* DITHER */
    s->depth_mask = GL_TRUE;
    memset(s->color_mask, GL_TRUE, sizeof(s->color_mask));
    s->depth_func = GL_LESS;
    s->cull_face = GL_BACK;
    s->front_face = GL_CCW;
    s->blend_src_rgb = s->blend_src_alpha = GL_ONE;
    s->blend_eq_rgb = s->blend_eq_alpha = GL_FUNC_ADD;
    s->depth_range[1] = s->clear_depth = s->sample_value = s->line_width = 1;
    for (unsigned i = 0; i < CONTEXT_VERTEX_ATTRIBUTES; ++i) s->constant_attrib[i][3] = 1;
    for (unsigned i = 0; i < 2; i++)
        s->stencil[i] = (ScreenplayStencil){ GL_ALWAYS, 0, -1, -1, GL_KEEP, GL_KEEP, GL_KEEP };
    return s;
}
