// Real Wasm comparison against the original JS pixel path. No firmware or
// guest assets: both panels see the same RAM, including DART scatter pages.
import assert from "node:assert/strict";
import path from "node:path";
import { V86 } from "../../src/main.js";
import { AppleCLCD, N90_VIDEO } from "../../src/apple/clcd.js";
const emulator = new V86({ cpu_type: "arm32", graphics_adapter: "none", memory_size: 16 << 20,
    autostart: false, log_level: 0, wasm_path: path.resolve(process.env.A64_WASM || "build/v86-arm64.wasm") });
try
{
    await new Promise((resolve, reject) => { emulator.add_listener("emulator-loaded", resolve);emulator.add_listener("emulator-error", reject); });
    const cpu = emulator.v86.cpu, ex = cpu.wm.exports;
    if(ex.a64_video_convert_bgra)
        for(let n=1;n<=9;n++)
        {
            const pointer=ex.a64_video_prepare(n),memory=cpu.wasm_memory.buffer,source=new Uint32Array(memory,pointer,n);
            const input=Array.from({length:n},(_,i)=>[0x00112233,0xff000000,0x80123456,0x00ffffff][i%4]>>>0);
            source.set(input);ex.a64_video_rgb_changed();
            assert.equal(ex.a64_video_convert_bgra(),input.reduce((a,b)=>a|b,0)&0xffffff,"source RGB OR for SIMD tail "+n);
            assert.equal(cpu.wasm_memory.buffer,memory,"conversion must not allocate or detach staging");
            assert.deepEqual(Array.from(source),input.map(p=>(0xff000000|(p&255)<<16|p&0xff00|p>>>16&255)>>>0),"pixel lanes/tail "+n);
            source.set(input);assert.equal(ex.a64_video_rgb_changed(),0,"the comparison shadow remains BGRA");
            source[n-1] ^= 0xff000000;
            assert.equal(ex.a64_video_rgb_changed(),0,"ignore the high byte in SIMD lanes and scalar tails");
            source[n-1] ^= 1;
            assert.equal(ex.a64_video_rgb_changed(),1,"detect a color change at the same position");
        }
    const bytes = N90_VIDEO.stride * N90_VIDEO.height, words = bytes / 4, base = 0x40010000;
    const offset = cpu.ram_offset(base, bytes), data = () => new Uint32Array(cpu.mem8.buffer, cpu.mem8.byteOffset + offset, words);
    let comparisons = 0, conversions = 0;
    if(process.env.A64_SCANOUT_REQUIRE_CONVERT)assert.equal(typeof ex.a64_video_convert_bgra,"function");
    const make = (native,convert=true) => {
        const fake = { mem8: cpu.mem8, ram_offset: cpu.ram_offset.bind(cpu),
            write_blob_physical: cpu.write_blob_physical.bind(cpu), io: { register_mmio() {} },
            wasm_memory: cpu.wasm_memory,
            wm: native ? { exports: { a64_video_prepare: ex.a64_video_prepare,
                a64_video_rgb_changed() { comparisons++;return ex.a64_video_rgb_changed(); },
                ...convert&&ex.a64_video_convert_bgra?{a64_video_convert_bgra(){conversions++;return ex.a64_video_convert_bgra();}}:{} } } : undefined };
        const panel = new AppleCLCD(fake, { add_source() {},set_mode() {},set_size_graphical() {},update_buffer() {} }, { set_line() {} });
        panel.regs[0x4044 >>> 2] = base;
        return panel;
    };
    const fast = make(true), reference = make(false), both = fn => { fn(fast);fn(reference); };
    const render = (now, message) => {
        both(p => p.render(now));
        assert.deepEqual(fast.rgba, reference.rgba, message);
        assert.equal(fast.performance.frames, reference.performance.frames, message + " frame notifications");
        assert.equal(fast.blank, reference.blank, message + " blank detection");
    };
    let seed = 37;const pixels = data();
    for(let i = 0; i < words; i++) { seed = Math.imul(seed, 1664525) + 1013904223 | 0;pixels[i] = seed; }
    render(0, "initial full frame and alpha ignored by the pixel conversion");
    const count = fast.performance.frames;
    render(10, "unchanged frame");assert.equal(fast.performance.frames, count);
    for(const i of [0, 1, 2, 3, 4, 1023, 1024, words - 1])
    {
        data()[i] ^= 0xAA010203;
        render(20 + i, "change in SIMD lane/row/end " + i);
    }
    const visibleFrames = fast.performance.frames, converted = conversions;
    data()[100] ^= 0xFF000000;render(100, "XRGB high-byte change");
    assert.equal(fast.performance.frames, visibleFrames, "invisible changes do not publish or count frames");
    assert.equal(conversions, converted, "invisible changes skip pixel conversion");
    both(p => { p.backlight = 1023;p.invalidate(); });render(200, "fractional backlight preserves clamped rounding");
    both(p => { p.backlight = 0;p.invalidate(); });render(300, "backlight off");
    both(p => { p.backlight = 2047;p.invalidate(); });render(400, "backlight wake forces conversion despite unchanged source");
    const saved = fast.get_state(), savedRAM = cpu.mem8.slice(offset, offset + bytes);
    data().fill(0x12345678);render(500, "frame before restoring RAM");
    cpu.mem8.set(savedRAM, offset);both(p => p.set_state(saved));render(600, "snapshot restore invalidates host display cache");
    cpu.wasm_memory.grow(1);render(700, "fresh Wasm views after memory growth");
    data()[words - 1] ^= 1;render(800, "guest store after memory growth");
    const pages = bytes / 4096;
    both(p => { p.regs[0x4044 >>> 2] = 0x1000;p.translate = a => base + (pages - 1 - ((a - 0x1000) >>> 12)) * 4096 + (a & 4095);p.invalidate(); });
    render(900, "reversed DART pages are gathered into Wasm staging");
    render(910, "unchanged scattered frame");
    data()[0] ^= 0x101010;render(920, "change through scattered mapping");
    const translate = fast.translate, validComparisons = comparisons;
    both(p => { p.translate = a => (a - 0x1000) >>> 12 === 100 ? -1 : translate(a); });
    data()[words - 1] ^= 0x101;
    render(930, "an invalid DART page rejects a partial staging buffer");
    assert.equal(comparisons, validComparisons, "an incomplete frame never updates the native shadow");
    both(p => { p.translate = translate; });render(940, "mapping recovery publishes the complete changed frame");
    data().fill(0);render(1000, "all-black source");
    data()[0] = 0x00123456;render(1010, "black-panel probing remains bounded");
    render(1100, "new CPU pixels are visible at the next probe");
    const before = comparisons;
    fast.cpu.parallel = true;render(1200, "parallel scanout uses private native staging");assert.ok(comparisons > before);
    fast.cpu.parallel = false;
    for(const backlight of [2047, 1023])
    {
        const racing = make(true);
        racing.cpu.parallel = true;
        racing.backlight = backlight;
        data().fill(0x000000FF);
        const compare = racing.cpu.wm.exports.a64_video_rgb_changed;
        let write_after_copy = true;
        racing.cpu.wm.exports.a64_video_rgb_changed = () => {
            const changed = compare();
            // A secondary may change guest RAM after the snapshot was
            // compared. Presentation and the JS shadow must use that same
            // snapshot, including in the fractional-backlight fallback.
            if(write_after_copy) { data()[17] = 0x0000FF00;write_after_copy = false; }
            return changed;
        };
        racing.render(1210);
        const level = backlight === 2047 ? 255 : 127;
        assert.equal(data()[17], 0x0000FF00, "the concurrent-write interleaving was exercised");
        assert.deepEqual([...racing.rgba.subarray(17 * 4, 18 * 4)], [0, 0, level, 255], "present the captured blue pixel");
        assert.equal(racing.shown[17], 0x000000FF, "the JS comparison shadow records the captured pixel");
        const frames = racing.performance.frames;
        racing.render(1220);
        assert.equal(racing.performance.frames, frames + 1, "the later green pixel remains pending for the next scan");
        assert.deepEqual([...racing.rgba.subarray(17 * 4, 18 * 4)], [0, level, 0, 255]);
    }
    assert.ok(comparisons >= 20, "the real comparison API was exercised");
    if(ex.a64_video_convert_bgra)assert.ok(conversions>0,"native pixel conversion was exercised");
    const legacy=make(true,false);legacy.regs[0x4044>>>2]=base;legacy.render(1300);
    reference.regs[0x4044>>>2]=base;reference.invalidate();reference.render(1300);
    assert.deepEqual(legacy.rgba,reference.rgba,"old Wasm cores without conversion keep the original JS path");
    const oldCore = make(true);
    delete oldCore.cpu.wm.exports.a64_video_rgb_changed;
    oldCore.cpu.wm.exports.a64_video_changed = () => 1;
    oldCore.render(1400);
    const oldFrames = oldCore.performance.frames;
    data()[0] ^= 0xff000000;
    oldCore.render(1410);
    assert.equal(oldCore.performance.frames, oldFrames, "an old all-bits Wasm comparison uses the RGB-aware JS fallback");
    const overlay = base + bytes + 4096;
    const layer = new Uint32Array(cpu.mem8.buffer, cpu.mem8.byteOffset + cpu.ram_offset(overlay, 3 * 64), 3 * 16);
    data().fill(0x00204060);
    layer[17] = 0x80401000;
    layer[18] = 0;
    layer[33] = 0xFF019ACD;
    layer[34] = 0x80004000;
    const coord = (x, y) => x << 16 | y;
    both(p => {
        p.performance.frames = 0;
        p.regs[0x4044 >>> 2] = base;
        for(const [offset, value] of [
            [0x1038, 0x300], [0x5040, 1], [0x5044, overlay], [0x5048, 64 | 2],
            [0x5050, coord(1, 1)], [0x5060, coord(3, 3)],
            [0x5054, coord(4, 7)], [0x5064, coord(6, 9)],
        ]) p.regs[offset >>> 2] = value;
    });
    render(1420, "the second UI window is blended after honoring source, destination and stride");
    const at = (x, y) => [...fast.rgba.subarray((y * N90_VIDEO.width + x) * 4, (y * N90_VIDEO.width + x) * 4 + 4)];
    assert.deepEqual(at(4, 7), [80, 48, 48, 255], "premultiplied overlay blends with the underlying color");
    assert.deepEqual(at(5, 7), [32, 64, 96, 255], "a transparent overlay leaves the backdrop intact");
    assert.deepEqual(at(4, 8), [1, 154, 205, 255], "an opaque pixel replaces the backdrop");
    assert.deepEqual(at(5, 8), [16, 96, 48, 255], "the overlay's next row uses its programmed stride");
    render(1430, "unchanged composed frame");
    both(p => p.regs[0x1038 >>> 2] = 0x100);
    render(1440, "disabling the overlay restores the unchanged primary image");
    assert.deepEqual(at(4, 7), [32, 64, 96, 255]);
    if(process.env.A64_SCANOUT_BENCH)
    {
        data().fill(0x00123456);
        both(p => { p.regs[0x4044 >>> 2] = base;p.invalidate();p.render(); });
        const measure = (panel, count) => {
            const start = performance.now();
            for(let i = 0; i < count; i++) panel.render();
            return performance.now() - start;
        };
        measure(reference, 100);measure(fast, 100);
        const results = [];
        for(let round = 0; round < 3; round++)
        {
            const pair = {};
            for(const [name, panel] of round % 2 ? [["wasm", fast], ["js", reference]] : [["js", reference], ["wasm", fast]])
                pair[name] = measure(panel, 600);
            results.push(pair);
        }
        console.log(JSON.stringify({ unchanged_scans: 600, milliseconds: results }));
        const changing=(panel,count)=>{const start=performance.now();for(let i=0;i<count;i++){data()[i%words]^=0x010101;panel.render();} return performance.now()-start;};
        const updates=[];
        for(let round=0;round<3;round++){
            const pair={};for(const [name,panel] of round%2?[["wasm",fast],["staging_js",legacy]]:[["staging_js",legacy],["wasm",fast]])pair[name]=changing(panel,300);
            updates.push(pair);
        }
        console.log(JSON.stringify({ changed_frames:300,milliseconds:updates }));
    }
    if(cpu.wasm_memory.buffer instanceof SharedArrayBuffer)
    {
        ex.parallel_set_active(true);
        try
        {
            assert.ok(ex.a64_video_prepare(words), "the machine owns video staging while AP workers run");
            const concurrent = make(true);
            concurrent.cpu.parallel = true;
            data().fill(0x00445566);
            concurrent.render(1500);
            assert.deepEqual([...concurrent.rgba.subarray(0, 4)], [68, 85, 102, 255]);
        }
        finally { ex.parallel_set_active(false); }
    }
    console.log("PASS: native scanout matches JS for pixels, DART, backlight, restore, memory growth and coherent parallel staging");
}
finally { await emulator.destroy(); }
