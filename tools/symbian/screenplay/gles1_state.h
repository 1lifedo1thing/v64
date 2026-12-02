/* SPDX-License-Identifier: GPL-2.0-or-later */
enum { FIXED_MODELVIEW, FIXED_PROJECTION, FIXED_TEXTURE0, FIXED_TEXTURE1, FIXED_MATRICES, FIXED_STACK_DEPTH = 32 };
typedef struct {
    GLfloat matrix[FIXED_MATRICES][FIXED_STACK_DEPTH][16];
    unsigned top[FIXED_MATRICES];
    GLenum matrix_mode, env[2], alpha_func;
    unsigned active_texture, client_texture;
    GLboolean texture[2], alpha_test;
    GLfloat color[4], alpha_ref;
} ScreenplayFixed;

static void fixed_init(ScreenplayFixed *fixed)
{
    fixed->matrix_mode = GL_MODELVIEW;
    fixed->env[0] = fixed->env[1] = GL_MODULATE;
    fixed->alpha_func = GL_ALWAYS;
    for (unsigned i = 0; i < 4; i++) fixed->color[i] = 1;
    for (unsigned i = 0; i < FIXED_MATRICES; i++)
        for (unsigned j = 0; j < 16; j += 5) fixed->matrix[i][0][j] = 1;
}
