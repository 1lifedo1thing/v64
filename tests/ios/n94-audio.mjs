import assert from "node:assert/strict";
import { AppleCS42L63, AppleTS3A8235, AppleI2S, n94_i2s_rate } from "../../src/apple/audio.js";
import { AppleFifoI2C } from "../../src/apple/i2c.js";
import { AppleCDMA } from "../../src/apple/cdma.js";

let now = 0;
const memory = new Uint8Array(65536), events = [], irq = [];
const cpu = { mem8: memory, clock: { now: () => now }, devices: {}, io: { register_mmio() {} },
    ram_offset: (at, n) => at >= 0x80000000 && at + n <= 0x80010000 ? at - 0x80000000 : -1,
    read_blob_physical: (at, n) => memory.slice(at - 0x80000000, at - 0x80000000 + n) };
const codec = new AppleCS42L63();
const headset = new AppleTS3A8235();
const i2c = new AppleFifoI2C(cpu, 0x33200000, 0x12, { set_line() {} }, new Map([[0x4A, codec], [0x3B, headset]]));
for(const value of [0x194, 0x201, 0x195, 0x603]) i2c.write(0, value);
assert.deepEqual([i2c.read(4), i2c.read(4), i2c.read(4)], [0x42, 0xA6, 0x30]);
codec.write(1, 0); assert.equal(codec.read(1), 0x42, "identification is a hardware input");
codec.write(0x22, 0x35); const saved = codec.get_state(); codec.reset(); codec.set_state(saved);
assert.equal(codec.read(0x22), 0x35);
codec.write(0x62, 0xff);
assert.equal(codec.read(0x62), 0, "power completion is a hardware status, not a writable control");
codec.write(6, 0x1f);
assert.equal(codec.read(0x62), 0x80, "native all-power-down request completes before clocks stop");
assert.equal(codec.read(0xe2), 0x80, "iOS 6 auto-increment MAP addresses the same status register");
codec.write(0xa2, 0x41);
assert.equal(codec.read(0x22), 0x41, "MAP auto-increment does not select a second register bank");
const powered_down = codec.get_state(); codec.reset(); codec.set_state(powered_down);
assert.equal(codec.read(0x62), 0x80, "snapshot retains the codec power state");
codec.write(6, 0x1e);
assert.equal(codec.read(0x62), 0, "powering up clears the completion state");
for(const [reg, value] of [[2, 0x40], [3, 0x08], [12, 0]])
{
    for(const word of [0x176, reg, 0x200 | value]) i2c.write(0, word);
    assert.equal(headset.read(reg), value, "native headset switch controls acknowledge on I2C0");
}
const switch_state = headset.get_state(); headset.reset(); headset.set_state(switch_state);
assert.equal(headset.read(2), 0x40);
headset.write(1, 255); assert.equal(headset.read(1), 0, "unused switch registers do not create accessory inputs");

const pmgr = new Uint32Array(0x7000 / 4);
const dma = new AppleCDMA(cpu, (channel, level) => irq.push([channel, level]), { base: 0x37000000, channels: 44 });
const i2s = new AppleI2S(cpu, 0, { send: (name, value) => events.push([name, value]) }, dma,
    { base: 0x34190000, registers: 0, clock_rate: regs => n94_i2s_rate(regs, pmgr) });
pmgr[0x110 / 4] = 0x90000C00; pmgr[0x114 / 4] = 2822400;
assert.equal(n94_i2s_rate(i2s.regs, pmgr), 44100);
for(let index = 0; index < 4; index++)
{
    pmgr[(0x110 + index * 16) / 4] = 0x90000C00;
    pmgr[(0x114 + index * 16) / 4] = 48000 * 64;
    i2s.regs[2] = 0x01FF4A06;
    assert.equal(n94_i2s_rate(i2s.regs, pmgr, index), 48000, "each port uses its own NCO, independently of TXCOM FIFO fields");
}
pmgr[0x114 / 4] = 2822400;
const view = new DataView(memory.buffer), bytes = 441 * 4;
[0, 0x103, 0x80001000, bytes].forEach((v, i) => view.setUint32(0x100 + i * 4, v, true));
for(let i = 0; i < 441; i++) { view.setInt16(0x1000 + i * 4, 8192, true); view.setInt16(0x1002 + i * 4, -16384, true); }
i2s.write(0, 0x1A1);
const channel = 31 * 4096;
dma.write(channel + 8, 0x34190010); dma.write(channel + 12, bytes); dma.write(channel + 20, 0x80000100); dma.write(channel, 0x19);
now = 5; i2s.poll(); assert.equal(i2s.frames, 220); assert.equal(dma.channel[31 * 8 + 3], bytes - 880);
assert.equal(irq.some(([, level]) => level), false);
now = 10; i2s.poll(); assert.equal(i2s.frames, 441); assert.ok(irq.some(([n, level]) => n === 31 && level));
const pcm = events.filter(([name]) => name === "dac-send-data");
assert.equal(pcm.reduce((n, [, data]) => n + data[0].length, 0), 441);
assert.equal(pcm[0][1][0][0], 0.25); assert.equal(pcm[0][1][1][0], -0.5);
i2s.write(0, 0x1A0); assert.equal(i2s.read(0), 0x1A2);
pmgr[0x110 / 4] = 0; assert.equal(n94_i2s_rate(i2s.regs, pmgr), 0);
console.log("PASS: N94 native FIFO codec identity and headset controls, NCO dividers, DMA channel 31, paced stereo PCM and clock stop");
