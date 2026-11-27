// Direct-boot metadata on a tiny independently constructed ARM Mach-O and
// device tree. No Apple code or images are part of this test.
import assert from "node:assert/strict";
import { load_n90_kernel } from "../../src/apple/boot.js";
import { load_n94_kernel, N94_RAM_BASE } from "../../src/apple/n94_boot.js";
import { dt_parse, dt_serialize, dt_find, dt_property, dt_cells } from "../../src/apple/devicetree.js";

const kernel = new Uint8Array(4096), k = new DataView(kernel.buffer);
const set = (at, ...words) => words.forEach((word, i) => k.setUint32(at + i * 4, word, true));
set(0, 0xfeedface, 12, 9, 2, 2, 56 + 84, 0);
set(28, 1, 56);
kernel.set(new TextEncoder().encode("__TEXT"), 36);
set(52, 0x80001000, 4096, 0, 4096, 7, 5, 0, 0);
set(84, 5, 84, 1, 17);
set(100 + 15 * 4, 0x80001800, 0x13);
const ascii = text => new TextEncoder().encode(text + "\0");
const cells = (...words) => {
    const bytes = new Uint8Array(words.length * 4), view = new DataView(bytes.buffer);
    words.forEach((word, i) => view.setUint32(i * 4, word, true)); return bytes;
};
const node = (name, properties = {}, children = []) => ({
    properties: Object.entries({ name: ascii(name), ...properties }).map(([name, value]) => ({ name, value, placeholder: false })), children,
});
function handoff(scale, clock = 0, calibration = new Uint8Array(40), install = false, mac = new Uint8Array(6))
{
    const frequencies = new Uint8Array(256);
    new DataView(frequencies.buffer).setUint32(0x22 * 4, clock, true);
    const tree = node("device-tree", { compatible: ascii("N90AP") }, [
        node("chosen", scale === undefined ? {} : { "display-scale": cells(scale) }),
        node("cpus", {}, [node("cpu0")]), node("memory"), node("vram"), node("pram"),
        node("arm-io", { "clock-frequencies": frequencies }, [node("mipi-dsim", {}, [node("lcd", { "lcd-panel-id": cells(0) })]), node("spi2"),
            node("sdio", { "local-mac-address": mac, reg: cells(0, 4096) }),
            node("i2c2", {}, [node("accelerometer", { "accel-sensitivity-calibration": calibration }), node("inv-gyro")])]),
    ]);
    const ram = new Uint8Array(1 << 20), result = load_n90_kernel(ram, kernel, dt_serialize(tree), null, undefined, false, false, install);
    const args = result.r0 - 0x40000000, view = new DataView(ram.buffer);
    const start = view.getUint32(args + 0x30, true) - 0x80000000, length = view.getUint32(args + 0x34, true);
    assert.equal(result.entry, 0x40001800);
    if(install)
    {
        const arena = result.install_arena;
        assert.equal(arena.size, 128 << 10);
        assert.ok(view.getUint32(args + 16, true) >= arena.physical + arena.size);
        assert.equal(result.memory_end, view.getUint32(args + 16, true));
        assert.ok(ram.subarray(arena.physical - 0x40000000, arena.physical - 0x40000000 + arena.size).every(b => b === 0));
    }
    else assert.equal(result.install_arena, null);
    return dt_parse(ram.subarray(start, start + length));
}
for(const input of [undefined, 0, 1, 2, 3])
{
    const tree = handoff(input);
    assert.deepEqual(dt_cells(dt_property(dt_find(tree, "/chosen"), "display-scale").value), [input || 2]);
    assert.deepEqual(dt_cells(dt_property(dt_find(tree, "/arm-io/mipi-dsim/lcd"), "lcd-panel-id").value), [1]);
    assert.equal(dt_find(tree, "/arm-io/spi2"), null);
    const clocks = dt_cells(dt_property(dt_find(tree, "/arm-io"), "clock-frequencies").value);
    assert.equal(clocks[0x22], 100000000);
    assert.equal(clocks[0x2f], 24000000);
    assert.equal(clocks[0x30], 24000000);
    assert.equal(clocks[0x29], 51300000);
    assert.deepEqual(dt_property(dt_find(tree, "/arm-io/sdio"), "local-mac-address").value,
        Uint8Array.of(0x52, 0x54, 0, 0x86, 0x90, 1));
    assert.deepEqual(dt_cells(dt_property(dt_find(tree, "/arm-io/i2c2/accelerometer"), "accel-sensitivity-calibration").value),
        [65536, 0, 0, 0, 65536, 0, 0, 0, 65536, 0]);
    assert.deepEqual(dt_cells(dt_property(dt_find(tree, "/arm-io/i2c2/inv-gyro"), "gyro-sensitivity-calibration").value),
        [65536, 0, 0, 0, 65536, 0, 0, 0, 65536, 0]);
}
const preserved = handoff(2, 123456789);
const installer = handoff(2, 0, undefined, true);
assert.deepEqual(dt_cells(dt_property(dt_find(installer, "/chosen"), "v86,install-service").value), [1]);
assert.equal(dt_property(dt_find(installer, "/chosen"), "v86,gles-backdoor"), null);
assert.equal(dt_cells(dt_property(dt_find(preserved, "/arm-io"), "clock-frequencies").value)[0x22], 123456789);
const calibration = cells(65537, 1, 0, -1, 65535, 0, 0, 0, 65536, 0);
const supplied_mac = Uint8Array.of(2, 3, 4, 5, 6, 7);
assert.deepEqual(dt_property(dt_find(handoff(2, 0, calibration, false, supplied_mac), "/arm-io/sdio"), "local-mac-address").value, supplied_mac);
assert.deepEqual(dt_property(dt_find(handoff(2, 0, calibration), "/arm-io/i2c2/accelerometer"),
    "accel-sensitivity-calibration").value, calibration);
console.log("PASS: N90 Retina scale, panel, SPI clocks and sensor calibration fill zero placeholders and preserve configured values");

function n94_calibration(input, ramdisk = null, gles = false, product_id = new Uint8Array(20), cellular = false, mac = new Uint8Array(6), install = null)
{
    const tree = node("device-tree", { compatible: ascii("N94AP\0iPhone4,1") }, [
        node("chosen", {}, [node("memory-map")]), node("cpus", {}, [node("cpu0"), node("cpu1")]),
        node("memory"), node("vram"), node("pram"),
        node("product", { "product-id": product_id }),
        node("baseband", { compatible: ascii("baseband,n94") }),
        node("arm-io", {}, [node("sgx", { compatible: ascii("gpu,s5l8940x"), "opengl-standard": cells(0x200) }),
            node("i2s0", { "function-pclk_gate": cells(0x42000000) }), node("i2s-switch"), node("ae2"), node("i2s1"),
            node("uart5", {}, [node("gas-gauge")]),
            node("uart3", {}, [node("bluetooth")]),
            node("usb-complex", {}, [node("usb-ehci", {}, [node("wlan", { "local-mac-address": mac }), node("hsic-baseband"), node("unimplemented")])]),
            node("i2c2", {}, [node("accelerometer", { "accel-sensitivity-calibration": input }),
            node("gyro", { "gyro-sensitivity-calibration": input })])]),
    ]);
    const ram = new Uint8Array(4 << 20);
    const handoff = load_n94_kernel(ram, kernel, dt_serialize(tree), ramdisk, undefined, false, false, gles, false, cellular, install);
    const { r0, install_arena: arena } = handoff;
    const args = r0 - N94_RAM_BASE, view = new DataView(ram.buffer);
    const start = view.getUint32(args + 0x30, true) - 0x80000000, length = view.getUint32(args + 0x34, true);
    const loaded = dt_parse(ram.subarray(start, start + length));
    if(install)
    {
        assert.deepEqual(dt_cells(dt_property(dt_find(loaded, "/chosen"), "v86,install-service").value), [1]);
        assert.equal(arena.physical, r0 + 4096); assert.equal(arena.virtual, arena.physical);
        assert.equal(arena.head, install.build === "13G37" ? 0x807801E0 : 0x804F0120);
        assert.ok(arena.physical + arena.size <= N94_RAM_BASE + handoff.length);
        assert.equal(view.getUint32(args + 0x10, true), N94_RAM_BASE + handoff.length);
        assert.ok(ram.subarray(arena.physical - N94_RAM_BASE, arena.physical - N94_RAM_BASE + arena.size).every(b => b === 0));
    }
    else assert.equal(arena, null);
    if(ramdisk)
    {
        assert.equal(dt_find(loaded, "/arm-io/usb-complex"), null);
        assert.equal(dt_find(loaded, "/arm-io/i2s0"), null);
    }
    else
    {
        assert.ok(dt_find(loaded, "/arm-io/i2s0"));
        assert.ok(dt_find(loaded, "/arm-io/i2s-switch"));
        assert.ok(dt_property(dt_find(loaded, "/arm-io/i2s0"), "function-pclk_gate"));
        assert.ok(dt_find(loaded, "/arm-io/ae2"));
        assert.ok(dt_find(loaded, "/arm-io/i2s1"));
        assert.ok(dt_find(loaded, "/arm-io/uart5"));
        assert.equal(dt_find(loaded, "/arm-io/uart5/gas-gauge"), null);
        assert.ok(dt_find(loaded, "/arm-io/uart3"));
        assert.equal(dt_find(loaded, "/arm-io/uart3/bluetooth"), null);
        const wlan = dt_find(loaded, "/arm-io/usb-complex/usb-ehci/wlan");
        assert.deepEqual(dt_property(wlan, "local-mac-address").value,
            mac.some(byte => byte !== 0) ? mac : Uint8Array.of(0x52, 0x54, 0, 0x86, 0x94, 1));
        assert.equal(!!dt_find(loaded, "/arm-io/usb-complex/usb-ehci/hsic-baseband"), cellular);
        assert.equal(dt_find(loaded, "/arm-io/usb-complex/usb-ehci/unimplemented"), null);
        assert.deepEqual(dt_cells(dt_property(dt_find(loaded, "/arm-io"), "usbphy-frequency").value), [24000000]);
    }
    assert.deepEqual(dt_property(dt_find(loaded, "/product"), "product-id").value,
        product_id.some(byte => byte !== 0) ? product_id : Uint8Array.from(Buffer.from("c079cf0f893fe51f5fe7e19ce5a24f81cd854aeb", "hex")));
    const sgx = dt_find(loaded, "/arm-io/sgx");
    if(gles)
    {
        assert.deepEqual(dt_property(sgx, "compatible").value, ascii("v86,gles-proxy"));
        assert.deepEqual(dt_cells(dt_property(sgx, "opengl-standard").value), [0x200]);
    }
    else assert.equal(sgx, null);
    const baseband = dt_find(loaded, "/baseband");
    if(ramdisk) assert.equal(baseband, null);
    else assert.deepEqual(dt_property(baseband, "compatible").value, ascii("baseband,n94"));
    const accel = dt_find(loaded, "/arm-io/i2c2/accelerometer");
    const gyro = dt_find(loaded, "/arm-io/i2c2/gyro");
    const gain = dt_property(accel, "accel-sensitivity-calibration").value;
    assert.deepEqual(dt_property(gyro, "gyro-sensitivity-calibration").value, gain);
    const inverse = dt_property(gyro, "gyro-sens-matrix-inverse");
    if(input.some(byte => byte !== 0)) assert.equal(inverse, null);
    else assert.deepEqual(dt_cells(inverse.value), [65536, 0, 0, 0, 65536, 0, 0, 0, 65536, 0]);
    return gain;
}
assert.deepEqual(dt_cells(n94_calibration(new Uint8Array(48))), [65536, 0, 0, 0, 65536, 0, 0, 0, 65536, 0, 0, 0]);
assert.deepEqual(n94_calibration(calibration), calibration);
assert.deepEqual(n94_calibration(calibration, Uint8Array.of(1)), calibration);
assert.deepEqual(n94_calibration(calibration, null, true), calibration);
assert.deepEqual(n94_calibration(calibration, null, false, new Uint8Array(20), true), calibration);
assert.deepEqual(n94_calibration(calibration, null, false, new Uint8Array(20), false, supplied_mac), calibration);
for(const build of ["10B329", "13G37"])
    assert.deepEqual(n94_calibration(calibration, null, false, new Uint8Array(20), false, supplied_mac, { model: "iPhone4,1", build }), calibration);
assert.deepEqual(n94_calibration(calibration, null, false,
    Uint8Array.from(Buffer.from("0fcf79c01fe53f899ce1e75f814fa2e5eb4a85cd", "hex"))), calibration);
console.log("PASS: N94 system boots expose native baseband controls and preserve configured sensor calibration");
console.log("PASS: N94 fills the missing iOS 6 product hash and retains a populated iOS 9 product identity");
console.log("PASS: N90 SDIO and N94 WLAN survive boot filtering without a cellular backend; configured MACs are retained");
