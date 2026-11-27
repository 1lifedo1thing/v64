// Peripheral contracts used during the 10B329 bootstrap; no Apple images.
import assert from "node:assert/strict";
import { AppleVIC } from "../../src/apple/vic.js";
import { AppleTimer } from "../../src/apple/timer.js";
import { AppleCLCD } from "../../src/apple/clcd.js";
import { AppleCDMA } from "../../src/apple/cdma.js";
import { AppleDWI } from "../../src/apple/dwi.js";
import { AppleD1881, AppleFifoI2C, AppleI2C } from "../../src/apple/i2c.js";
import { AppleIOP } from "../../src/apple/iop.js";
import { AppleDSIClock, AppleGPIO, N90_BUTTONS } from "../../src/apple/s5l8930.js";
import { AppleUART } from "../../src/apple/uart.js";
import { AppleI2S } from "../../src/apple/audio.js";
import { AppleSPI } from "../../src/apple/spi.js";
import { N94_UID } from "../../src/apple/uid.js";

let now = 0, signals = 0;
const ports = new Map(), output = [], inputs = new Map();
const cpu = {
    clock: { now: () => now },
    wm: { exports: { a32_set_interrupt_lines: (irq, fiq) => { signals = +irq + 2 * fiq; } } },
    io: { register_mmio: (address, size, port) => ports.set(address, port) },
};
const bus = { register: (event, receive) => inputs.set(event, receive), send: (_, byte) => output.push(byte) };
const spiLevels = [false, false], shifted = [];
const spi0 = new AppleSPI(cpu, 0, level => spiLevels[0] = level);
const spi1 = new AppleSPI(cpu, 1, level => spiLevels[1] = level, byte => { shifted.push(byte); return byte ^ 0x55; });
const spiPort = ports.get(0x82100000);
spiPort.write(0, 4, 0x0d); // enabled, both FIFOs reset
spiPort.write(4, 4, 0x4018); // configured, transfer disabled
for(let i = 0; i < 16; i++) spiPort.write(0x10, 4, i);
assert.equal(spiPort.read(8), 16 << 6);
assert.deepEqual(shifted, []);
spiPort.write(4, 4, 0x4038); // PIO transfer, interrupts masked
assert.equal(spiPort.read(8), 16 << 11);
assert.equal(spiLevels[1], false);
spiPort.write(4, 4, 0x21c1b8); // native receive/transmit interrupt enables
assert.equal(spiLevels[1], true);
for(let i = 0; i < 16; i++) assert.equal(spiPort.read(0x20), i ^ 0x55);
assert.equal(spiLevels[1], false);
assert.deepEqual(shifted, Array.from({ length: 16 }, (_, i) => i));
// More than one FIFOful, with receive-side backpressure and a snapshot.
for(let i = 0; i < 32; i++) spiPort.write(0x10, 4, i + 16);
assert.equal(spiPort.read(8), (16 << 6) | (16 << 11));
spiPort.write(8, 4, 0x40000f);
assert.equal(spiPort.read(8), (16 << 6) | (16 << 11)); // status acknowledgement is not a FIFO reset
const spiSaved = spi1.get_state();
for(let i = 0; i < 32; i++) assert.equal(spiPort.read(0x20), (i + 16) ^ 0x55);
assert.equal(spiLevels[1], false);
spi1.set_state(spiSaved);
assert.equal(spiLevels[1], true);
for(let i = 0; i < 32; i++) assert.equal(spiPort.read(0x20), (i + 16) ^ 0x55);
spiPort.write(0x10, 4, 9);
spiPort.write(0, 4, 0);
assert.equal(spiLevels[1], false);
assert.equal(spiPort.read(8), 1 << 11);
spiPort.write(0, 4, 0x0d);
assert.equal(spiPort.read(8), 0);
assert.equal(spiPort.read(0x20), 0xff);
assert.equal(spi0.read(0), 0);
spi0.write(0, 1); spi0.write(4, 0x1b8); spi0.write(0x10, 0x12);
assert.equal(spi0.read(0x20), 0xff); // unconnected slave
spi1.reset();
assert.deepEqual(spiLevels, [false, false]);
console.log("PASS: independent SPI FIFOs, full-duplex PIO, masked/level interrupts, backpressure and in-flight snapshot");
const vic = new AppleVIC(cpu), timer = new AppleTimer(cpu, vic);
new AppleUART(cpu, bus);
const uart = ports.get(0x82500000), pmgr = ports.get(0xBF100000), intc = ports.get(0xBF200000);
uart.write(0x20, 1, 65);
assert.deepEqual(output, [65]);
inputs.get("serial0-input")(90);
assert.equal(uart.read(0x10), 7);
assert.equal(uart.read(0x24), 90);
assert.equal(uart.read(0x10), 6);

// The native gas-gauge client opens uart5 and reads UCON. All six
// auxiliary ports expose independent registers, without a console peer.
for(let port = 1; port <= 6; port++)
{
    const device = new AppleUART(cpu, bus, port);
    const aux = ports.get(0x82500000 + port * 0x100000);
    aux.write(4, 4, port);
    aux.write(0x20, 1, 0x7f);
    assert.equal(aux.read(0x10), 6);
    const state = device.get_state();
    device.reset();
    assert.equal(aux.read(4), 0);
    device.set_state(state);
    assert.equal(aux.read(4), port);
}
assert.equal(uart.read(4), 0);
assert.deepEqual(output, [65]);

intc.write(0x10, 4, 1 << 6);
intc.write(0x118, 4, 0xABC);
pmgr.write(0x2008, 4, 48000);
pmgr.write(0x2010, 4, 1);
now++;
assert.equal(pmgr.read(0x2000), 24000);
assert.equal(timer.timer(), 1);
assert.equal(signals, 0);
now++;
timer.timer();
assert.equal(signals, 1);
assert.equal(intc.read(0), 1 << 6);
assert.equal(intc.read(0xF00), 0xABC);
assert.equal(signals, 0);
intc.write(0xF00, 4, 0);
assert.equal(signals, 1);
pmgr.write(0x2010, 4, 2);
assert.equal(signals, 0);
intc.write(0x1000C, 4, 1 << 31);
intc.write(0x10010, 4, 1 << 31);
intc.write(0x10018, 4, 1 << 31);
assert.equal(signals, 2);
const saved = vic.get_state();
vic.reset();
assert.equal(signals, 0);
vic.set_state(saved);
assert.equal(signals, 2);
intc.write(0x1001C, 4, 1 << 31);
assert.equal(signals, 0);
console.log("PASS: N90 UART, timer deadline, VIC IRQ/FIQ, acknowledge and restore");

new AppleCDMA(cpu);
const dma = ports.get(0x87000000);
dma.write(4, 4, 0x20);
assert.equal(dma.read(0x14), 0x20);
dma.write(12, 4, 0x20);
assert.equal(dma.read(0x14), 0);
dma.write(0x100C, 4, 200);
dma.write(0x1000, 4, 2);
assert.equal(dma.read(0x100C), 0);
pmgr.write(0x1014, 4, 0xA05);
assert.equal(pmgr.read(0x1014), 0xA55);

const controls = new AppleI2C(cpu, 0x83200000, 19, vic, true);
const i2c = ports.get(0x83200000);
intc.write(0x10, 4, 1 << 19);
i2c.write(0, 4, 0x74);
i2c.write(8, 4, 0x30);
i2c.write(0x10, 4, 7);
i2c.write(0x18, 4, 1);
i2c.write(0x24, 4, 4);
assert.equal(signals, 1);
assert.equal(i2c.read(0x20), 8);
i2c.write(0x0C, 4, 0x10);
assert.equal(signals, 0);
i2c.write(0, 4, 0x33);
i2c.write(0x24, 4, 4);
assert.equal(i2c.read(0x0C), 0x20);
console.log("PASS: CDMA gating, PMGR acknowledgement, I2C completion and missing slave");

// Mikey's native reset and configuration requests must complete on bus zero.
// A missing headset cannot be created by writing the hardware sense register.
i2c.write(0x0C, 4, 0x30);
i2c.write(0, 4, 0x39);
i2c.write(0x10, 4, 1);
i2c.write(0x20, 1, 0x80);
i2c.write(0x24, 4, 5);
assert.equal(signals, 1);
assert.equal(i2c.read(0x0C), 0x10);
i2c.write(0x0C, 4, 0x10);
assert.equal(signals, 0);
i2c.write(0x10, 4, 0x84);
i2c.write(0x18, 4, 2);
for(const byte of [0x21, 0x62]) i2c.write(0x20, 1, byte);
i2c.write(0x24, 4, 5);
i2c.write(0x24, 4, 4);
assert.equal(i2c.read(0x20), 0x21);
const mikeyState = controls.get_state();
assert.equal(i2c.read(0x20), 0x62);
controls.reset();
controls.set_state(mikeyState);
assert.equal(i2c.read(0x20), 0x62, "restore a partially drained read FIFO");
i2c.write(0x18, 4, 1);
i2c.write(0x10, 4, 12);
i2c.write(0x20, 1, 0xff);
i2c.write(0x24, 4, 5);
i2c.write(0x24, 4, 4);
assert.equal(i2c.read(0x20), 0, "no headset or remote button is connected");
i2c.write(0x10, 4, 1);
i2c.write(0x20, 1, 0x80);
i2c.write(0x24, 4, 5);
i2c.write(0x24, 4, 4);
assert.equal(i2c.read(0x20), 0, "software reset self-clears");
i2c.write(0x10, 4, 4);
i2c.write(0x24, 4, 4);
assert.equal(i2c.read(0x20), 0, "reset discards previous configuration");
controls.set_state(mikeyState.slice(0, 3));
assert.equal(controls.mikey.read(4), 0, "old snapshots reset the newly added slave");
const otherControls = new AppleI2C(cpu, 0x83400000, 21, vic, false);
otherControls.write(0, 0x39);
otherControls.write(0x18, 1);
otherControls.write(0x24, 4);
assert.equal(otherControls.regs[3], 0x20, "Mikey is absent from the other I2C bus");
controls.reset();
console.log("PASS: native Mikey control transactions, absent headset, reset and compatible snapshots");

// The CS42L61 driver reads three ID bytes with the register auto-increment
// flag. Configuration writes cannot alter those hardware identification bits.
i2c.write(0, 4, 0x4a);
i2c.write(0x10, 4, 0x81);
i2c.write(0x18, 4, 3);
for(let i = 0; i < 3; i++) i2c.write(0x20, 1, 0xff);
i2c.write(0x24, 4, 5);
i2c.write(0x24, 4, 4);
assert.deepEqual(Array.from({ length: 3 }, () => i2c.read(0x20)), [0x42, 0xa6, 0x10]);
i2c.write(0x10, 4, 0x85);
i2c.write(0x18, 4, 2);
for(const byte of [0x70, 0x80]) i2c.write(0x20, 1, byte);
i2c.write(0x24, 4, 5);
const codecState = controls.get_state();
controls.reset();
controls.set_state(codecState);
i2c.write(0x24, 4, 4);
assert.deepEqual([i2c.read(0x20), i2c.read(0x20)], [0x70, 0x80]);
assert.equal(controls.mikey.read(5), 0, "codec and Mikey have independent registers");
controls.set_state(codecState.slice(0, 4));
assert.equal(controls.codec.read(5), 0, "older snapshots reset codec configuration");
assert.equal(controls.codec.read(1), 0x42);
controls.reset();
console.log("PASS: codec identification burst, protected ID bytes, configuration and old/new snapshots");

const audioPorts = [];
for(let n = 0; n < 3; n++)
{
    const controller = new AppleI2S(cpu, n), port = ports.get(0x84500000 + n * 0x1000);
    audioPorts.push(port);
    assert.equal(port.read(0x400), 2);
    port.write(0x408, 4, 0);
    port.write(0x434, 4, 0);
    port.write(0x400, 4, 0x30);
    assert.equal(port.read(0x400), 0x32, "native stop sequence observes clock acknowledgement");
    port.write(0x400, 4, 0x33);
    port.write(0x404, 4, 0x3000081 + n);
    assert.equal(port.read(0x400), 0x31, "halt bit is a hardware input");
    const state = controller.get_state();
    controller.reset();
    assert.equal(port.read(0x400), 2);
    controller.set_state(state);
    assert.equal(port.read(0x404), 0x3000081 + n);
    assert.equal(port.read(0x400), 0x31);
    port.write(0x400, 4, 0x30);
}
assert.equal(audioPorts[0].read(0x404), 0x3000081);
console.log("PASS: three isolated I2S control banks, clock stop acknowledgement and snapshots");


const hub = { add_source() {}, set_mode() {}, set_size_graphical() {}, update_buffer() {} };
cpu.ram_offset = () => -1;
const panel = new AppleCLCD(cpu, hub, vic);
const display = ports.get(0x89000000);
const dsim = ports.get(0x89500000);
assert.equal(dsim.read(0x10) & 0x7F, 0x7F);
dsim.write(0x18, 4, 0); // stop video before the panel's short DCS display-off packet
dsim.write(0x34, 4, 0x2805);
assert.equal(dsim.read(0) & 0x10F, 0x10F, "the enabled lanes return to their stop state");
dsim.write(0x14, 4, 0x8A);
assert.equal(dsim.read(0) & 0x3FF, 0x2F0, "all five lanes acknowledge ULPS entry");
dsim.write(0x14, 4, 0x8F);
assert.equal(dsim.read(0) & 0x3FF, 0x10F, "exit is acknowledged even while entry is asserted");
dsim.write(0x14, 4, 0x8A);
dsim.write(0x14, 4, 0x80);
assert.equal(dsim.read(0) & 0x3FF, 0x10F, "all five lanes leave ULPS and return to stop");
dsim.write(0x14, 4, 0x8A);
dsim.write(0x14, 4, 0);
assert.equal(dsim.read(0) & 0x3FF, 0x2F0, "deasserting the request leaves the lanes asleep");
dsim.write(0x04, 4, 1);
assert.equal(dsim.read(0) & 0x3FF, 0x10F, "controller reset returns the lanes to stop for the next wake");
vic.reset();
intc.write(0x10010, 4, 1 << 10);
intc.write(0x10128, 4, 0x8000002A);
display.write(0x1028, 4, 1);
panel.on_vblank();
assert.equal(signals, 1);
assert.equal(intc.read(0xF00), 0x8000002A);
assert.equal(display.read(0x102C), 1);
display.write(0x102C, 4, 1);
intc.write(0x10F00, 4, 0);
intc.write(0xF00, 4, 0);
assert.equal(signals, 0);
panel.on_vblank();
assert.equal(signals, 1);
console.log("PASS: CLCD retrace through chained VIC1, guest status acknowledgement and next frame");

const n94Panel = new AppleCLCD(cpu, hub, { set_line() {} }, {
    base: 0x3A100000, color: 0x39200000, dsi: 0x39500000, color_status_w1c: true, h4p_window: true,
});
const n94Display = ports.get(0x3A100000);
assert.equal(n94Display.read(0x4060), 0, "The H4P window starts at the panel origin");
assert.equal(n94Display.read(0x4070), 640 << 16 | 960, "The H4P window ends at the panel dimensions");
assert.equal(display.read(0x4060), 640 << 16 | 960, "The N90 boot window retains its original geometry");
const n94Color = ports.get(0x39200000);
n94Color.write(0, 4, 0x300);
assert.equal(n94Color.read(0), 0x200, "the color block clears its soft-reset strobe and preserves control");
const oldResetState = n94Panel.get_state();
oldResetState[3][0] = 0x300;
n94Panel.set_state(oldResetState);
assert.equal(n94Color.read(0), 0x200, "a snapshot made during wake resumes after the reset strobe");
n94Color.write(0x68, 4, 0xF);
assert.equal(n94Color.read(0x68), 0, "the native initialization must not leave pending events");
n94Panel.color[0x68 >>> 2] = 5;
n94Color.write(0x68, 4, 4);
assert.equal(n94Color.read(0x68), 1);
n94Color.write(0x68, 4, 1);
assert.equal(n94Color.read(0x68), 0);
console.log("PASS: N94 color controller acknowledges status without setting other events");

const dsiClock = new AppleDSIClock(cpu);
const n94DsiClock = ports.get(0x3F110000);
n94DsiClock.write(0, 4, 0x101);
assert.equal(n94DsiClock.read(0), 0x101, "the N94 PLL reports ready when enabled");
n94DsiClock.write(0, 4, 3);
assert.equal(n94DsiClock.read(0), 0x103, "enabling the output leaves the PLL ready");
const dsiClockState = dsiClock.get_state();
n94DsiClock.write(0, 4, 0x100);
assert.equal(n94DsiClock.read(0), 0, "a guest write cannot assert the ready bit with the PLL disabled");
dsiClock.set_state(dsiClockState);
assert.equal(n94DsiClock.read(0), 0x103, "the clock's ready state follows the restored control register");
console.log("PASS: N94 native display wake PLL control, status and snapshot");

new AppleDWI(cpu, level => n94Panel.set_backlight(level));
const n94Dwi = ports.get(0x3F700000);
n94Dwi.write(0x44, 4, 0xA0000000);
assert.equal(n94Panel.backlight, 2047, "A staged backlight argument has no effect until the command is sent");
n94Dwi.write(0x40, 4, 0x71);
assert.equal(n94Dwi.read(0x40), 0x70, "A completed DWI command clears its busy bit");
assert.equal(n94Panel.backlight, 0);
const n94DarkPanel = n94Panel.get_state();
n94Dwi.write(0x14, 4, 0xA0000456);
n94Dwi.write(0x10, 4, 0x71);
assert.equal(n94Panel.backlight, 0x456);
n94Dwi.write(0x14, 4, 0x30000000);
n94Dwi.write(0x10, 4, 0x71);
assert.equal(n94Panel.backlight, 0x456, "A DWI voltage command leaves the backlight level alone");
n94Panel.set_state(n94DarkPanel);
assert.equal(n94Panel.backlight, 0);
n94Panel.set_state(n94DarkPanel.slice(0, 7));
assert.equal(n94Panel.backlight, 2047, "A pre-backlight N94 snapshot starts at its original full brightness");
console.log("PASS: N94 AAB backlight commands blank, relight and restore the panel");

const scanoutRAM = new Uint8Array(0x5000);
const scanoutPhysical = 0x80000000;
const scanoutCPU = {
    io: { register_mmio() {} }, mem8: scanoutRAM,
    ram_offset(address, length) {
        const offset = address - scanoutPhysical;
        return offset >= 0 && offset + length <= scanoutRAM.length ? offset : -1;
    },
};
const h4p = new AppleCLCD(scanoutCPU, hub, { set_line() {} }, { frame: scanoutPhysical + 0x2000, h4p_window: true });
const pageWords = new DataView(scanoutRAM.buffer);
pageWords.setUint32(1023 * 4, scanoutPhysical + 0x4001, true);
pageWords.setUint32(0x1000, scanoutPhysical + 0x2001, true);
pageWords.setUint32(0x4FFC, 0x00123456, true);
pageWords.setUint32(0x2000, 0x00654321, true);
h4p.write(0x4098, scanoutPhysical);
h4p.write(0x409C, scanoutPhysical + 0x1000);
assert.deepEqual(Array.from(h4p.surface_words(scanoutPhysical + 0x2000, null, 1)), [0x00654321]);
h4p.write(0x4090, 1);
assert.deepEqual(Array.from(h4p.surface_words(0x3FFFFC, null, 2)), [0x00123456, 0x00654321]);
assert.equal(h4p.surface_words(0, null, 1), null, "An invalid page cannot be scanned out");
h4p.write(0x5090, 1);
assert.equal(h4p.surface_words(0x3FFFFC, null, 2, 1), null, "The second window has a separate translation table");
console.log("PASS: H4P scanout reads window-local page tables across a 4 MiB boundary");

// The stock N94 CAEAGLLayer path submits a 320 by 300 surface scaled
// below a separate full-panel UIKit plane. Its H4P rectangles differ
// from N90: source corners are at 0x60/0x70 and destination size at 0x58.
const layeredRAM = new Uint8Array(0x400000), layeredBase = 0x80000000;
const layeredCPU = {
    io: { register_mmio() {} }, mem8: layeredRAM,
    ram_offset(address, length) {
        const offset = address - layeredBase;
        return offset >= 0 && offset + length <= layeredRAM.length ? offset : -1;
    },
};
const layeredPanel = new AppleCLCD(layeredCPU, hub, { set_line() {} }, { frame: layeredBase, h4p_window: true });
const glPixels = new Uint32Array(layeredRAM.buffer, 0x10000, 320 * 300);
for(let y = 0; y < 300; y++) for(let x = 0; x < 320; x++)
    glPixels[y * 320 + x] = x < 160 ? 0xFFFF0000 : y < 150 ? 0xFF00FFFF : 0xFF0000FF;
const uiPixels = new Uint32Array(layeredRAM.buffer, 0x100000, 640 * 960);
uiPixels.fill(0xFFFFFFFF, 0, 640 * 360);
for(const [offset, value] of [
    [0x4040, 0x1000], [0x4044, layeredBase + 0x10000], [0x4048, 0x5002],
    [0x4050, 320 << 16 | 300], [0x4054, 360], [0x4058, 640 << 16 | 600],
    [0x4060, 0], [0x4070, 320 << 16 | 300],
    [0x5040, 0x1000], [0x5044, layeredBase + 0x100000], [0x5048, 0xA002],
    [0x5050, 640 << 16 | 960], [0x5054, 0], [0x5058, 640 << 16 | 960],
    [0x5060, 0], [0x5070, 640 << 16 | 960], [0x1038, 0x300],
]) layeredPanel.write(offset, value);
layeredPanel.render();
for(let y = 0; y < 960; y++) for(let x = 0; x < 640; x++)
{
    const expected = y < 360 ? 0xFFFFFFFF : x < 320 ? 0xFF0000FF : y < 660 ? 0xFFFFFF00 : 0xFFFF0000;
    assert.equal(layeredPanel.rgba32[y * 640 + x], expected, `H4P native composed pixel ${x},${y}`);
}
layeredPanel.write(0x1038, 0x100);
layeredPanel.render();
assert.equal(layeredPanel.rgba32[100 * 640 + 100], 0xFF000000, "a disabled UIKit plane cannot cover the drawable");
assert.equal(layeredPanel.rgba32[900 * 640 + 500], 0xFFFF0000, "a lone H4P drawable still uses its native scaling");
layeredPanel.write(0x1038, 0x200);
layeredPanel.render();
assert.equal(layeredPanel.rgba32[100 * 640 + 100], 0xFFFFFFFF);
assert.equal(layeredPanel.rgba32[900 * 640 + 500], 0xFF000000, "a disabled drawable cannot leak into the UIKit plane");
for(const [offset, value] of [[0x4040, 0x1001], [0x4044, layeredBase + 0x100000], [0x4048, 0],
    [0x4050, 640 << 16 | 960], [0x4054, 0], [0x4058, 640 << 16 | 960], [0x4060, 0], [0x4070, 0], [0x1038, 0x100]])
    layeredPanel.write(offset, value);
layeredPanel.render();
assert.equal(layeredPanel.rgba32[100 * 640 + 100], 0xFFFFFFFF, "iOS 9's linear full-panel configuration retains implicit stride");
assert.equal(layeredPanel.rgba32[900 * 640 + 500], 0xFF000000);
console.log("PASS: native H4P drawable scaling, UIKit alpha composition and independent plane enables");

panel.reset();
display.write(0x1028, 4, 1);
const lcd_fifo = value => display.write(0x103C, 4, value);
lcd_fifo(0x80050009); // five words, completion tag 9
lcd_fifo(0x00011038); lcd_fifo(0x200);
lcd_fifo(0x00024050); lcd_fifo(0x000A0014);
const partial = panel.get_state(); panel.reset(); panel.set_state(partial);
assert.equal(display.read(0x1038), 0x100);
panel.on_vblank();
assert.equal(display.read(0x1048), 0, "an incomplete command cannot complete at retrace");
lcd_fifo(0x028003C0);
const queued = panel.get_state(); panel.reset(); panel.set_state(queued);
assert.equal(display.read(0x1038), 0x100, "the complete batch waits for retrace");
panel.on_vblank();
assert.equal(display.read(0x1038), 0x200);
assert.equal(display.read(0x4050), 0x000A0014);
assert.equal(display.read(0x4054), 0x028003C0);
assert.equal(display.read(0x1048), 9);
assert.equal(display.read(0x102C), 0x101);
display.write(0x102C, 4, 1);
assert.equal(display.read(0x102C), 0x100, "the filter's retrace acknowledgement preserves completion status");
display.write(0x102C, 4, 0x100);
assert.equal(display.read(0x102C), 0);
assert.equal(display.read(0x1044), 0, "the command FIFO has no queued words after synchronous draining");
lcd_fifo(0x8003000A); lcd_fifo(0x00014044); lcd_fifo(0x40010000); // incomplete final run
panel.on_vblank(); assert.equal(display.read(0x1048), 9);
display.write(0x1050, 4, 1);
display.write(0x1034, 4, 0xFFFE);
lcd_fifo(0xA0020000); lcd_fifo(0x00014044); lcd_fifo(0x40010000);
const scheduled = panel.get_state(); panel.reset(); panel.set_state(scheduled);
panel.on_vblank();
assert.equal(display.read(0x1034), 0xFFFF);
assert.equal(display.read(0x1048), 9, "a scheduled batch waits for the requested retrace");
assert.notEqual(display.read(0x4044), 0x40010000);
panel.on_vblank();
assert.equal(display.read(0x1034), 0, "the hardware retrace counter is 16-bit");
assert.equal(display.read(0x1048), 0);
assert.equal(display.read(0x4044), 0x40010000);
assert.equal(display.read(0x102C) & 0x100, 0x100);
panel.reset(); panel.set_state(queued.slice(0, 4));
assert.equal(panel.command, null); assert.equal(panel.commands.length, 0);
console.log("PASS: CLCD tagged register batches, retrace completion, filter/action status and partial/queued snapshots");

// ADC completion arrives through PMU status byte 2, GPIO 13, then VIC3.
vic.reset();
const gpio = new AppleGPIO(cpu, vic);
const adc = new AppleI2C(cpu, 0x83200000, 19, vic, true, null, () => gpio.pulse(13));
intc.write(0x30010, 4, 1 << 20);
adc.write(0, 0x74);
adc.write(0x10, 0x30);
adc.write(0x18, 1);
adc.write(0x20, 0x12);
adc.write(0x24, 5);
assert.equal(signals, 0);
gpio.write(0x840, 1 << 13);
assert.equal(signals, 1);
assert.equal(gpio.read(0xC00), 1);
assert.equal(gpio.read(0x880), 1 << 13);
const pendingGPIO = gpio.get_state();
gpio.write(0x880, 1 << 13);
assert.equal(signals, 0);
gpio.set_state(pendingGPIO);
assert.equal(signals, 1);
gpio.write(0x880, 1 << 13);
adc.write(0x10, 1);
adc.write(0x18, 6);
adc.write(0x24, 4);
assert.equal(adc.fifo[1], 0x20);
adc.write(0x24, 4);
assert.equal(adc.fifo[1], 0);
for(const [channel, bytes] of [[1, [0, 0]], [8, [8, 0x42]], [10, [3, 0x33]]])
{
    adc.write(0x10, 0x30);
    adc.write(0x18, 1);
    adc.write(0x20, channel);
    adc.write(0x24, 5);
    adc.write(0x20, 0x10 | channel);
    adc.write(0x24, 5);
    adc.set_state(adc.get_state());
    adc.write(0x10, 0x31);
    adc.write(0x18, 2);
    adc.write(0x24, 4);
    assert.deepEqual(adc.fifo, bytes);
}
console.log("PASS: D1815 room-temperature ADC readings, masked GPIO event, VIC3 delivery and snapshot restore");

let rtc_seconds = 0x12345678;
const rtc = new AppleI2C({ ...cpu, clock: { wall_time: () => rtc_seconds * 1000 } },
    0x83700000, 19, vic, true);
const rtc_port = ports.get(0x83700000);
const rtc_transfer = (reg, bytes) => {
    rtc.write(0, 0x74); rtc.write(0x10, reg); rtc.write(0x18, 4);
    if(bytes) bytes.forEach(byte => rtc.write(0x20, byte));
    rtc.write(0x24, bytes ? 5 : 4);
    if(!bytes) return Array.from({ length: 4 }, () => rtc_port.read(0x20));
};
assert.deepEqual(rtc_transfer(0x4C), [0x78, 0x56, 0x34, 0x12]);
rtc_seconds++;
assert.deepEqual(rtc_transfer(0x4C), [0x79, 0x56, 0x34, 0x12]);
rtc_transfer(0x84, [5, 4, 3, 2]);
const rtc_state = rtc.get_state();
rtc.reset(); assert.deepEqual(rtc_transfer(0x84), [5, 4, 3, 2]);
rtc_transfer(0x84, [0, 0, 0, 0]);
rtc.set_state(rtc_state); assert.deepEqual(rtc_transfer(0x84), [5, 4, 3, 2]);
console.log("PASS: D1815 seconds counter, persistent clock offset, reset and restore");

// Button state is external to writable GPIO configuration. Both
// transitions latch events, with held keys preserved by a snapshot.
for(const [pin, name] of N90_BUTTONS.entries())
{
    gpio.reset();
    assert.equal(gpio.read(pin * 4) & 1, 1);
    gpio.write(pin * 4, 0);
    assert.equal(gpio.read(pin * 4) & 1, 1);
    gpio.write(0x840, 1 << pin);
    gpio.set_button(name, true);
    assert.equal(gpio.read(pin * 4) & 1, 0);
    assert.equal(signals, 1);
    const held = gpio.get_state();
    gpio.write(0x880, 1 << pin);
    gpio.set_button(name, true);
    assert.equal(signals, 0);
    gpio.set_button(name, false);
    assert.equal(gpio.read(pin * 4) & 1, 1);
    assert.equal(signals, 1);
    gpio.set_state(held);
    assert.equal(gpio.read(pin * 4) & 1, 0);
    gpio.set_state(held.slice(0, 3));
    assert.equal(gpio.read(pin * 4) & 1, 1);
}
console.log("PASS: five N90 active-low button inputs, both GPIO edges and old/new snapshots");

// A CPU Worker can receive every pointer edge before running the guest.
// Model XNU's interrupt handler sampling/acknowledging each level and its
// deferred debounce read. Rapid clicks must still produce distinct pairs.
for(const name of ["volume-up", "volume-down"])
{
    gpio.reset(); now = 0;
    const pin = N90_BUTTONS.indexOf(name), bit = 1 << pin;
    gpio.write(0x840, bit);
    for(let i = 0; i < 12; i++)
    {
        gpio.queue_button(name, true); gpio.queue_button(name, true);
        gpio.queue_button(name, false);
    }
    assert.equal(gpio.read(pin * 4) & 1, 0, "the first press survives the batched release");
    now = 1000; gpio.timer(now);
    assert.equal(gpio.read(pin * 4) & 1, 0, "sampling without IRQ acknowledgement cannot drop the edge");
    const saved = gpio.get_state(); gpio.reset(); gpio.set_state(saved);
    const observed = [];
    for(let i = 0; i < 24; i++)
    {
        assert.equal(signals, 1, "each queued transition raises an interrupt");
        observed.push(gpio.read(pin * 4) & 1);
        gpio.write(0x880, bit);
        const before = gpio.read(pin * 4) & 1;
        now += 49; gpio.timer(now);
        if(i) assert.equal(gpio.read(pin * 4) & 1, before, "stable across native debounce reads");
        now += 1; gpio.timer(now);
    }
    assert.deepEqual(observed, Array.from({ length: 24 }, (_, i) => i & 1));
    assert.equal(gpio.buttons & bit, 0);
    assert.equal(gpio.button_active & bit, 0);
    assert.equal(signals, 0);
    // No guest read yet: acknowledging the IRQ alone is not consumption.
    gpio.queue_button(name, true); gpio.queue_button(name, false);
    gpio.write(0x880, bit); now += 10000; gpio.timer(now);
    assert.equal(gpio.read(pin * 4) & 1, 0);
    gpio.set_state(saved.slice(0, 4));
    assert.equal(gpio.button_active, 0, "old snapshots have no synthetic backlog");
}
console.log("PASS: batched volume clicks retain sampled/debounced press-release pairs and snapshot backlog");

const { AppleH2FMI } = await import("../../src/apple/h2fmi.js");
// Shorten only slices following an actual firmware poll of outstanding
// host I/O. Once the read completes, resume at the normal budget.
const budgets = [], hostOps = new Map([[0, {}]]);
const pollingCPU = { io: { register_mmio() {} }, wm: { exports: {
    a32_iop_remap() {},
    a32_iop_slice(budget) { budgets.push(budget); if(hostOps.size) iop.wait_for_io(hostOps); return true; },
} } };
const iop = new AppleIOP(pollingCPU);
iop.running = true;
iop.wait_for_io(hostOps); // a read by the application CPU
assert.equal(iop.run(), false, "pending host I/O yields rather than busy-polling");
assert.equal(iop.run(), false);
hostOps.clear();
assert.equal(iop.run(), true, "the IOP remains runnable after exhausting its budget");
assert.deepEqual(budgets, [4096, 32, 4096]);
iop.run(1024);
assert.equal(budgets.at(-1), 1024);
hostOps.set(0, {});
assert.equal(iop.run(1024), false);
assert.equal(iop.run(1024), false);
assert.equal(budgets.at(-1), 32, "host I/O polling still shortens the next turn");
hostOps.clear();
assert.equal(iop.run(1024), true);
const { A64CPU } = await import("../../src/arm/cpu.js");
for(const [mode, expected] of [["normal", 1024], ["deterministic", 4096]])
{
    let quantum;
    const machine = { booted: true, clock: { mode, now: () => 0 },
        devices: { apple_iop: { run(n) { quantum = n; return true; } } },
        wm: { exports: { a64_run_slice: () => 100, a64_take_reset_request: () => false } },
        run_hardware_timers: () => 100 };
    assert.equal(A64CPU.prototype.run_machine_core.call(machine), 0);
    assert.equal(quantum, expected);
    assert.equal(machine.in_cpu, false);
}
let iop_wakes = 0;
pollingCPU.stop_idling = () => iop_wakes++;
iop.vic.signal(true, false);
iop.vic.signal(true, false);
assert.equal(iop_wakes, 1, "a new IOP interrupt wakes the machine, a held level does not reschedule it");
iop.vic.signal(false, false);
iop.vic.signal(false, true);
assert.equal(iop_wakes, 2);

const fmi = new AppleH2FMI(cpu, 0x81200000);
const ids = new Uint8Array(256);
ids.set([0xEC, 0xD7, 0x94, 0x72]);
fmi.configure(ids, 0);
const seq = ports.get(0x81240000), fifo = ports.get(0x81200000);
seq.write(12, 4, 1);
seq.write(0x14, 4, 0x90);
seq.write(0x10, 4, 9);
assert.equal(seq.read(0x44), 9);
seq.write(0x44, 4, 9);
assert.equal(seq.read(0x44), 0);
fifo.write(4, 4, 3);
assert.equal(fifo.read(12), 2);
assert.equal(fifo.read(0x14), 0x7294D7EC);
assert.equal(fifo.read(0x14), 0);
seq.write(12, 4, 2);
seq.write(0x10, 4, 9);
assert.equal(fifo.read(0x14), 0xFFFFFFFF);
console.log("PASS: H2FMI chip select, READ ID, absent CE and completion acknowledgement");

let ppn_irq = false;
const ppn = new AppleH2FMI(cpu, 0x31200000, 0, null, level => ppn_irq = level, null, null, true);
const ppn_ids = new Uint8Array(256);
ppn_ids.set([0x98, 0, 4, 0x16, 0x14, 1]);
ppn.configure(ppn_ids, 0);
const ppn_fifo = ports.get(0x31200000), ppn_seq = ports.get(0x31240000);
const ppn_write = (offset, value) => ppn_seq.write(offset, 4, value);
const ppn_cmd = (command, control) => {
    ppn_write(0x14, command);
    ppn_write(0x10, control);
    assert.equal(ppn_seq.read(0x44) & control, control);
    ppn_write(0x44, control);
};
ppn_write(0xC, 1);
ppn_write(0x18, 0x30);
ppn_cmd(0x90, 9);
ppn_fifo.write(0x34, 4, 0x801);
ppn_fifo.write(4, 4, 3);
assert.equal(ppn_fifo.read(0x1C), 0x18);
assert.equal(ppn_fifo.read(0x14), 0x16040098);
const ppn_read_state = ppn.get_state();
assert.equal(ppn_fifo.read(0x14) & 0xFFFF, 0x0114);
assert.equal(ppn_fifo.read(0x1C), 0);
ppn.set_state(ppn_read_state);
assert.equal(ppn_fifo.read(0x14) & 0xFFFF, 0x0114);
ppn_write(0x18, 0);
ppn_cmd(0x9792, 0xB);
ppn_cmd(0x7D77, 3);
ppn_fifo.write(0x10, 4, 0x100);
ppn_write(0x40, 0x20);
ppn_write(0x10, 0x50);
assert.equal(ppn_seq.read(0x48), 0x40);
assert.equal(ppn_irq, true);
ppn_write(0x44, 0x20);
assert.equal(ppn_irq, false);
ppn_cmd(0x7A, 1);
ppn_fifo.write(0x34, 4, 0x20001);
ppn_fifo.write(4, 4, 3);
const params = Uint32Array.from({ length: 128 }, () => ppn_fifo.read(0x14));
assert.deepEqual(Array.from(params.slice(4, 14)), [2, 4, 1064, 11, 256, 128, 8, 1, 2, 16448]);
assert.equal(params[0xEC / 4], 64, "PPN prepare buffer holds the addresses for a 1 MiB write");
assert.equal(ppn_fifo.read(0x1C), 0);
let complete_ppn_read;
ppn.nand = { read(bus, ce, row, done) {
    assert.deepEqual([bus, ce, row], [0, 0, 0x840123]);
    complete_ppn_read = done;
} };
ppn_write(0x18, 0x840123);
ppn_write(0x20, 2);
ppn_cmd(0x370A, 0xB);
ppn_cmd(0x7D77, 3);
ppn_write(0x10, 0x50);
assert.equal(ppn_irq, false, "status remains busy until the backing read completes");
complete_ppn_read(new Uint8Array([0x6E, 0x64, 0x72, 0x47]));
assert.equal(ppn_irq, true);
ppn_write(0x44, 0x20);
ppn_cmd(0x7A, 1);
ppn_fifo.write(0x34, 4, 0x401);
ppn_fifo.write(4, 4, 3);
assert.equal(ppn_fifo.read(0x14), 0x4772646E);
console.log("PASS: A5 PPN chip ID, status interrupt, parameters, FIFO snapshot and asynchronous boot-page read");

{
    const erases = [];
    ppn.nand = { erase(bus, ce, row, done, fail) { erases.push({ bus, ce, row, done, fail }); } };
    ppn_write(0x18, 0x9900);
    ppn_cmd(0xD767, 0xB);
    assert.equal(erases.length, 0);
    ppn.set_state(ppn.get_state());
    ppn_write(0x18, 0x89900);
    ppn_cmd(0xD76A, 0xB);
    assert.deepEqual(erases.map(({ bus, ce, row }) => [bus, ce, row]), [[0, 0, 0x9900], [0, 0, 0x89900]]);
    ppn_write(0x14, 0x7D77);
    ppn_write(0x10, 0x50);
    assert.equal(ppn_irq, false);
    erases[0].done();
    assert.equal(ppn_irq, false, "the second CAU is still erasing");
    erases[1].done();
    assert.equal(ppn_irq, true);
    assert.equal(ppn_seq.read(0x48), 0x40);
    ppn_write(0x44, 0x20);

    ppn_write(0x18, 0x9B00);
    ppn_cmd(0xD767, 0xB);
    ppn_write(0x18, 0x89B00);
    ppn_cmd(0xD76A, 0xB);
    ppn_write(0x14, 0x7D77);
    ppn_write(0x10, 0x50);
    erases[2].fail(new Error("first CAU erase failed"));
    assert.equal(ppn_irq, false);
    erases[3].done();
    assert.equal(ppn_irq, true);
    assert.equal(ppn_seq.read(0x48), 0x51);
    console.log("PASS: PPN paired CAU erase completes both rows and retains the first failure");
}

{
    let address_dma;
    const ppn_dma = { ports: new Map(), transfer(port, bytes, to_ram) {
        if(to_ram) dma_reads.push([port, bytes.slice()]);
        else if(bytes.length === 8) { address_dma = bytes; bytes.set([0x23, 1, 4, 0, 0x24, 1, 4, 0]); }
        else bytes.fill(port === 0x31300014 ? 0xA5 : 0x3C);
        return 0;
    } };
    const dma_reads = [];
    let programmed, complete_program, complete_page;
    const ppn_storage = {
        read(bus, ce, row, done) {
            assert.deepEqual([bus, ce, row], [1, 0, 0x840123]);
            complete_page = done;
        },
        program(bus, ce, row, page, done) {
            assert.deepEqual([bus, ce, row], [1, 0, 0x40123]);
            programmed = page;
            complete_program = done;
        },
    };
    const ppn_macro = new AppleH2FMI(cpu, 0x31300000, 1, ppn_storage, undefined, ppn_dma, null, true);
    ppn_ids.set(ppn_ids.subarray(0, 8), 128);
    ppn_macro.configure(ppn_ids, 1);
    const macro = (offset, value) => ppn_macro.write(0x3000 + offset, value);
    const issue_macro = command => macro(0, command);
    ppn_macro.write(0x4018, 0x08000079);
    ppn_macro.write(0x402C, 0x10040020);
    ppn_macro.write(0x405C, 0x10040018);
    issue_macro(0x09000001);
    macro(0x14, 0x40123);
    macro(0x14, 0x8A);
    issue_macro(0x11001709);
    for(let sector = 0; sector < 4; sector++) issue_macro(0x0B000000);
    issue_macro(0x08000017);
    issue_macro(0x11000605);
    assert.equal(ppn_macro.read(0x3020), 0, "program status waits for the medium");
    assert.equal(programmed.length, 16448);
    assert.ok(programmed.subarray(0, 16384).every(byte => byte === 0xA5));
    assert.ok(programmed.subarray(16384).every(byte => byte === 0x3C));
    complete_program();
    assert.equal(ppn_macro.read(0x3020), 1);
    assert.equal(ppn_macro.read(0x1048), 0x40);
    macro(0x20, 1);
    for(const value of [6, 0x4040, 0x840123, 0x370A]) macro(0x14, value);
    issue_macro(0x11000B0C);
    issue_macro(0x11000605);
    assert.equal(ppn_macro.read(0x3020), 0, "macro waits for the pending page");
    complete_page(programmed);
    assert.equal(ppn_macro.read(0x3020), 1);
    issue_macro(0x0800007A);
    for(let sector = 0; sector < 4; sector++) issue_macro(0x0B000000);
    assert.deepEqual(dma_reads, [[0x31300014, programmed.slice(0, 16384)], [0x31300018, programmed.slice(16384)]]);
    macro(0x20, 1);

    // A 0x1010 column starts after the first 4 KiB sector and its 16 B OOB.
    // The single-sector DMA must return both parts from the second sector.
    const distinct = programmed.slice();
    distinct.fill(0x5B, 4096, 8192);
    distinct.fill(0x69, 16400, 16416);
    for(const value of [6, 0x10101010, 0x840123, 0x370A]) macro(0x14, value);
    issue_macro(0x11000B0C);
    issue_macro(0x11000605);
    complete_page(distinct);
    assert.equal(ppn_macro.read(0x3020), 1);
    ppn_macro.set_state(ppn_macro.get_state());
    issue_macro(0x0800007A);
    issue_macro(0x0B000000);
    assert.deepEqual(dma_reads.slice(2), [[0x31300014, distinct.slice(4096, 8192)],
        [0x31300018, distinct.slice(16400, 16416)]]);
    macro(0x20, 1);
    ppn_macro.write(0x4080, 0x0F040014);
    ppn_macro.write(0x4084, 0xB0);
    macro(0x14, 0x287);
    issue_macro(0x1100200C);
    issue_macro(0x0F000034);
    issue_macro(0x801);
    issue_macro(0x10000004);
    macro(0x14, 0x1104);
    assert.equal(ppn_macro.read(0x34), 0x801);
    assert.equal(ppn_macro.read(4), 0x1104);
    ppn_macro.set_state(ppn_macro.get_state());
    issue_macro(0x0B000000);
    issue_macro(0x080000B8);
    issue_macro(0x11000605);
    assert.deepEqual(Array.from(address_dma), [0x23, 1, 4, 0, 0x24, 1, 4, 0]);
    assert.equal(ppn_macro.read(0x3020), 1);
    assert.equal(ppn_macro.read(0x1048), 0x40);

    let boot_page;
    ppn_macro.nand = { program(bus, ce, row, bytes, done) {
        assert.deepEqual([bus, ce, row], [1, 0, 0x800410]);
        boot_page = bytes;
        done();
    } };
    ppn_macro.write(0x1018, 0x800410);
    ppn_macro.write(0x1014, 0x8A);
    ppn_macro.write(0x1010, 9);
    assert.equal(ppn_macro.read(0x1044) & 9, 9);
    ppn_macro.write(0, 0xF5);
    ppn_macro.write(0x34, 0x20001);
    for(let sector = 0; sector < 3; sector++)
    {
        ppn_macro.write(4, 5);
        assert.equal(ppn_macro.read(0xC) & 2, 2);
        ppn_macro.write(0xC, 2);
    }
    ppn_macro.write(0x1014, 0x17);
    ppn_macro.write(0x1010, 1);
    assert.ok(boot_page.subarray(0, 1536).every(byte => byte === 0xA5));
    assert.ok(boot_page.subarray(1536).every(byte => byte === 255));
    console.log("PASS: A5 per-page DMA, deferred program status and separate PPN data and metadata");
}

let presented, displayUpdates = 0;
const frameBytes = 640 * 960 * 4, displayRAM = new Uint8Array(frameBytes * 2);
cpu.mem8 = displayRAM;
cpu.ram_offset = () => 0;
hub.update_buffer = layers => { presented = layers[0].pixels.data; displayUpdates++; };
const backlight = new AppleI2C(cpu, 0x83200000, 19, vic, true, level => panel.set_backlight(level));
const screenStates = [];
cpu.bus = { send(name, state) { if(name === "ios-screen-state") screenStates.push(state); } };
displayRAM.set([0x20, 0x40, 0x80, 0]);
panel.on_vblank();
assert.equal(presented, undefined, "retrace does not scan an unrequested framebuffer");
panel.render();
assert.deepEqual(Array.from(presented.subarray(0, 4)), [128, 64, 32, 255]);
displayRAM.set([0x21, 0x41, 0x81, 0]);
panel.on_vblank();
assert.deepEqual(Array.from(presented.subarray(0, 4)), [128, 64, 32, 255]);
panel.render();
assert.deepEqual(Array.from(presented.subarray(0, 4)), [129, 65, 33, 255], "a requested frame sees intervening guest stores");
const updatesBeforeTag = displayUpdates;
lcd_fifo(0x8002002A); lcd_fifo(0x00014044); lcd_fifo(0x40010000);
panel.on_vblank(); panel.render();
assert.equal(display.read(0x1048), 42, "an unchanged surface still completes its native tag");
assert.equal(displayUpdates, updatesBeforeTag, "a tag does not force a full recolor and upload");
displayRAM.set([0x56, 0x34, 0x12, 0], frameBytes);
cpu.ram_offset = base => base === 0x40020000 ? frameBytes : 0;
lcd_fifo(0x8002002B); lcd_fifo(0x00014044); lcd_fifo(0x40020000);
panel.on_vblank(); panel.render();
assert.deepEqual(Array.from(presented.subarray(0, 4)), [0x12, 0x34, 0x56, 255], "a changed scanout base compares the new pixels");
assert.equal(displayUpdates, updatesBeforeTag + 1);
cpu.ram_offset = () => 0;
displayRAM.set([0x20, 0x40, 0x80, 0]);
backlight.write(0, 0x74);
backlight.write(0x10, 0x68);
backlight.write(0x18, 1);
backlight.write(0x20, 0);
backlight.write(0x24, 5);
panel.render();
assert.deepEqual(Array.from(presented.subarray(0, 4)), [0, 0, 0, 255]);
assert.equal(screenStates.at(-1).awake, false);
backlight.write(0x20, 0x15);
backlight.write(0x24, 5);
panel.render();
assert.deepEqual(Array.from(presented.subarray(0, 4)), [128, 64, 32, 255]);
assert.equal(screenStates.at(-1).awake, true);
console.log("PASS: PMU backlight off/on changes displayed pixels and preserves guest VRAM");

displayRAM.fill(0); panel.render(1000);
const blackUpdates = displayUpdates;
displayRAM.set([0x56, 0x34, 0x12, 0]);
panel.render(1010);
assert.equal(displayUpdates, blackUpdates, "an unchanged black panel probes at 10 Hz");
panel.render(1100);
assert.deepEqual(Array.from(presented.subarray(0, 4)), [0x12, 0x34, 0x56, 255], "CPU pixels become visible within 100 ms");
displayRAM.fill(0); panel.render(1200);
const post = new Uint8Array(frameBytes); post.set([0x70, 0x50, 0x30, 255]);
cpu.write_blob_physical = (bytes, physical) => displayRAM.set(bytes, cpu.ram_offset(physical, bytes.length));
panel.present(post, 640, 960); panel.render(1201);
assert.deepEqual(Array.from(presented.subarray(0, 4)), [0x70, 0x50, 0x30, 255], "a real GPU post bypasses the black-panel probe delay");
console.log("PASS: unchanged CLCD tags, changed scanout base and bounded black-panel probing");

dsim.write(0x34, 4, 0x2805);
const sleepingPanel = panel.get_state();
panel.reset(); panel.set_state(sleepingPanel);
cpu.ram_offset = () => -1; // iOS tears down the scanout window during sleep
panel.render();
assert.deepEqual(Array.from(presented.subarray(0, 4)), [0, 0, 0, 255]);
cpu.ram_offset = () => 0;
displayRAM.set([0x64, 0x52, 0x38, 0]);
dsim.write(0x34, 4, 0x2905);
panel.render();
assert.deepEqual(Array.from(presented.subarray(0, 4)), [0x38, 0x52, 0x64, 255]);
console.log("PASS: DSI display-off clears the unmapped panel after restore and display-on repaints it");

// The real IOP starts CDMA before the boot-page transfer but after the
// full-page transfer request. Both orders see the same descriptor/data.
const memory = new Uint8Array(4096), received = [];
const controllerCPU = {
    io: { register_mmio() {} }, mem8: memory,
    ram_offset: (a, n) => a >= 0 && a + n <= memory.length ? a : -1,
    write_blob_physical: (bytes, a) => memory.set(bytes, a),
    read_blob_physical: (a, n) => memory.subarray(a, a + n),
};
const channelDMA = new AppleCDMA(controllerCPU, (n, level) => received.push([n, level]));
let completeRead;
const media = { read(bus, ce, row, done) {
    assert.deepEqual([bus, ce, row], [0, 0, 0x10203]);
    completeRead = done;
} };
const flashPort = new AppleH2FMI(controllerCPU, 0x81200000, 0, media, () => {}, channelDMA);
flashPort.configure(ids, 0);
const descriptor = new DataView(memory.buffer);
descriptor.setUint32(0x104, 0x103, true);
descriptor.setUint32(0x108, 0x200, true);
descriptor.setUint32(0x10C, 4, true);
const issue = () => {
    flashPort.write(0x100C, 1);
    flashPort.write(0x1018, 0x02030002);
    flashPort.write(0x101C, 1);
    flashPort.write(0x1014, 0x3000);
    flashPort.write(0x1010, 11);
};
const arm = () => {
    channelDMA.write(0x5008, 0x81200014);
    channelDMA.write(0x500C, 4);
    channelDMA.write(0x5014, 0x100);
    channelDMA.write(0x5000, 0x1C0009);
};
for(const early of [true, false])
{
    flashPort.reset();
    issue();
    assert.equal(flashPort.read(0x1044), 0);
    completeRead(Uint8Array.of(0, 1, 11, 22, 33, 44));
    assert.equal(flashPort.read(0x1044), 11);
    memory.fill(0, 0x200, 0x204);
    if(early) arm();
    flashPort.write(4, 3);
    if(!early) arm();
    assert.deepEqual(Array.from(memory.subarray(0x200, 0x204)), [11, 22, 33, 44]);
    assert.equal(channelDMA.read(0x5000), 0x80008);
    assert.deepEqual(received.at(-1), [5, true]);
    channelDMA.write(0x5000, 0x80000);
    assert.deepEqual(received.at(-1), [5, false]);
}
issue();
flashPort.reset();
completeRead(Uint8Array.of(99));
assert.equal(flashPort.read(0x1044), 0, "stale read cannot complete after reset");
console.log("PASS: NAND row/column, async completion, both CDMA request orders and reset during read");

// The firmware sends data and spare bytes via separate scatterlists, then
// acknowledges command delivery before polling the selected NAND chip.
let programmed = null, finishProgram, erasedRow;
media.program = (bus, ce, row, page, done) => {
    assert.deepEqual([bus, ce, row], [0, 0, 0x10203]);
    programmed = page;
    finishProgram = done;
};
media.erase = (bus, ce, row, done) => { erasedRow = row; done(); };
flashPort.reset();
issue();
completeRead(Uint8Array.of(0, 1, 90, 91, 92, 93));
flashPort.write(0x1044, 11);
flashPort.write(4, 3);
flashPort.write(4, 6); // IOP resets both FIFOs before arming the program channels
arm();
assert.equal(channelDMA.read(0x500C), 4, "a previous read must not consume the next program descriptor");
flashPort.write(0x100C, 1);
flashPort.write(0x1018, 0x02030002);
flashPort.write(0x101C, 1);
flashPort.write(0x1014, 0x80);
flashPort.write(0x1010, 9);
assert.equal(flashPort.read(0x1044), 9);
flashPort.write(0x1044, 9);
flashPort.write(0, 0xF5);
flashPort.write(4, 5);
channelDMA.write(0x6008, 0x81200018);
channelDMA.write(0x600C, 4);
channelDMA.write(0x6014, 0x100);
channelDMA.write(0x6000, 9);
flashPort.write(0x1014, 0x1000);
flashPort.write(0x1010, 2);
assert.deepEqual(Array.from(programmed.subarray(0, 6)), [255, 255, 11, 22, 33, 44]);
assert.deepEqual(Array.from(programmed.subarray(8192, 8196)), [11, 22, 33, 44]);
assert.equal(flashPort.read(0x1044), 2);
flashPort.write(0x1044, 2);
flashPort.write(0x1014, 0x70);
flashPort.write(0x1010, 0x50);
assert.equal(flashPort.read(0x1048), 0x80, "program is still busy after the sequencer interrupt");
flashPort.write(0x1044, 0x20);
finishProgram();
assert.equal(flashPort.read(0x1044), 0, "host completion must not repeat the sequencer interrupt");
flashPort.write(0x1010, 0x50);
assert.equal(flashPort.read(0x1048), 0xC0);
flashPort.write(0x1044, 0x20);
flashPort.write(0x1018, 0x10200);
flashPort.write(0x1014, 0xD060);
flashPort.write(0x1010, 11);
assert.equal(erasedRow, 0x10200);
assert.equal(flashPort.read(0x1044), 11);
console.log("PASS: NAND program payload, spare DMA, confirm, asynchronous completion and block erase");

// A page can end halfway through a descriptor. Restoring at that point
// must resume at the saved byte and interrupt only after the final page.
descriptor.setUint32(0x100, 0x120, true);
descriptor.setUint32(0x104, 3, true);
descriptor.setUint32(0x10C, 6, true);
descriptor.setUint32(0x124, 0x103, true);
descriptor.setUint32(0x128, 0x220, true);
descriptor.setUint32(0x12C, 2, true);
channelDMA.write(0x500C, 8);
channelDMA.write(0x5014, 0x100);
channelDMA.write(0x5000, 9);
const port = 0x81200014;
channelDMA.transfer(port, Uint8Array.of(1, 2, 3, 4), true);
assert.equal(channelDMA.read(0x500C), 4);
assert.equal(channelDMA.read(0x5000), 9);
const dmaState = channelDMA.get_state();
channelDMA.reset();
channelDMA.set_state(dmaState);
channelDMA.transfer(port, Uint8Array.of(5, 6, 7, 8), true);
assert.equal(channelDMA.read(0x5000), 0x80008);
assert.deepEqual([...memory.subarray(0x200, 0x206), ...memory.subarray(0x220, 0x222)], [1, 2, 3, 4, 5, 6, 7, 8]);
console.log("PASS: CDMA burst resumes inside a scatterlist descriptor after snapshot restore");

// The 13G37 SPI1 transmit driver uses a ring with a zero channel byte count.
const ringDma = new AppleCDMA(controllerCPU);
const spiDmaBank = 17 * 0x1000, spiTxFifo = 0x32100010;
descriptor.setUint32(0x600, 0x620, true);
descriptor.setUint32(0x604, 0x02000303, true);
descriptor.setUint32(0x608, 0x800, true);
descriptor.setUint32(0x60C, 0x400, true);
descriptor.setUint32(0x628, 0, true); // the next descriptor has not been queued
const txData = Uint8Array.from({ length: 0x400 }, (_, i) => i ^ (i >>> 8));
memory.set(txData, 0x800);
ringDma.write(spiDmaBank + 4, 0x20082);
ringDma.write(spiDmaBank + 8, spiTxFifo);
ringDma.write(spiDmaBank + 0x14, 0x600);
ringDma.write(spiDmaBank, 0x02000019);
const transmitted = new Uint8Array(txData.length);
assert.equal(ringDma.transfer(spiTxFifo, transmitted.subarray(0, 128), false), 0);
assert.equal(ringDma.read(spiDmaBank + 0x10), 0x880);
assert.equal(ringDma.read(spiDmaBank + 0x14), 0x600);
assert.equal(ringDma.transfer(spiTxFifo, transmitted.subarray(128), false), 0);
assert.equal(ringDma.read(spiDmaBank + 0x0C), 0);
assert.equal(ringDma.read(spiDmaBank + 0x14), 0x620);
assert.equal(ringDma.read(spiDmaBank), 0x80018);
assert.deepEqual(transmitted, txData);
console.log("PASS: N94 SPI1 CDMA follows a zero-count ring and advances its cursor");

const panelPort = 0x3A20103C, panelBank = 43 * 0x1000;
const panelDMA = new AppleCDMA(controllerCPU, (channel, level) => received.push([channel, level]), { channels: 44 });
const dmaPanel = new AppleCLCD(controllerCPU, hub, { set_line() {} }, { dma: panelDMA, command_port: panelPort });
descriptor.setUint32(0xA04, 0x103, true);
descriptor.setUint32(0xA08, 0xA40, true);
descriptor.setUint32(0xA0C, 12, true);
descriptor.setUint32(0xA40, 0x80020012, true); // swap tag 0x12 followed by two words
descriptor.setUint32(0xA44, 0x00014044, true); // one write to the scanout address
descriptor.setUint32(0xA48, 0x80004000, true);
panelDMA.write(panelBank + 8, panelPort);
panelDMA.write(panelBank + 0x0C, 12);
panelDMA.write(panelBank + 0x14, 0xA00);
panelDMA.write(panelBank, 9);
assert.deepEqual(received.at(-1), [43, true]);
assert.equal(dmaPanel.dma_command_bytes, 12);
assert.notEqual(dmaPanel.regs[0x4044 >>> 2], 0x80004000, "The queued address only changes at retrace");
dmaPanel.on_vblank();
assert.equal(dmaPanel.regs[0x4044 >>> 2], 0x80004000);
assert.equal(dmaPanel.regs[0x1048 >>> 2], 0x12);
assert.equal(dmaPanel.performance.swaps, 1);
console.log("PASS: N94 CLCD channel 43 feeds the panel command FIFO and applies the swap at retrace");

// The IOP refills a descriptor list when it receives the completion IRQ
// with bytes still outstanding. Place that boundary inside one FIFO read.
flashPort.reset();
issue();
completeRead(Uint8Array.of(0, 0, 15, 16, 17, 18));
descriptor.setUint32(0x104, 0x103, true);
descriptor.setUint32(0x108, 0x200, true);
descriptor.setUint32(0x10C, 2, true);
arm();
flashPort.write(4, 3);
assert.equal(channelDMA.read(0x5000), 0x80008);
assert.equal(channelDMA.read(0x500C), 2);
assert.deepEqual([...memory.subarray(0x200, 0x202)], [15, 16]);
flashPort.set_state(flashPort.get_state());
channelDMA.set_state(channelDMA.get_state());
descriptor.setUint32(0x108, 0x220, true);
channelDMA.write(0x5000, 0x80000);
channelDMA.write(0x5000, 9);
assert.deepEqual([...memory.subarray(0x220, 0x222)], [17, 18]);
assert.equal(channelDMA.read(0x500C), 0);
assert.equal(channelDMA.read(0x5000), 0x80008);
console.log("PASS: NAND CDMA list refill interrupts preserve residual count and FIFO position across restore");

// A fast spare channel must not advance the IOP to another NAND row
// while the data channel is stopped for its descriptor refill interrupt.
flashPort.reset();
flashPort.write(0, 0xF5);
issue();
const fullRow = new Uint8Array(8192 + 436);
fullRow.set([21, 22, 23, 24], 2);
completeRead(fullRow);
channelDMA.write(0x600C, 2);
channelDMA.write(0x6000, 9);
flashPort.write(4, 3);
assert.equal(channelDMA.read(0x600C), 0);
assert.equal(flashPort.read(0xC) & 2, 0, "read completion waits for the data channel");
channelDMA.write(0x500C, 2);
channelDMA.write(0x5000, 9);
assert.equal(flashPort.read(0xC) & 2, 2);
console.log("PASS: spare completion waits for NAND data DMA before retiring the read");

// Reads on separate CEs may overlap. Switching back before draining the
// FIFO must select that chip's row even after saving and restoring.
const callbacks = [];
const banks = new AppleH2FMI(controllerCPU, 0x81200000, 0, {
    read(bus, ce, row, done) { callbacks[ce] = done; },
}, () => {}, channelDMA);
const twoIds = new Uint8Array(256);
twoIds[0] = twoIds[8] = 0xEC;
banks.configure(twoIds, 0);
banks.write(0x100C, 1);
banks.write(0x1014, 0x3000);
banks.write(0x1010, 11);
callbacks[0](new Uint8Array(8).fill(0x35));
assert.equal(banks.read(0x14), 0x35353535);
banks.write(0x100C, 0);
assert.equal(banks.read(0x200C), 0, "IOP reads the completed page's ECC result after releasing CE");
banks.write(0x100C, 2);
assert.equal(banks.read(0x200C), 2, "unloaded CE has erased ECC status");
assert.equal(banks.read(0x14), 0xFFFFFFFF, "unloaded CE has its own erased data register");
channelDMA.reset();
descriptor.setUint32(0x104, 0x103, true);
descriptor.setUint32(0x108, 0x200, true);
descriptor.setUint32(0x10C, 4, true);
banks.write(0, 0xF5);
banks.write(4, 3);
arm();
assert.deepEqual([...memory.subarray(0x200, 0x204)], [255, 255, 255, 255], "DMA sees the unloaded CE");
banks.reset();
for(const mask of [1, 2])
{
    banks.write(0x100C, mask);
    banks.write(0x1014, 0x3000);
    banks.write(0x1010, 11);
}
callbacks[1](Uint8Array.of(22, 0, 0, 0));
callbacks[0](Uint8Array.of(11, 0, 0, 0));
const bankState = banks.get_state();
banks.reset();
banks.set_state(bankState);
for(const [mask, byte] of [[2, 22], [1, 11]])
{
    banks.write(0x100C, mask);
    assert.equal(banks.read(0x14), byte);
}
console.log("PASS: interleaved chip read registers survive out-of-order completions and restore");

// A chip can prepare its next page while another chip's stream is
// waiting for a DMA descriptor. Retain the FIFO source across restore.
channelDMA.reset();
descriptor.setUint32(0x108, 0x200, true);
descriptor.setUint32(0x10C, 4, true);
banks.write(0, 0xF5);
banks.write(0x100C, 1);
banks.write(4, 3);
banks.write(0x100C, 2);
banks.write(0x1014, 0x3000);
banks.write(0x1010, 11);
callbacks[1](Uint8Array.of(99, 98, 97, 96));
banks.set_state(banks.get_state());
arm();
assert.deepEqual([...memory.subarray(0x200, 0x204)], [11, 0, 0, 0], "descriptor must drain the armed chip");
assert.equal(banks.read(0x14), 0x60616263, "the newly prepared chip remains available");
console.log("PASS: chip prefetch preserves the active NAND DMA stream");

// An erase on CE1 can overlap an array read on CE0. NAND STATUS is
// chip-local; completing one operation must not discard the other one's IRQ.
let finishErase;
banks.nand.erase = (_bus, _ce, _row, done, fail) => { finishErase = { done, fail }; };
banks.reset();
banks.write(0x100C, 1);
banks.write(0x1014, 0x3000);
banks.write(0x1010, 11);
banks.write(0x1014, 0x70);
assert.equal(banks.read(0x1024) & 0x40, 0, "CE0 stays busy until its read completes");
banks.write(0x100C, 2);
assert.equal(banks.read(0x1024), 0xC0, "CE1 is independently ready");
banks.write(0x1014, 0xD060);
banks.write(0x1010, 9);
assert.equal(banks.read(0x1044), 0, "erase does not release the sequencer while its host block is pending");
callbacks[0](Uint8Array.of(31, 0, 0, 0));
assert.equal(banks.read(0x1044), 11);
banks.write(0x1044, 11);
banks.write(0x1014, 0x70);
assert.equal(banks.read(0x1024) & 0x40, 0, "CE1 is still erasing");
finishErase.fail();
assert.equal(banks.read(0x1044), 9, "erase retires exactly once, even on failure");
banks.write(0x1044, 9);
assert.equal(banks.read(0x1024), 0xC1);
const failedState = banks.get_state();
banks.reset();
banks.set_state(failedState);
assert.equal(banks.read(0x1024), 0xC1);
banks.write(0x100C, 1);
assert.equal(banks.read(0x1024), 0xC0);
banks.write(0x1014, 0);
assert.equal(banks.read(0x14), 31);
console.log("PASS: overlapping read and erase keep separate ready, fail and completion state per NAND chip");

// Boot-page programs do not use CDMA. 10B329 polls the TX FIFO before
// writing three 512-byte sectors, acknowledging each one independently.
flashPort.reset();
flashPort.write(0, 0xF0);
flashPort.write(0x100C, 1);
flashPort.write(0x1018, 0x02030000);
flashPort.write(0x101C, 1);
flashPort.write(0x1014, 0x80);
flashPort.write(0x1010, 9);
for(let sector = 0; sector < 3; sector++)
{
    flashPort.write(4, 5);
    assert.equal(flashPort.read(0x1C) & 0x18, 0x18);
    for(let word = 0; word < 128; word++)
    {
        if(sector === 1 && word === 99)
        {
            const state = flashPort.get_state();
            flashPort.reset();
            flashPort.set_state(state);
        }
        flashPort.write(0x14, sector * 128 + word);
    }
    assert.equal(flashPort.read(0x1C) & 0x18, 0);
    assert.equal(flashPort.read(0xC) & 2, 2);
    flashPort.write(0xC, 2);
}
flashPort.write(0x1014, 0x1000);
flashPort.write(0x1010, 2);
for(let i = 0; i < 384; i++)
    assert.equal(new DataView(programmed.buffer, programmed.byteOffset).getUint32(i * 4, true), i);
assert.ok(programmed.subarray(1536).every(b => b === 255));
finishProgram();
console.log("PASS: PIO boot-page programming, individual FIFO sectors and snapshot during a sector");

for(const remaining of [0, 1, 2, 3])
{
    flashPort.reset();
    flashPort.write(0x100C, 1);
    flashPort.write(0x1018, 0x02030000 + 8192 - remaining);
    flashPort.write(0x101C, 1);
    flashPort.write(0x1014, 0x80);
    flashPort.write(0x1010, 9);
    flashPort.write(4, 5);
    if(remaining === 1)
    {
        const pending = flashPort.get_state(), overrun = pending.slice();
        overrun[11] = -3;
        flashPort.set_state(overrun);
        flashPort.write(0x1014, 0x1000);
        flashPort.write(0x1010, 2);
        flashPort.write(0x1014, 0x70);
        assert.equal(flashPort.read(0x1024), 0xC1, "a legacy overrun cannot commit damaged spare bytes");
        flashPort.set_state(pending);
    }
    if(remaining) flashPort.write(0x14, 0x44332211);
    assert.equal(flashPort.read(0x1C) & 0x18, 0, "tail exhausts the FIFO");
    assert.equal(flashPort.read(0xC) & 2, 2, "tail signals completion");
    programmed = null;
    flashPort.write(0x1014, 0x1000);
    flashPort.write(0x1010, 2);
    assert.deepEqual([...programmed.subarray(8192 - remaining, 8192)], [0x11, 0x22, 0x33].slice(0, remaining));
    assert.ok(programmed.subarray(8192).every(b => b === 255), "PIO leaves spare intact");
    finishProgram();
}

// The guest AES driver first configures both channels without START and
// then reads each control register back to set START. Both AP IRQs fire.
const aesPorts = new Map(), aesIrqs = [];
const pair = new AppleCDMA({ ...controllerCPU, io: { register_mmio(base, len, port) { aesPorts.set(base, port); } } },
    (n, level) => aesIrqs.push([n, level]));
const aesPort = aesPorts.get(0x87800000), cdmaPort = aesPorts.get(0x87000000);
const wr = (offset, value) => cdmaPort.write(offset, 4, value);
function pairTransfer(config, key, iv, input)
{
    for(let i = 0; i < 4; i++) aesPort.write(0x1010 + 4 * i, 4, iv.readUInt32LE(i * 4));
    for(let i = 0; i < key.length; i += 4) aesPort.write(0x1020 + i, 4, key.readUInt32LE(i));
    aesPort.write(0x1000, 4, config);
    memory.set(input, 0x400);
    for(const [n, addr, mode] of [[1, 0x400, 0x188], [2, 0x600, 0x88]])
    {
        const d = 0x300 + n * 16;
        descriptor.setUint32(d, 0, true);
        descriptor.setUint32(d + 4, n === 1 ? 0x30103 : 0x103, true);
        descriptor.setUint32(d + 8, addr, true);
        descriptor.setUint32(d + 12, input.length, true);
        wr(n * 4096, 2);
        wr(n * 4096 + 20, d);
        wr(n * 4096, mode);
        wr(n * 4096 + 12, input.length);
        assert.equal(pair.read(n * 4096), mode);
    }
    wr(0x1000, pair.read(0x1000) | 1);
    assert.equal(pair.read(0x100C), input.length);
    wr(0x2000, pair.read(0x2000) | 1);
    assert.deepEqual(aesIrqs.slice(-2), [[1, true], [2, true]]);
    for(const n of [1, 2])
    {
        assert.ok(pair.read(n * 4096) & 0x80000);
        assert.equal(pair.read(n * 4096 + 12), 0);
    }
    return Buffer.from(memory.subarray(0x600, 0x600 + input.length));
}
const blockIV = Buffer.from("000102030405060708090a0b0c0d0e0f", "hex");
const blockKey = Buffer.from("2b7e151628aed2a6abf7158809cf4f3c", "hex");
const clear = Buffer.from("6bc1bee22e409f96e93d7e117393172aae2d8a571e03ac9c9eb76fac45af8e51", "hex");
const encrypted = Buffer.from("7649abac8119b246cee98e9b12e9197d5086cb9b507219ee95db113a917678b2", "hex");
assert.deepEqual(pairTransfer(0x130100, blockKey, blockIV, clear), encrypted);
assert.deepEqual(pairTransfer(0x120100, blockKey, blockIV, encrypted), clear);
const ecb = Buffer.from("3ad77bb40d7a3660a89ecaf32466ef97f5d3d58503b9699de785895a96fdbaaf", "hex");
const ecb_clear = Buffer.concat(Array(32).fill(clear));
const ecb_ciphertext = Buffer.concat(Array(32).fill(ecb));
assert.deepEqual(pairTransfer(0x110100, blockKey, blockIV, ecb_clear), ecb_ciphertext);
assert.deepEqual(pairTransfer(0x100100, blockKey, blockIV, ecb_ciphertext), ecb_clear);
assert.deepEqual(pair.aes_bytes(0x404, 16), Uint8Array.from(blockIV), "ECB does not use or advance the context IV");
const uid835 = pairTransfer(0x030100, Buffer.alloc(0), Buffer.alloc(16), Buffer.alloc(16, 1));
assert.equal(uid835.toString("hex"), "75cbb019857f831fffd9e66d0110f2a9");
console.log("PASS: paired CDMA AES-CBC and AES-ECB, fixed N90 UID derivation and both completion interrupts");
pair.uid = N94_UID;
const a5_keybag_key = pairTransfer(0x4B0100, Buffer.alloc(0), Buffer.alloc(16), Buffer.alloc(16, 1));
assert.equal(a5_keybag_key.toString("hex"), "1fc30699f8826751136018428680cfb8");
console.log("PASS: A5 CDMA AES-CBC 256-bit hardware key used by the 13G37 kernel");

const fifoAes = new AppleCDMA({ ...controllerCPU, io: { register_mmio() {} } }, undefined, { inline_aes: true });
const fifoAddress = 0x31200014, fifoChannel = 5 * 4096, fifoIV = 0x800, fifoData = 0x820;
const aes256Key = Buffer.from("603deb1015ca71be2b73aef0857d77811f352c073b6108d72d9810a30914dff4", "hex");
const aes256Ciphertext = Buffer.from("f58c4c04d6e5f1ba779eabfb5f7bfbd69cfc4e967edb808d679f777bc6702c7d", "hex");
function startProtectedFifo(setup)
{
    fifoAes.aes[0x800] = setup;
    for(let i = 0; i < aes256Key.length; i += 4) fifoAes.aes[0x808 + i / 4] = aes256Key.readUInt32LE(i);
    descriptor.setUint32(fifoIV, fifoData, true);
    descriptor.setUint32(fifoIV + 4, 2, true);
    memory.set(blockIV, fifoIV + 16);
    descriptor.setUint32(fifoData, 0, true);
    descriptor.setUint32(fifoData + 4, 0x103, true);
    descriptor.setUint32(fifoData + 8, 0xA00, true);
    descriptor.setUint32(fifoData + 12, clear.length, true);
    fifoAes.write(fifoChannel + 8, fifoAddress);
    fifoAes.write(fifoChannel + 12, clear.length);
    fifoAes.write(fifoChannel + 20, fifoIV);
    fifoAes.write(fifoChannel, 0x209);
}
startProtectedFifo(0x1A0500);
const nandCiphertext = Uint8Array.from(aes256Ciphertext);
assert.equal(fifoAes.transfer(fifoAddress, nandCiphertext.subarray(0, 16), true), 0);
assert.equal(fifoAes.read(fifoChannel + 12), 16);
const fifoAesState = fifoAes.get_state();
fifoAes.reset(); fifoAes.set_state(fifoAesState);
assert.equal(fifoAes.transfer(fifoAddress, nandCiphertext.subarray(16), true), 0);
assert.deepEqual(Buffer.from(memory.subarray(0xA00, 0xA00 + clear.length)), clear);
assert.deepEqual(Buffer.from(nandCiphertext), aes256Ciphertext, "the NAND cache retains ciphertext");
assert.ok(fifoAes.read(fifoChannel) & 0x80000);
startProtectedFifo(0x1B0500);
const fifoWrite = new Uint8Array(clear.length);
assert.equal(fifoAes.transfer(fifoAddress, fifoWrite, false), 0);
assert.deepEqual(Buffer.from(fifoWrite), aes256Ciphertext);
console.log("PASS: N94 protected NAND DMA reads, writes and snapshot during an AES-CBC stream");

let nativeOff = 0;
const offPMU = new AppleI2C(cpu,0x83200000,19,vic,true,null,null,null,()=>nativeOff++);
function offRegister(value)
{
    offPMU.write(0,0x74); offPMU.write(0x10,0x12); offPMU.write(0x18,1);
    offPMU.write(0x20,value); offPMU.write(0x24,5);
}
offRegister(0x10); assert.equal(nativeOff,0);
offRegister(0x11); assert.equal(nativeOff,1);
offRegister(0x11); assert.equal(nativeOff,1,"a held OOCSHDWN bit does not request power twice");
const offState=offPMU.get_state();offPMU.reset();offPMU.set_state(offState);
assert.equal(nativeOff,1,"restoring registers does not replay a hardware write");
offPMU.reset();offRegister(0x11);assert.equal(nativeOff,2);
console.log("PASS: D1815 native shutdown edge, ordinary control writes and snapshot without replay");

let n94PowerOff = 0;
let rtcSeconds = 0x1234FFFF;
let pmuTime = 1000;
let adcInterrupts = 0;
const pmu = new AppleD1881(() => n94PowerOff++, { now: () => pmuTime, wall_time: () => rtcSeconds * 1000 },
    () => adcInterrupts++);
let fifoIRQ = false;
const n94Fifo = new AppleFifoI2C(cpu, 0x33200000, 0x12, { set_line(irq, level) {
    assert.equal(irq, 0x12);
    fifoIRQ = level;
} }, new Map([[0x74, pmu]]));
n94Fifo.write(0x18, 0x08000000);
n94Fifo.write(0, 0x1E8);
n94Fifo.write(0, 0x16);
n94Fifo.write(0, 0x201);
assert.equal(pmu.read(0x16), 1);
assert.equal(fifoIRQ, true);
n94Fifo.write(0x14, 0x08000000);
assert.equal(fifoIRQ, false);
// Sequence captured from the stock D1881 driver. The STOP after its index
// write and the following read address leave the selected register intact.
for(const word of [0x1E8, 0x216, 0x1E9, 0x601]) n94Fifo.write(0, word);
const fifoState = n94Fifo.get_state(), pmuState = pmu.get_state();
n94Fifo.reset(); pmu.reset();
assert.equal(n94Fifo.read(4), 0x100);
n94Fifo.set_state(fifoState); pmu.set_state(pmuState);
assert.equal(fifoIRQ, true);
assert.equal(n94Fifo.read(4), 1);
assert.equal(n94Fifo.read(4), 0x100);
n94Fifo.write(0x14, 0xFFFFFFFF);
n94Fifo.write(0, 0x192); n94Fifo.write(0, 0x200);
assert.equal(n94Fifo.read(0x14), 0x08200018, "missing slave latches NAK, with both bus pins high");
n94Fifo.write(0x14, 0xFFFFFFFF);
for(const word of [0x1E8, 0x216, 0x1E9, 0x601]) n94Fifo.write(0, word);
n94Fifo.write(0x2C, 0x100);
n94Fifo.write(0x18, 0x00B00040);
assert.equal(fifoIRQ, true, "10B329 can wait for the receive threshold instead of STOP");
assert.equal(n94Fifo.read(0x08), 0x100);
assert.equal(n94Fifo.read(4), 1);
assert.equal(fifoIRQ, false);
for(const word of [0x1E8, 0x25D, 0x1E9, 0x401]) n94Fifo.write(0, word);
assert.equal(n94Fifo.read(4), 0xFF);
rtcSeconds++;
const rtcState = pmu.get_state();
pmu.reset(); pmu.set_state(rtcState);
n94Fifo.write(0, 0x603);
assert.deepEqual(Array.from({ length: 3 }, () => n94Fifo.read(4)), [0xFF, 0x34, 0x12],
    "the remaining bytes of a D1881 read must retain the original RTC sample");
for(const word of [0x1E8, 0x25D, 0x1E9, 0x604]) n94Fifo.write(0, word);
assert.deepEqual(Array.from({ length: 4 }, () => n94Fifo.read(4)), [0, 0, 0x35, 0x12],
    "a new I2C transaction latches the next RTC second");
for(const word of [0x1E8, 0x15, 0x202]) n94Fifo.write(0, word);
assert.equal(n94PowerOff, 0);
for(let i = 0; i < 2; i++) for(const word of [0x1E8, 0x15, 0x201]) n94Fifo.write(0, word);
assert.equal(n94PowerOff, 1, "Only the D1881 power off edge removes power");
pmu.set_state(pmu.get_state());
assert.equal(n94PowerOff, 1, "Restoring D1881 state does not remove power again");
console.log("PASS: N94 I2C command FIFO, D1881 RTC and native shutdown, NAK, receive threshold and snapshot");

pmu.write(0x0F, 0x20);
pmu.write(0x43, 0x43);
assert.equal(pmu.timer(pmuTime), 100, "ADC power alone does not start the conversion");
pmu.write(0x43, 0x63);
const adcState = pmu.get_state();
pmu.reset();
pmu.set_state(adcState);
pmuTime += 19;
assert.equal(pmu.timer(pmuTime), 1);
assert.equal(pmu.read(0x02) & 0x20, 0);
pmu.timer(++pmuTime);
assert.equal(pmu.irq_pin_level(), true);
assert.equal(adcInterrupts, 0, "completion respects the event mask");
pmu.write(0x0F, 0);
assert.equal(adcInterrupts, 1);
assert.equal(pmu.irq_pin_level(), false);
for(const word of [0x1E8, 0x202, 0x1E9, 0x601]) n94Fifo.write(0, word);
assert.equal(n94Fifo.read(4), 0x20);
assert.equal(pmu.irq_pin_level(), true);
assert.equal(pmu.read(0x02) & 0x20, 0, "reading the interrupt status clears completion");
assert.equal(pmu.read(0x44), 0);
assert.equal(pmu.read(0x45), 2);
pmu.set_state(adcState.slice(0, 2));
assert.equal(pmu.timer(pmuTime), 100, "an older snapshot has no pending ADC conversion");
console.log("PASS: D1881 ADC delay, snapshot, masked completion and native event bank");
