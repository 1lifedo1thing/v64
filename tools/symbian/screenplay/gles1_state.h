/* SPDX-License-Identifier: GPL-2.0-or-later */
enum { FIXED_MODELVIEW, FIXED_PROJECTION, FIXED_TEXTURE0, FIXED_TEXTURE1, FIXED_MATRICES, FIXED_STACK_DEPTH = 32 };
enum { FIXED_LIGHTS = 8 };

typedef struct {
    GLfloat matrix[FIXED_MATRICES][FIXED_STACK_DEPTH][16];
    unsigned top[FIXED_MATRICES];
    GLenum matrix_mode, env[2], alpha_func, fog_mode, fog_hint, shade_model;
    unsigned active_texture, client_texture;
    GLboolean texture[2], alpha_test, palette, lighting, two_sided, color_material, normalize, rescale, fog;
    GLfloat color[4], alpha_ref;
    GLfloat normal[3], scene_ambient[4], fog_color[4], fog_density, fog_start, fog_end;
    GLfloat material_ambient[4], material_diffuse[4], material_specular[4], material_emission[4], shininess;
    unsigned lights;
    GLfloat light_ambient[FIXED_LIGHTS][4], light_diffuse[FIXED_LIGHTS][4], light_specular[FIXED_LIGHTS][4];
    GLfloat light_position[FIXED_LIGHTS][4], light_spot[FIXED_LIGHTS][4], light_attenuation[FIXED_LIGHTS][4];
} ScreenplayFixed;

static void fixed_init(ScreenplayFixed *fixed)
{
    fixed->matrix_mode = GL_MODELVIEW;
    fixed->env[0] = fixed->env[1] = GL_MODULATE;
    fixed->alpha_func = GL_ALWAYS;
    fixed->fog_mode = GL_EXP;
    fixed->fog_hint = GL_DONT_CARE;
    fixed->shade_model = GL_SMOOTH;
    fixed->fog_density = fixed->fog_end = 1;
    fixed->normal[2] = 1;
    for (unsigned i = 0; i < 3; ++i) {
        fixed->scene_ambient[i] = fixed->material_ambient[i] = .2f;
        fixed->material_diffuse[i] = .8f;
        fixed->light_diffuse[0][i] = fixed->light_specular[0][i] = 1;
    }
    fixed->scene_ambient[3] = fixed->material_ambient[3] = fixed->material_diffuse[3] =
        fixed->material_specular[3] = fixed->material_emission[3] = 1;
    for (unsigned i = 0; i < FIXED_LIGHTS; ++i) {
        fixed->light_ambient[i][3] = fixed->light_diffuse[i][3] = fixed->light_specular[i][3] = 1;
        fixed->light_position[i][2] = 1;
        fixed->light_spot[i][2] = -1;
        fixed->light_spot[i][3] = 180;
        fixed->light_attenuation[i][0] = 1;
    }
    for (unsigned i = 0; i < 4; i++) fixed->color[i] = 1;
    for (unsigned i = 0; i < FIXED_MATRICES; i++)
        for (unsigned j = 0; j < 16; j += 5) fixed->matrix[i][0][j] = 1;
}
