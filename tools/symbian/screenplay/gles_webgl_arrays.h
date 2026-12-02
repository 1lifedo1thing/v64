/* SPDX-License-Identifier: GPL-2.0-or-later */
enum { CLIENT_ARRAY_BUDGET = 64u << 20 };

static int screenplay_draw_arrays(SyborgGlState *s, Gl2HostCtx *c, int lo, int hi)
{
    if (lo < 0 || hi < lo) return -1;
    uint64_t staging_bytes = 0;
    for (int i = 0; i < 16; ++i) {
        const struct GlesArray *r = &c->arr[i];
        const int attrib = c->api == 1 ? fixed_attrib(i) : i;
        if (attrib < 0) continue;
        if (!r->enabled) {
            glDisableVertexAttribArray(attrib);
            continue;
        }
        GLuint buffer = r->buf;
        GLenum type = r->type;
        GLsizei stride = r->stride;
        uintptr_t offset = r->off;
        const bool convert = c->api == 1 && type == GL_FIXED;
        if (!buffer || convert) {
            if ((!r->va && !buffer) || r->size < 1 || r->size > 4 || stride < 0) goto invalid;
            const uint64_t elem = r->size * gl1_type_size(type);
            const uint64_t row = stride ? (uint64_t)stride : elem;
            const uint64_t source_start = (buffer ? offset : r->va) + (uint64_t)lo * row;
            const uint64_t source_size = (uint64_t)(hi - lo) * row + elem;
            const uint64_t dest_row = convert ? r->size * sizeof(GLfloat) : row;
            const uint64_t dest_start = (uint64_t)lo * dest_row;
            const uint64_t dest_size = (uint64_t)(hi - lo) * dest_row + (convert ? dest_row : elem);
            staging_bytes += dest_start + dest_size;
            if (staging_bytes > CLIENT_ARRAY_BUDGET || source_size > CLIENT_ARRAY_BUDGET ||
                source_start + source_size > 0x100000000ull) goto invalid;

            uint8_t *readback = buffer ? gl1_read_buffer(buffer, source_start, source_size) : NULL;
            const uint8_t *source = buffer ? readback : gles_in(s, source_start, source_size);
            if (!source) goto invalid;
            const void *upload = source;
            if (convert) {
                GLfloat *converted = gl_tmp(s, dest_size);
                if (!converted) { g_free(readback); goto invalid; }
                for (uint32_t vertex = 0; vertex <= (uint32_t)(hi - lo); ++vertex)
                    for (int component = 0; component < r->size; ++component)
                        converted[vertex * r->size + component] =
                            gl1_comp(source + vertex * row, GL_FIXED, component, false);
                upload = converted;
                stride = 0;
                type = GL_FLOAT;
            }
            buffer = screenplay_draw_buffer(i);
            glBindBuffer(GL_ARRAY_BUFFER, buffer);
            glBufferData(GL_ARRAY_BUFFER, dest_start + dest_size, NULL, GL_STREAM_DRAW);
            glBufferSubData(GL_ARRAY_BUFFER, dest_start, dest_size, upload);
            g_free(readback);
            offset = 0;
        }
        glEnableVertexAttribArray(attrib);
        glBindBuffer(GL_ARRAY_BUFFER, buffer);
        glVertexAttribPointer(attrib, r->size, type, r->norm, stride, (const void *)offset);
    }
    glBindBuffer(GL_ARRAY_BUFFER, c->ab);
    return 0;

invalid:
    glBindBuffer(GL_ARRAY_BUFFER, c->ab);
    if (!c->err) c->err = GL_INVALID_OPERATION;
    gles_bad(s, "draw (a client or fixed vertex array)");
    return -1;
}
