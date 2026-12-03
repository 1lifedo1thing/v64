/* SPDX-License-Identifier: GPL-2.0-or-later */
static int32_t fixed_integer(double value)
{
    if (isnan(value)) return 0;
    if (value >= INT32_MAX) return INT32_MAX;
    if (value <= INT32_MIN) return INT32_MIN;
    return (int32_t)value;
}

typedef enum { FIXED_QUERY_NUMBER, FIXED_QUERY_ENUM, FIXED_QUERY_COMPONENT } FixedQuery;

static void fixed_write_values(SyborgGlState *s, uint32_t address, uint32_t fn,
                               const GLfloat *values, unsigned count, FixedQuery type)
{
    if (fn == GL1_FN_glGetBooleanv) {
        GLboolean bits[16];
        for (unsigned i = 0; i < count; ++i) bits[i] = values[i] != 0;
        gles_put(s, address, bits, count);
    } else if (fn == GL1_FN_glGetFixedv || fn == GL1_FN_glGetLightxv ||
               fn == GL1_FN_glGetMaterialxv || fn == GL1_FN_glGetIntegerv) {
        int32_t ints[16];
        for (unsigned i = 0; i < count; ++i) {
            double value = values[i];
            if (fn == GL1_FN_glGetIntegerv) {
                // GLES 1.1 §6.1.2 converts color and normal components to signed normalized integers.
                if (type == FIXED_QUERY_COMPONENT) value = (UINT32_MAX * value - 1) * 0.5;
                else value = round(value);
            } else if (type != FIXED_QUERY_ENUM) {
                value *= 65536.0;
            }
            ints[i] = fixed_integer(value);
        }
        gles_put(s, address, ints, count * sizeof(int32_t));
    } else {
        gles_put(s, address, values, count * sizeof(GLfloat));
    }
}

static bool fixed_read_values(SyborgGlState *s, const uint32_t *argument, unsigned count,
                              bool vector, bool fixed, GLfloat *values)
{
    if (!vector && count != 1) return false;
    const uint32_t *words = vector ? gles_in(s, *argument, (size_t)count * 4) : argument;
    if (!words) return false;
    for (unsigned i = 0; i < count; ++i) {
        uint32_t word;
        memcpy(&word, (const uint8_t *)words + i * 4, sizeof(word));
        values[i] = fixed ? fx2f(word) : U2F(word);
    }
    return true;
}

static GLfloat *fixed_light_parameter(ScreenplayFixed *g, unsigned light, GLenum name)
{
    switch (name) {
    case GL_AMBIENT: return g->light_ambient[light];
    case GL_DIFFUSE: return g->light_diffuse[light];
    case GL_SPECULAR: return g->light_specular[light];
    case GL_POSITION: return g->light_position[light];
    case GL_SPOT_DIRECTION: return g->light_spot[light];
    case GL_SPOT_CUTOFF: return &g->light_spot[light][3];
    case GL_SPOT_EXPONENT: return &g->light_attenuation[light][3];
    case GL_CONSTANT_ATTENUATION: return &g->light_attenuation[light][0];
    case GL_LINEAR_ATTENUATION: return &g->light_attenuation[light][1];
    case GL_QUADRATIC_ATTENUATION: return &g->light_attenuation[light][2];
    default: return NULL;
    }
}

static GLfloat *fixed_material_parameter(ScreenplayFixed *g, GLenum name)
{
    switch (name) {
    case GL_AMBIENT: case GL_AMBIENT_AND_DIFFUSE: return g->material_ambient;
    case GL_DIFFUSE: return g->material_diffuse;
    case GL_SPECULAR: return g->material_specular;
    case GL_EMISSION: return g->material_emission;
    case GL_SHININESS: return &g->shininess;
    default: return NULL;
    }
}

static int fixed_light(SyborgGlState *s, Gl2HostCtx *c, uint32_t fn, const uint32_t *a, size_t n)
{
    if (n < 3) return fixed_error(c, GL_INVALID_OPERATION);
    ScreenplayFixed *g = &c->g1->fixed;
    const unsigned light = a[0] - GL_LIGHT0;
    if (light >= FIXED_LIGHTS) return fixed_error(c, GL_INVALID_ENUM);
    const GLenum name = a[1];
    GLfloat *parameter = fixed_light_parameter(g, light, name);
    if (!parameter) return fixed_error(c, GL_INVALID_ENUM);
    const unsigned count = gl1_count_light(name);
    if (fn == GL1_FN_glGetLightfv || fn == GL1_FN_glGetLightxv) {
        fixed_write_values(s, a[2], fn, parameter, count, FIXED_QUERY_NUMBER);
        return 0;
    }
    const bool vector = fn == GL1_FN_glLightfv || fn == GL1_FN_glLightxv;
    if (!vector && count != 1) return fixed_error(c, GL_INVALID_ENUM);
    GLfloat values[4];
    if (!fixed_read_values(s, a + 2, count, vector, fn == GL1_FN_glLightx || fn == GL1_FN_glLightxv, values))
        return fixed_error(c, GL_INVALID_OPERATION);
    const GLfloat value = values[0];
    if ((name == GL_SPOT_EXPONENT && (value < 0 || value > 128)) ||
        (name == GL_SPOT_CUTOFF && value != 180 && (value < 0 || value > 90)) ||
        ((name == GL_CONSTANT_ATTENUATION || name == GL_LINEAR_ATTENUATION || name == GL_QUADRATIC_ATTENUATION) && value < 0))
        return fixed_error(c, GL_INVALID_VALUE);
    if (name == GL_POSITION || name == GL_SPOT_DIRECTION) {
        const GLfloat *modelview = fixed_matrix(g, FIXED_MODELVIEW);
        for (unsigned row = 0; row < count; ++row) {
            parameter[row] = 0;
            for (unsigned col = 0; col < count; ++col) parameter[row] += modelview[col * 4 + row] * values[col];
        }
    } else {
        memcpy(parameter, values, count * sizeof(GLfloat));
    }
    return 0;
}

static int fixed_material(SyborgGlState *s, Gl2HostCtx *c, uint32_t fn, const uint32_t *a, size_t n)
{
    if (n < 3) return fixed_error(c, GL_INVALID_OPERATION);
    ScreenplayFixed *g = &c->g1->fixed;
    const bool query = fn == GL1_FN_glGetMaterialfv || fn == GL1_FN_glGetMaterialxv;
    const GLenum name = a[1], face = a[0];
    if (query ? (face != GL_FRONT && face != GL_BACK) || name == GL_AMBIENT_AND_DIFFUSE : face != GL_FRONT_AND_BACK)
        return fixed_error(c, GL_INVALID_ENUM);
    GLfloat *parameter = fixed_material_parameter(g, name);
    if (!parameter) return fixed_error(c, GL_INVALID_ENUM);
    const unsigned count = gl1_count_material(name);
    if (query) {
        fixed_write_values(s, a[2], fn, parameter, count, FIXED_QUERY_NUMBER);
        return 0;
    }
    const bool vector = fn == GL1_FN_glMaterialfv || fn == GL1_FN_glMaterialxv;
    if (!vector && count != 1) return fixed_error(c, GL_INVALID_ENUM);
    GLfloat values[4];
    if (!fixed_read_values(s, a + 2, count, vector, fn == GL1_FN_glMaterialx || fn == GL1_FN_glMaterialxv, values))
        return fixed_error(c, GL_INVALID_OPERATION);
    if (name == GL_SHININESS && (values[0] < 0 || values[0] > 128)) return fixed_error(c, GL_INVALID_VALUE);
    if (!g->color_material || (name != GL_AMBIENT && name != GL_DIFFUSE && name != GL_AMBIENT_AND_DIFFUSE)) {
        memcpy(parameter, values, count * sizeof(GLfloat));
        if (name == GL_AMBIENT_AND_DIFFUSE) memcpy(g->material_diffuse, values, sizeof(values));
    }
    return 0;
}

static int fixed_light_model(SyborgGlState *s, Gl2HostCtx *c, uint32_t fn, const uint32_t *a, size_t n)
{
    if (n < 2) return fixed_error(c, GL_INVALID_OPERATION);
    ScreenplayFixed *g = &c->g1->fixed;
    const GLenum name = a[0];
    const bool vector = fn == GL1_FN_glLightModelfv || fn == GL1_FN_glLightModelxv;
    if (name != GL_LIGHT_MODEL_TWO_SIDE && (name != GL_LIGHT_MODEL_AMBIENT || !vector))
        return fixed_error(c, GL_INVALID_ENUM);
    GLfloat values[4];
    if (!fixed_read_values(s, a + 1, gl1_count_lightmodel(name), vector,
                           fn == GL1_FN_glLightModelx || fn == GL1_FN_glLightModelxv, values))
        return fixed_error(c, GL_INVALID_OPERATION);
    if (name == GL_LIGHT_MODEL_TWO_SIDE) g->two_sided = values[0] != 0;
    else memcpy(g->scene_ambient, values, sizeof(values));
    return 0;
}

static int fixed_fog(SyborgGlState *s, Gl2HostCtx *c, uint32_t fn, const uint32_t *a, size_t n)
{
    if (n < 2) return fixed_error(c, GL_INVALID_OPERATION);
    ScreenplayFixed *g = &c->g1->fixed;
    const GLenum name = a[0];
    const bool vector = fn == GL1_FN_glFogfv || fn == GL1_FN_glFogxv;
    const bool fixed = fn == GL1_FN_glFogx || fn == GL1_FN_glFogxv;
    GLfloat values[4];
    if (!vector && name == GL_FOG_COLOR) return fixed_error(c, GL_INVALID_ENUM);
    if (name == GL_FOG_MODE && fixed) {
        const uint32_t *word = vector ? gles_in(s, a[1], sizeof(uint32_t)) : a + 1;
        if (!word) return fixed_error(c, GL_INVALID_OPERATION);
        uint32_t mode;
        memcpy(&mode, word, sizeof(mode));
        values[0] = mode;
    } else if (!fixed_read_values(s, a + 1, gl1_count_fog(name), vector, fixed, values)) {
        return fixed_error(c, GL_INVALID_OPERATION);
    }
    switch (name) {
    case GL_FOG_MODE:
        if (values[0] != GL_LINEAR && values[0] != GL_EXP && values[0] != GL_EXP2)
            return fixed_error(c, GL_INVALID_ENUM);
        g->fog_mode = (GLenum)values[0];
        break;
    case GL_FOG_DENSITY:
        if (values[0] < 0) return fixed_error(c, GL_INVALID_VALUE);
        g->fog_density = values[0];
        break;
    case GL_FOG_START: g->fog_start = values[0]; break;
    case GL_FOG_END: g->fog_end = values[0]; break;
    case GL_FOG_COLOR:
        for (unsigned i = 0; i < 4; ++i) g->fog_color[i] = fminf(1, fmaxf(0, values[i]));
        break;
    default: return fixed_error(c, GL_INVALID_ENUM);
    }
    return 0;
}
