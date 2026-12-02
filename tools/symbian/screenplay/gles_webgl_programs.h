/* SPDX-License-Identifier: GPL-2.0-or-later */
/* WebGL has only one current program. Keep guest names alive until they
 * cease to be current in every logical context that shares the object. */
static GLuint screenplay_deleted_program(Gl2HostCtx *c, uint32_t program)
{
    return GPOINTER_TO_UINT(g_hash_table_lookup(c->sg->deleted_programs, GUINT_TO_POINTER(program)));
}

static void screenplay_reap_program(Gl2HostCtx *c, uint32_t program)
{
    GLuint host = screenplay_deleted_program(c, program);
    if (!host) return;
    GHashTableIter contexts;
    gpointer key, value;
    g_hash_table_iter_init(&contexts, gl2_ctxs);
    while (g_hash_table_iter_next(&contexts, &key, &value)) {
        const Gl2HostCtx *other = value;
        if (other->sg == c->sg && other->program == program) return;
    }
    glDeleteProgram(host);
    gl2_unmap(c, GL2_N_PROG, program);
    g_hash_table_remove(c->sg->deleted_programs, GUINT_TO_POINTER(program));
}

static void screenplay_delete_program(Gl2HostCtx *c, uint32_t program, GLuint host)
{
    g_hash_table_insert(c->sg->deleted_programs, GUINT_TO_POINTER(program), GUINT_TO_POINTER(host));
    screenplay_reap_program(c, program);
}

static void screenplay_use_program(Gl2HostCtx *c, uint32_t program, GLuint host)
{
    if (program && !host) {
        if (!c->err) c->err = GL_INVALID_VALUE;
        return;
    }
    glUseProgram(host);
    if (c->program == program) return;
    GLint bound = 0;
    glGetIntegerv(GL_CURRENT_PROGRAM, &bound);
    if ((GLuint)bound == host) {
        const uint32_t previous = c->program;
        c->program = program;
        screenplay_reap_program(c, previous);
    }
}
