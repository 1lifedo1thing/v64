import assert from "node:assert/strict";
import { AppleCS42L63, AppleTS3A8235, AppleI2S, n94_i2s_rate } from "../../src/apple/audio.js";
import { AppleFifoI2C } from "../../src/apple/i2c.js";
import { AppleCDMA } from "../../src/apple/cdma.js";

let now = 0;
const memory = new Uint8Array(65536), events = [], irq = [];
const cpu = { mem8: memory, clock: { now: () => now }, devices: {}, io: { register_mmio() {} },
    ram_offset: (at, n) => at >= 0x80000000 && at + n <= 0x80010000 ? at - 0x80000000 : -1,
    read_blob_physical: (at, n) => memory.slice(at - 0x80000000, at - 0x80000000 + n),
    write_blob_physical: (bytes, at) => memory.set(bytes, at - 0x80000000) };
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
codec.write(0x1f, 0x18);
assert.equal(codec.speaker_gain(), 1, "the maximum speaker gain maps to host full scale");
codec.write(0x1f, 0x0c);
assert.ok(Math.abs(codec.speaker_gain() - Math.pow(10, -6 / 20)) < 1e-12);
codec.write(0x1f, 0xf4);
assert.ok(Math.abs(codec.speaker_gain() - Math.pow(10, -18 / 20)) < 1e-12, "negative gains use signed half-dB steps");
codec.write(0x1f, 0x19);
assert.equal(codec.speaker_gain(), 0, "the native speaker mute value is silent");
codec.write(0x9f, 0x18);
assert.equal(codec.speaker_gain(), 1, "auto-increment MAP writes address the same speaker control");
codec.write(7, 1); assert.equal(codec.speaker_gain(), 0, "speaker power-down mutes output");
codec.write(7, 0); codec.write(6, 1); assert.equal(codec.speaker_gain(), 0, "global power-down mutes output");
codec.write(6, 0x1e);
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
    { base: 0x34190000, registers: 0, receive_port: 0x34190038,
        clock_rate: regs => n94_i2s_rate(regs, pmgr), output_gain: () => codec.speaker_gain() });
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

// 13G37 leaves the channel total at zero and refills descriptor batches.
// A short batch must emit only the bytes actually read, never a stale tail.
i2s.reset(); dma.reset(); events.length = 0; irq.length = 0;
view.setUint32(0x100, 0x80000120, true);
[0x80000140, 0x103, 0x80002000, 127 * 4].forEach((word, i) => view.setUint32(0x120 + i * 4, word, true));
for(let frame = 0; frame < 127; frame++)
{
    view.setInt16(0x2000 + frame * 4, -4096, true);
    view.setInt16(0x2002 + frame * 4, 16384, true);
}
i2s.write(0, 0x181);
dma.write(channel + 8, 0x34190010); dma.write(channel + 20, 0x80000100); dma.write(channel, 0x19);
i2s.poll(); assert.equal(i2s.frames, 0, "an uncounted ring still waits for its sample clock");
now = 25; i2s.poll();
assert.equal(i2s.frames, 441, "a short zero-count batch consumes exactly its descriptor length");
assert.equal(dma.read(channel + 12), 0);
assert.equal(dma.read(channel + 20), 0x80000120);
assert.ok(irq.some(([n, level]) => n === 31 && level));
const ring_pcm = () => events.filter(([name]) => name === "dac-send-data").flatMap(([, data]) => [...data[0]]);
assert.deepEqual(ring_pcm(), new Array(441).fill(0.25));
dma.write(channel, 0x19); irq.length = 0;
now = 26; i2s.poll();
assert.equal(i2s.frames, 485); assert.equal(dma.read(channel + 12), 0);
assert.equal(dma.read(channel + 16), 0x80002000 + 44 * 4);
assert.equal(irq.some(([, level]) => level), false, "partial ring progress does not signal completion");
const ring_state = [i2s.get_state(), dma.get_state()];
now = 30; i2s.poll();
assert.equal(i2s.frames, 568);
assert.equal(dma.read(channel + 20), 0x80000140);
const expected = [...new Array(441).fill(0.25), ...new Array(127).fill(-0.125)];
assert.deepEqual(ring_pcm(), expected, "refilled batches preserve every sample without padding");
dma.set_state(ring_state[1]); i2s.set_state(ring_state[0]); events.length = 0;
now = 30; i2s.poll();
assert.equal(i2s.frames, 568);
assert.deepEqual(ring_pcm(), new Array(127).fill(-0.125), "snapshot retains partial DMA and unpresented PCM in an uncounted ring");
events.length = 0;
dma.write(channel, 0x19); now = 31; i2s.poll();
assert.equal(i2s.frames, 568); assert.deepEqual(ring_pcm(), [], "an invalid next descriptor cannot emit stale audio");
assert.ok(dma.read(channel) & 0x40000);

// Volume belongs to the codec, while DMA position continues even when muted.
i2s.reset(); dma.reset(); events.length = 0;
view.setUint32(0x100, 0, true);
codec.write(0x1f, 0x19);
const muted = codec.get_state();
i2s.write(0, 0x181);
dma.write(channel + 8, 0x34190010); dma.write(channel + 20, 0x80000100); dma.write(channel, 0x19);
now = 41; i2s.poll();
assert.equal(i2s.frames, 441); assert.deepEqual(ring_pcm(), new Array(441).fill(0));
codec.write(0x1f, 0x0c); events.length = 0;
dma.write(channel + 20, 0x80000100); dma.write(channel, 0x19); now = 51; i2s.poll();
assert.equal(i2s.frames, 882);
assert.ok(ring_pcm().every(sample => Math.abs(sample - 0.25 * Math.pow(10, -6 / 20)) < 1e-7), "both DMA ring and codec gain reach actual PCM");
codec.set_state(muted); assert.equal(codec.speaker_gain(), 0, "snapshot restores volume from the codec's registers");

const receive = 32 * 4096;
now = 0; i2s.reset(); dma.reset(); events.length = 0; irq.length = 0;
[0, 0x103, 0x80003000, bytes].forEach((word, i) => view.setUint32(0x140 + i * 4, word, true));
memory.fill(0x7d, 0x3000, 0x3000 + bytes + 4);
i2s.write(0, 0x181);
dma.write(receive + 8, 0x34190038); dma.write(receive + 20, 0x80000140); dma.write(receive, 0x19);
i2s.poll(); assert.equal(i2s.receive_frames, 0);
now = 5; i2s.poll();
assert.equal(i2s.receive_frames, 220); assert.equal(i2s.frames, 0);
assert.equal(dma.read(receive + 12), 0); assert.equal(dma.read(receive + 16), 0x80003000 + 880);
assert.ok(memory.subarray(0x3000, 0x3000 + 880).every(b => b === 0));
assert.ok(memory.subarray(0x3000 + 880, 0x3000 + bytes + 4).every(b => b === 0x7d));
assert.equal(irq.some(([, level]) => level), false);
const receive_state = [i2s.get_state(), dma.get_state()];
now = 10; i2s.poll();
assert.equal(i2s.receive_frames, 441); assert.equal(ring_pcm().length, 0, "capture DMA never emits speaker PCM");
assert.ok(irq.some(([n, level]) => n === 32 && level));
assert.ok(memory.subarray(0x3000, 0x3000 + bytes).every(b => b === 0));
assert.equal(memory[0x3000 + bytes], 0x7d, "a short receive batch cannot overwrite its destination tail");
dma.set_state(receive_state[1]); i2s.set_state(receive_state[0]); now = 10; i2s.poll();
assert.equal(i2s.receive_frames, 441, "receive snapshot resumes its partial descriptor at the original sample time");

now = 0; i2s.reset(); dma.reset(); events.length = 0;
codec.write(0x1f, 0x18); i2s.write(0, 0x181);
dma.write(channel + 8, 0x34190010); dma.write(channel + 12, bytes); dma.write(channel + 20, 0x80000100); dma.write(channel, 0x19);
dma.write(receive + 8, 0x34190038); dma.write(receive + 12, bytes); dma.write(receive + 20, 0x80000140); dma.write(receive, 0x19);
now = 5; i2s.poll(); assert.equal(i2s.frames, 220); assert.equal(i2s.receive_frames, 220);
now = 10; i2s.poll(); assert.equal(i2s.frames, 441); assert.equal(i2s.receive_frames, 441);
assert.equal(dma.read(channel + 12), 0); assert.equal(dma.read(receive + 12), 0);
assert.deepEqual(ring_pcm(), new Array(441).fill(0.25), "receive and playback use independent DMA cursors on the same clock");
i2s.set_state(i2s.get_state().slice(0, 5));
assert.equal(i2s.receive_frames, 0, "older snapshots contain no receive progress");
pmgr[0x110 / 4] = 0; assert.equal(n94_i2s_rate(i2s.regs, pmgr), 0);
dma.write(receive + 12, bytes); dma.write(receive + 20, 0x80000140); dma.write(receive, 0x19);
now = 1000; i2s.poll(); assert.equal(i2s.receive_frames, 0); assert.equal(dma.read(receive + 12), bytes, "capture stops with its hardware clock");
console.log("PASS: N94 codec and headset controls, NCO, counted and zero-count DMA rings, exact PCM, snapshot and clock stop");
