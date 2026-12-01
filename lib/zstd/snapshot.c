#include "zstd.c"

enum { SNAPSHOT_BLOCK_LIMIT = 1024 * 1024, SNAPSHOT_LEVEL = 1 };

typedef struct SnapshotZstd {
    void *context;
    unsigned char *input;
    unsigned char *output;
} SnapshotZstd;

SnapshotZstd *state_zstd_create(int encode)
{
    /* Static contexts keep compression from growing Wasm memory after
       snapshot metadata and device buffers have captured views into it. */
    size_t size = encode ? ZSTD_estimateCCtxSize(SNAPSHOT_LEVEL) : ZSTD_estimateDCtxSize();
    if(ZSTD_isError(size)) return NULL;
    size = (size + 7) & ~(size_t)7;
    size_t prefix = (sizeof(SnapshotZstd) + 7) & ~(size_t)7;
    SnapshotZstd *codec = ZSTD_malloc(prefix + size + SNAPSHOT_BLOCK_LIMIT + ZSTD_compressBound(SNAPSHOT_BLOCK_LIMIT));
    if(!codec) return NULL;
    unsigned char *workspace = (unsigned char *)codec + prefix;
    codec->context = encode ? (void *)ZSTD_initStaticCCtx(workspace, size) : (void *)ZSTD_initStaticDCtx(workspace, size);
    if(!codec->context)
    {
        ZSTD_free(codec);
        return NULL;
    }
    codec->input = workspace + size;
    codec->output = codec->input + SNAPSHOT_BLOCK_LIMIT;
    return codec;
}

void state_zstd_destroy(SnapshotZstd *codec) { ZSTD_free(codec); }
unsigned char *state_zstd_input(SnapshotZstd *codec) { return codec->input; }
unsigned char *state_zstd_output(SnapshotZstd *codec) { return codec->output; }

size_t state_zstd_encode(SnapshotZstd *codec, size_t size)
{
    if(!size || size > SNAPSHOT_BLOCK_LIMIT) return 0;
    size_t result = ZSTD_compressCCtx(codec->context, codec->output, ZSTD_compressBound(size),
        codec->input, size, SNAPSHOT_LEVEL);
    return ZSTD_isError(result) ? 0 : result;
}

size_t state_zstd_decode(SnapshotZstd *codec, size_t encoded, size_t raw)
{
    if(!encoded || encoded >= raw || raw > SNAPSHOT_BLOCK_LIMIT) return 0;
    ZSTD_frameHeader header;
    if(ZSTD_getFrameHeader(&header, codec->input, encoded) != 0 || header.frameType != ZSTD_frame ||
        header.dictID != 0 || header.windowSize > SNAPSHOT_BLOCK_LIMIT || header.frameContentSize != raw ||
        ZSTD_findFrameCompressedSize(codec->input, encoded) != encoded) return 0;
    size_t result = ZSTD_decompressDCtx(codec->context, codec->output, raw, codec->input, encoded);
    return result == raw ? result : 0;
}
