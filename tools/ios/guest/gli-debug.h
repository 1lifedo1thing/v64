// EXT_debug_label is observable object state, even without an attached debugger.
// https://registry.khronos.org/OpenGL/extensions/EXT/EXT_debug_label.txt
struct debug_label {
    struct debug_label *next;
    struct context *owner; // Framebuffer names belong to a single context.
    unsigned type, object, length;
    char text[];
};

static int debug_object(struct context *ctx, unsigned type, unsigned object)
{
    unsigned valid;
    switch(type) {
        case 0x1702: valid = driver_glIsTexture(&ctx->driver, object); break;
        case 0x8d40: valid = driver_glIsFramebuffer(&ctx->driver, object); break;
        case 0x8d41: valid = driver_glIsRenderbuffer(&ctx->driver, object); break;
        case 0x9151: valid = driver_glIsBuffer(&ctx->driver, object); break;
        case 0x8b48:
            if(ctx->api != 2) { draw_error(ctx, 0x500); return 0; }
            valid = driver_glIsShader(&ctx->driver, object); break;
        case 0x8b40:
            if(ctx->api != 2) { draw_error(ctx, 0x500); return 0; }
            valid = driver_glIsProgram(&ctx->driver, object); break;
        default: draw_error(ctx, 0x500); return 0;
    }
    if(!valid) draw_error(ctx, 0x502);
    return valid;
}

static struct debug_label **debug_label_slot(struct context *ctx, unsigned type, unsigned object)
{
    struct context *owner = type == 0x8d40 ? ctx : 0;
    struct debug_label **p = &ctx->group->labels;
    while(*p && ((*p)->type != type || (*p)->object != object || (*p)->owner != owner)) p = &(*p)->next;
    return p;
}

static void delete_debug_label(struct context *ctx, unsigned type, unsigned object)
{
    OSSpinLockLock(&lock);
    struct debug_label **p = debug_label_slot(ctx, type, object), *old = *p;
    if(old) { *p = old->next; free(old); }
    OSSpinLockUnlock(&lock);
}

static void label_object(struct context *ctx, unsigned type, unsigned object, int length, const char *text)
{
    if(length < 0) { draw_error(ctx, 0x501); return; }
    if(!debug_object(ctx, type, object)) return;
    if(!text) { delete_debug_label(ctx, type, object); return; }
    usize count = fragment_size(text, length ? length : -1, N90_MAX_PAYLOAD);
    if(count > N90_MAX_PAYLOAD) { draw_error(ctx, 0x505); return; }
    struct debug_label *label = malloc(sizeof(*label) + count + 1);
    if(!label) { draw_error(ctx, 0x505); return; }
    label->owner = type == 0x8d40 ? ctx : 0;
    label->type = type; label->object = object; label->length = count;
    memcpy(label->text, text, count); label->text[count] = 0;
    OSSpinLockLock(&lock);
    struct debug_label **p = debug_label_slot(ctx, type, object), *old = *p;
    label->next = old ? old->next : 0; *p = label; free(old);
    OSSpinLockUnlock(&lock);
}

static void get_object_label(struct context *ctx, unsigned type, unsigned object, int size, int *length, char *text)
{
    if(size < 0) { draw_error(ctx, 0x501); return; }
    if(!debug_object(ctx, type, object)) return;
    OSSpinLockLock(&lock);
    struct debug_label *label = *debug_label_slot(ctx, type, object);
    unsigned count = label ? label->length : 0;
    if(text) {
        count = size ? (count < (unsigned)size ? count : (unsigned)size - 1) : 0;
        if(count) memcpy(text, label->text, count);
        if(size) text[count] = 0;
    }
    if(length) *length = count;
    OSSpinLockUnlock(&lock);
}

static void free_debug_labels(struct group *group, struct context *owner)
{
    struct debug_label **p = &group->labels;
    while(*p) {
        struct debug_label *label = *p;
        if(!owner || label->owner == owner) { *p = label->next; free(label); }
        else p = &label->next;
    }
}

// Core Animation finishes IOSurface textures before handing their storage to
// another consumer. A full-context finish is stronger than an object finish,
// and preserves its completion semantics without inventing a signaled fence.
static void finish_texture_object(struct context *ctx, unsigned type, int object)
{
    if(type != 0x1702 || (object && !driver_glIsTexture(&ctx->driver, (unsigned)object)))
    { draw_error(ctx, 0x502); return; }
    finish_framebuffer(ctx);
    unsigned complete = 0;
    if(!SEND(ctx->driver.connection, v86_Finish) || !gles_read(ctx->driver.connection, &complete, 4) || !complete)
        ctx->driver.ok = 0;
}

static void install_debug_functions(driver_word *table)
{
    table[N90_glLabelObjectEXT - 5] = (driver_word)label_object;
    table[N90_glGetObjectLabelEXT - 5] = (driver_word)get_object_label;
    table[N90_glFinishObjectAPPLE - 5] = (driver_word)finish_texture_object;
}
