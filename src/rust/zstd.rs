use std::alloc;

extern "C" {
    fn ZSTD_createDStream() -> u32;
    fn ZSTD_freeDStream(ctx: u32) -> u32;
    fn ZSTD_decompressStream_simpleArgs(
        ctx: u32,
        dst: *mut u8,
        dstCapacity: u32,
        dstPos: *mut u32,
        src: *const u8,
        srcSize: u32,
        srcPos: *mut u32,
    ) -> u32;

    fn ZSTD_isError(err: u32) -> u32;
    fn ZSTD_findDecompressedSize(src: *const u8, size: u32) -> u64;

    fn state_zstd_create(encode: i32) -> u32;
    fn state_zstd_destroy(codec: u32);
    fn state_zstd_input(codec: u32) -> *mut u8;
    fn state_zstd_output(codec: u32) -> *const u8;
    fn state_zstd_encode(codec: u32, length: u32) -> u32;
    fn state_zstd_decode(codec: u32, encoded: u32, raw: u32) -> u32;
}

const MALLOC_ALIGN: usize = 16;

// malloc and free are needed by the zstd library
#[no_mangle]
pub unsafe fn v86_malloc(size: u32) -> u32 {
    let Some(total) = (size as usize).checked_add(MALLOC_ALIGN)
    else {
        return 0;
    };
    let Ok(layout) = alloc::Layout::from_size_align(total, MALLOC_ALIGN)
    else {
        return 0;
    };
    let addr = alloc::alloc(layout);
    if addr.is_null() {
        return 0;
    }
    *(addr as *mut u32) = size;
    addr.add(MALLOC_ALIGN) as u32
}
#[no_mangle]
pub unsafe fn v86_calloc(count: u32, size: u32) -> u32 {
    let Some(length) = count.checked_mul(size)
    else {
        return 0;
    };
    let ptr = v86_malloc(length);
    if ptr != 0 {
        std::ptr::write_bytes(ptr as *mut u8, 0, length as usize);
    }
    ptr
}
#[no_mangle]
pub unsafe fn v86_free(addr: u32) {
    if addr == 0 {
        return;
    }
    let base = (addr as *mut u8).sub(MALLOC_ALIGN);
    let size = *(base as *const u32);
    let layout =
        alloc::Layout::from_size_align(size as usize + MALLOC_ALIGN, MALLOC_ALIGN).unwrap();
    alloc::dealloc(base, layout)
}

pub struct ZstdContext {
    ctx: u32,
    src: *mut u8,
    src_size: u32,
    src_pos: u32,
}

#[no_mangle]
pub unsafe fn zstd_create_ctx(src_size: u32) -> *mut ZstdContext {
    if src_size == 0 {
        return std::ptr::null_mut();
    }
    let src = alloc::alloc(alloc::Layout::from_size_align(src_size as usize, 1).unwrap());
    if src.is_null() {
        return std::ptr::null_mut();
    }
    let ctx = ZSTD_createDStream();
    if ctx == 0 {
        alloc::dealloc(
            src,
            alloc::Layout::from_size_align(src_size as usize, 1).unwrap(),
        );
        return std::ptr::null_mut();
    }
    Box::into_raw(Box::new(ZstdContext {
        ctx,
        src,
        src_size,
        src_pos: 0,
    }))
}

#[no_mangle]
pub unsafe fn zstd_get_src_ptr(ctx: *mut ZstdContext) -> *mut u8 { (*ctx).src }

#[no_mangle]
pub unsafe fn zstd_free_ctx(ctx: *mut ZstdContext) {
    let ctx = Box::from_raw(ctx);
    alloc::dealloc(
        ctx.src,
        alloc::Layout::from_size_align(ctx.src_size as usize, 1).unwrap(),
    );
    ZSTD_freeDStream(ctx.ctx);
}

#[no_mangle]
pub unsafe fn zstd_content_size(ctx: *mut ZstdContext) -> u32 {
    u32::try_from(ZSTD_findDecompressedSize((*ctx).src, (*ctx).src_size)).unwrap_or(0)
}

#[no_mangle]
pub unsafe fn zstd_read(ctx: *mut ZstdContext, length: u32) -> *mut u8 {
    let dst = alloc::alloc(alloc::Layout::from_size_align(length.max(1) as usize, 1).unwrap());
    if dst.is_null() {
        return dst;
    }
    let mut dst_pos = 0;
    let result = ZSTD_decompressStream_simpleArgs(
        (*ctx).ctx,
        dst,
        length,
        &mut dst_pos,
        (*ctx).src,
        (*ctx).src_size,
        &mut (*ctx).src_pos,
    );
    if ZSTD_isError(result) != 0 {
        dbg_log!(
            "ZSTD_decompressStream_simpleArgs returned error: {}",
            result
        );
        zstd_read_free(dst, length);
        return std::ptr::null_mut::<u8>();
    }
    if dst_pos != length {
        zstd_read_free(dst, length);
        return std::ptr::null_mut::<u8>();
    }
    dst
}
#[no_mangle]
pub unsafe fn zstd_read_free(ptr: *mut u8, length: u32) {
    alloc::dealloc(
        ptr,
        alloc::Layout::from_size_align(length.max(1) as usize, 1).unwrap(),
    );
}

#[no_mangle]
pub unsafe fn snapshot_zstd_create(encode: i32) -> u32 { state_zstd_create(encode) }
#[no_mangle]
pub unsafe fn snapshot_zstd_destroy(codec: u32) { state_zstd_destroy(codec); }
#[no_mangle]
pub unsafe fn snapshot_zstd_input(codec: u32) -> *mut u8 { state_zstd_input(codec) }
#[no_mangle]
pub unsafe fn snapshot_zstd_output(codec: u32) -> *const u8 { state_zstd_output(codec) }
#[no_mangle]
pub unsafe fn snapshot_zstd_encode(codec: u32, length: u32) -> u32 {
    state_zstd_encode(codec, length)
}
#[no_mangle]
pub unsafe fn snapshot_zstd_decode(codec: u32, encoded: u32, raw: u32) -> u32 {
    state_zstd_decode(codec, encoded, raw)
}
