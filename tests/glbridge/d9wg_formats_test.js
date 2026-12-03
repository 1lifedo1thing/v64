"use strict";
const assert = require("node:assert/strict");
const F = require("../../src/browser/glbridge/d3d9-webgpu/d9wg_formats.js");
const native = Uint8Array.from([0x33, 0x66, 0x99, 0x80, 0x40, 0x20, 0x10, 0xff]), copied = new Uint8Array(8);
F.expandRowToGPU(21, native, 0, 2, copied, 0);assert.deepEqual(copied, native);
assert.equal(F.formatToGPU(21), "bgra8unorm");assert.equal(F.isRenderableGPUFormat("bgra8unorm"), true);
const readback = new Uint8Array(8);F.packGPUReadbackRow(21, "bgra8unorm", copied, 0, 2, readback, 0);assert.deepEqual(readback, native);
for (const format of [32,33]) {
    assert.equal(F.d3dBytesPerTexel(format),4,"RGBA8 readback has four native bytes");
    for (const gpuFormat of ["rgba8unorm","bgra8unorm"]) {
        const input=Uint8Array.of(0x55,0x55,...(gpuFormat==="rgba8unorm"?[17,34,51,68,85,102,119,136]:[51,34,17,68,119,102,85,136]),0x55,0x55);
        const output=new Uint8Array(14).fill(0xAA);
        F.packGPUReadbackRow(format,gpuFormat,input,2,2,output,3);
        assert.deepEqual([...output.subarray(3,11)],[17,34,51,format===32?68:255,85,102,119,format===32?136:255]);
        assert(output.subarray(0,3).every(v=>v===0xAA));assert(output.subarray(11).every(v=>v===0xAA));
        F.packGPUReadbackRow(format,gpuFormat,input,2,2,output,3,true);
        assert.deepEqual([...output.subarray(3,11)],[17,34,51,68,85,102,119,136],"explicit XRGB-padding readback retains actual alpha bits");
    }
}
const packed = new Uint8Array(65536 * 2), rgba = new Uint8Array(65536 * 4), roundtrip = new Uint8Array(packed.length);
for (let i = 0; i < 65536; i++) new DataView(packed.buffer).setUint16(i * 2, i, true);
F.expandRowToGPU(23, packed, 0, 65536, rgba, 0);
// R=4, G=16, B=4: exact widened bytes, including the replicated low bits.
assert.deepEqual([...rgba.subarray(0x2204 * 4, 0x2204 * 4 + 4)], [33, 65, 33, 255]);
F.packGPUReadbackRow(23, "rgba8unorm", rgba, 0, 65536, roundtrip, 0);assert.deepEqual(roundtrip, packed);
// Exercise each 8-bit channel value, including values between the widened
// RGB565 levels. Row offsets and typed-array offsets need not be aligned.
const colors = new Uint8Array(4 * 256 + 7).subarray(1);
const words = new Uint8Array(2 * 256 + 8).fill(0xaa).subarray(2);
for (let i = 0; i < 256; ++i)
    colors.set([i, 255 - i, i ^ 0x55, 0], 3 + i * 4);
F.packGPUReadbackRow(23, "rgba8unorm", colors, 3, 256, words, 1);
const wordView = new DataView(words.buffer, words.byteOffset, words.byteLength);
for (let i = 0; i < 256; ++i) {
    const quantize = (value, max) => Math.round(value / 255 * max);
    const expected = quantize(i, 31) << 11 | quantize(255 - i, 63) << 5 | quantize(i ^ 0x55, 31);
    assert.equal(wordView.getUint16(1 + i * 2, true), expected);
}
assert.equal(words[0], 0xaa);
assert(words.subarray(513).every(v => v === 0xaa));
const offsetRgba = new Uint8Array(1024 + 7).fill(0xcc).subarray(2);
F.expandRowToGPU(23, words, 1, 256, offsetRgba, 3);
for (let i = 0; i < 256; ++i) {
    const pixel = wordView.getUint16(1 + i * 2, true);
    assert.deepEqual(offsetRgba.subarray(3 + i * 4, 7 + i * 4),
        rgba.subarray(pixel * 4, pixel * 4 + 4));
}
assert(offsetRgba.subarray(0, 3).every(v => v === 0xcc));
assert(offsetRgba.subarray(1027).every(v => v === 0xcc));
const rg16 = new Uint8Array(8);F.expandRowToGPU(34, Uint8Array.of(0xff, 0xff, 0, 0), 0, 1, rg16, 0);
assert.deepEqual([...rg16], [0, 0x3c, 0, 0, 0, 0x3c, 0, 0x3c]);
// Read back exact binary16 channel values with nonzero source/destination
// offsets and sentinels. Quantization follows UNORM16, not byte replication.
for (const format of [34, 36]) {
    const input = new Uint8Array(24), view = new DataView(input.buffer);
    [0x3800,0x3400,0x3c00,0,0x3c00,0x3800,0,0x3c00].forEach((h,i)=>view.setUint16(4+i*2,h,true));
    const output = new Uint8Array(24).fill(0x55), stride=format===34?4:8;
    F.packGPUReadbackRow(format,"rgba16float",input,4,2,output,2);
    const actual=new DataView(output.buffer), expected=format===34?[32768,16384,65535,32768]:[32768,16384,65535,0,65535,32768,0,65535];
    expected.forEach((v,i)=>assert.equal(actual.getUint16(2+i*2,true),v));
    assert(output.subarray(0,2).every(v=>v===0x55));assert(output.subarray(2+2*stride).every(v=>v===0x55));
}
for (const format of [111, 112, 113]) {
    const bpp = F.gpuBytesPerTexel(format), source = Uint8Array.from([1, 0x7e, 0, 0xfc, 0x01, 0x80, 0x55, 0x7c].slice(0, bpp));
    const upload = new Uint8Array(bpp), readback = new Uint8Array(bpp);
    F.expandRowToGPU(format, source, 0, 1, upload, 0);assert.deepEqual(upload, source);
    F.packGPUReadbackRow(format, F.formatToGPU(format), upload, 0, 1, readback, 0);assert.deepEqual(readback, source, "NaN/Inf/-0 half payloads stay exact");
}
for (const format of [111, 112, 113, 114, 115, 116]) assert(F.formatToGPU(format));
assert.equal(F.formatToGPU(0xffffffff), null);
assert.deepEqual(F.nativeFillRGBA(23, 0x2204).map(v => Math.round(v * 255)), [33, 65, 33, 255]);
assert.deepEqual(F.nativeFillRGBA(22, 0x996633).map(v => Math.round(v * 255)), [153, 102, 51, 255]);
assert.deepEqual(F.nativeFillRGBA(21, 0x80996633).map(v => Math.round(v * 255)), [153, 102, 51, 128]);
console.log("PASS D9WG formats: native BGRA upload/readback, all 65536 RGB565 round trips and missing channels checked");
