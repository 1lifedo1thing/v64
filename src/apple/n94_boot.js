// Direct XNU handoff for the N94 board.
import { CPU_TYPE_ARM, macho_parse } from "./macho.js";
import { dt_parse, dt_serialize, dt_find, dt_name, dt_property, dt_strings, dt_set, dt_walk } from "./devicetree.js";
import { PPN_CAUS, PPN_BLOCKS_PER_CAU, PPN_DATA, PPN_META, PPN_MLC_PAGES, PPN_SLC_PAGES } from "./ppn_geometry.js";
import { fill_sensor_calibration } from "./sensors.js";
import { N94_WLAN_MAC } from "./n94_wlan.js";
import { IOS_TRUST_ARENA_BYTES } from "../ios/runtime_trust.js";
import { install_target } from "../ios/install_target.js";
import { configure_n94_diagnostics } from "./n94_diagnostics.js";

export const N94_RAM_BASE = 0x80000000;
const KERNEL_VIRT_BASE = 0x80000000;
const DISPLAY = { width: 640, height: 960, stride: 640 * 4 };
const align = (n, unit) => Math.ceil(n / unit) * unit;
const encode = text => new TextEncoder().encode(text);

function cells(...values)
{
    const bytes = new Uint8Array(values.length * 4), view = new DataView(bytes.buffer);
    values.forEach((value, index) => view.setUint32(index * 4, value, true));
    return bytes;
}

export function configure_ppn_tree(tree)
{
    const flash = dt_find(tree, "/arm-io/flash-controller0/disk");
    if(!flash) throw new Error("Missing N94 flash device-tree node");
    const id = Uint8Array.of(0x98, 0, 4, 0x16, 0x14, 1, 0, 0);
    const ids = new Uint8Array(256);
    ids.set(id);
    ids.set(id, 128);
    dt_set(flash, "dbg-chipids", ids);
    dt_set(flash, "device-readid", id);
    const properties = { "#ce": 2, "#databus": 2, "ce-bitmap": 0x101, "#ce-blocks": PPN_CAUS * PPN_BLOCKS_PER_CAU,
        "#block-pages": PPN_MLC_PAGES, "#page-bytes": PPN_DATA, "#spare-bytes": PPN_META, "#die-ce": 1,
        "logical-page-size": 4096, "meta-per-logical-page": 16, "valid-meta-per-logical-page": 16,
        "ecc-correctable": 8, "ecc-threshold": 8, "block-bits": 11, "page-bits": 8, "bbt-format": 8,
        "vendor-type": 0x10001, "max-transaction-size": 65536, "ppn-device": 1, "ppn-spec-version": 0x10003,
        "power-delay": 0, "mlc-pages": PPN_MLC_PAGES, "slc-pages": PPN_SLC_PAGES, "caus-ce": PPN_CAUS,
        "blocks-cau": PPN_BLOCKS_PER_CAU, "cau-bits": 4 };
    for(const [name, value] of Object.entries(properties)) dt_set(flash, name, cells(value));
}

export function load_n94_kernel(ram, kernelcache, devicetree, ramdisk, cmdline, has_nand = false, has_display = false, has_gles = false,
    no_effaceable = false, has_cellular = false, install = null)
{
    const kernel = macho_parse(kernelcache);
    if(kernel.is64 || kernel.cputype !== CPU_TYPE_ARM || kernel.filetype !== 2 ||
        !kernel.segments.some(segment => segment.initprot & 4 && kernel.entry >= segment.vmaddr && kernel.entry < segment.vmaddr + segment.filesize))
        throw new Error("N94 boot needs an executable ARM kernelcache with a mapped entry");
    const tree = dt_parse(devicetree);
    const compatible = dt_strings(dt_property(tree, "compatible")?.value || new Uint8Array(0));
    if(!compatible.includes("N94AP") || !compatible.includes("iPhone4,1")) throw new Error("Expected the N94AP device tree");
    const product = dt_find(tree, "/product");
    const product_id = product && dt_property(product, "product-id");
    // 10B329's restore tree reserves this product hash for iBoot to fill.
    // Its N94 iBoot copies these 20 bytes from 0x9FF4154C (getter at
    // 0x9FF27750). FairPlay reads the product identity when signing.
    // Later trees already supply their own representation; retain it.
    if(product && product_id?.value.length === 20 && !product_id.value.some(byte => byte !== 0))
        dt_set(product, "product-id", cells(0x0FCF79C0, 0x1FE53F89, 0x9CE1E75F, 0x814FA2E5, 0xEB4A85CD));
    const required = path => {
        const node = dt_find(tree, path);
        if(!node) throw new Error("Missing N94 device-tree node " + path);
        return node;
    };
    // CommCenter needs the native baseband controls on system boots. The
    // recovery ramdisk has no radio service to coordinate modem shutdown.
    if(ramdisk) tree.children = tree.children.filter(child => dt_name(child) !== "baseband");
    const io = required("/arm-io");
    if(has_nand) configure_ppn_tree(tree);
    if(no_effaceable) dt_set(required("/defaults"), "no-effaceable-storage", new Uint8Array(0));
    const absent = new Set(["isp", "vxe", "vxd", "jpeg", "scaler", "scaler0", "scaler1", "rgbout", "tv-out", "displayport", "usb-complex", "otgphyctrl",
        "ae2", "highland-park", "i2s-switch", "i2s0", "i2s1", "i2s2", "i2s3", "sgx"]);
    if(!ramdisk)
    {
        for(const name of ["ae2", "i2s-switch", "i2s0", "i2s1", "i2s2", "i2s3"]) absent.delete(name);
        // UART5 exists, but no HDQ gauge is attached to the virtual board.
        // Publishing that child makes the original HID provider wait for
        // serial replies indefinitely. D1881 still supplies battery state.
        const uart5 = dt_find(io, "/uart5");
        if(uart5) uart5.children = uart5.children.filter(child => dt_name(child) !== "gas-gauge");
        // As on N90, UART3 is implemented but no Bluetooth controller is
        // attached. Publishing it starts an unanswered HCI DMA ring and
        // leaves channel 15 active when the original system goes to sleep.
        const uart3 = dt_find(io, "/uart3");
        if(uart3) uart3.children = uart3.children.filter(child => dt_name(child) !== "bluetooth");
        const usb = required("/arm-io/usb-complex");
        const ehci = required("/arm-io/usb-complex/usb-ehci");
        usb.children = [ehci];
        ehci.children = ehci.children.filter(child => dt_name(child) === "wlan" || has_cellular && dt_name(child) === "hsic-baseband");
        const wlan = dt_find(ehci, "/wlan");
        if(wlan && !dt_property(wlan, "local-mac-address")?.value.some(byte => byte !== 0))
            dt_set(wlan, "local-mac-address", N94_WLAN_MAC);
        absent.delete("usb-complex");
        absent.delete("otgphyctrl");
    }
    const sgx = has_gles && dt_find(tree, "/arm-io/sgx");
    if(sgx)
    {
        // MobileGestalt reads the supported GL version from this DT path.
        // The paravirtual GL provider owns rendering and has no SGX MMIO ABI.
        absent.delete("sgx");
        dt_set(sgx, "compatible", encode("v86,gles-proxy\0"));
    }
    if(has_display)
    {
        const lcd = required("/arm-io/mipi-dsim/lcd");
        // Use the Pinot panel identified by N94 iBoot, as recorded in the
        // hardware serial log linked from the iPhone 4s plan.
        if(!dt_property(lcd, "lcd-panel-id")?.value.some(byte => byte !== 0)) dt_set(lcd, "lcd-panel-id", cells(0xA6C20DC8));
    }
    else
    {
        absent.add("clcd");
        absent.add("mipi-dsim");
    }
    io.children = io.children.filter(child => !absent.has(dt_name(child)));
    fill_sensor_calibration(dt_find(tree, "/arm-io/i2c2/accelerometer"), "accel-sensitivity-calibration");
    const gyro = dt_find(tree, "/arm-io/i2c2/gyro");
    if(fill_sensor_calibration(gyro, "gyro-sensitivity-calibration"))
        fill_sensor_calibration(gyro, "gyro-sens-matrix-inverse");
    const clock = 24000000;
    // AppleS5L8940XIO publishes the named usbphyclk from this property.
    if(!ramdisk && !dt_property(io, "usbphy-frequency")?.value.some(byte => byte !== 0))
        dt_set(io, "usbphy-frequency", cells(clock));
    const io_clocks = dt_property(io, "clock-frequencies");
    if(io_clocks?.value.length >= 0x30 * 4)
    {
        const clocks = new DataView(io_clocks.value.buffer, io_clocks.value.byteOffset, io_clocks.value.byteLength);
        for(const id of [0x21, 0x2B, 0x2F]) if(!clocks.getUint32(id * 4, true)) clocks.setUint32(id * 4, 100000000, true);
        // The PMU reference clock is needed even without a connected panel.
        if(!clocks.getUint32(0x1E * 4, true)) clocks.setUint32(0x1E * 4, clock, true);
    }
    // The restore tree leaves both SPI1 clocks empty. The native touch
    // driver needs them for firmware upload and event acquisition.
    if(has_display && io_clocks?.value.length >= 0x34 * 4)
    {
        const clocks = new DataView(io_clocks.value.buffer, io_clocks.value.byteOffset, io_clocks.value.byteLength);
        for(const id of [0x30, 0x33]) if(!clocks.getUint32(id * 4, true)) clocks.setUint32(id * 4, clock, true);
    }
    dt_set(tree, "clock-frequency", cells(clock));
    for(const path of ["/cpus/cpu0", "/cpus/cpu1"])
    {
        const cpu = required(path);
        for(const [name, hz] of Object.entries({ "timebase-frequency": clock, "fixed-frequency": clock,
            "clock-frequency": 800000000, "bus-frequency": 200000000, "memory-frequency": 200000000, "peripheral-frequency": 100000000 }))
            dt_set(cpu, name, cells(hz));
    }
    const pmgr = dt_find(tree, "/arm-io/pmgr");
    const voltage_states = pmgr && dt_property(pmgr, "voltage-states1");
    // Give the iOS 9 memory performance domain a voltage table. The
    // restore template leaves all three (voltage, latency) entries empty.
    if(pmgr && voltage_states?.value.length === 24 && voltage_states.value.every(byte => byte === 0))
        dt_set(pmgr, "voltage-states1", cells(3, 0, 2, 0, 1, 0));

    const chosen = required("/chosen");
    dt_set(chosen, "chip-id", cells(0x8940));
    dt_set(chosen, "firmware-version", encode("v86 direct boot\0"));
    dt_set(chosen, "display-scale", cells(2));
    if(has_gles) dt_set(chosen, "v86,gles-backdoor", cells(1));
    if(install) dt_set(chosen, "v86,install-service", cells(1));
    // iBoot fills the 64-byte seed in the iOS 9 restore tree on each boot.
    if(dt_property(chosen, "random-seed")?.value.length === 64)
    {
        const random_seed = new Uint8Array(64);
        globalThis.crypto.getRandomValues(random_seed);
        dt_set(chosen, "random-seed", random_seed);
    }
    // IODTNVRAM needs a bounded proxy partition even when it is empty.
    const nvram = new Uint8Array(8192);
    nvram[0] = 0x70;
    new DataView(nvram.buffer).setUint16(2, nvram.length / 16, true);
    nvram.set(encode("common"), 4);
    let checksum = nvram.subarray(0, 16).reduce((sum, byte) => sum + byte, 0);
    while(checksum > 255) checksum = (checksum & 255) + (checksum >>> 8);
    nvram[1] = checksum;
    dt_set(chosen, "nvram-proxy-data", nvram);

    let end = 0;
    for(const segment of kernel.segments)
    {
        const offset = segment.vmaddr - KERNEL_VIRT_BASE;
        if(offset < 0 || offset + segment.vmsize > ram.length || segment.filesize > segment.vmsize ||
            segment.fileoff + segment.filesize > kernelcache.length) throw new Error("Invalid N94 kernel segment " + segment.name);
        end = Math.max(end, offset + segment.vmsize);
    }
    const frame_size = DISPLAY.height * DISPLAY.stride;
    const usable = ram.length - frame_size;
    const ramdisk_offset = align(end, 4096);
    const pram = align(ramdisk_offset + (ramdisk?.length || 0), 4096);
    const tree_offset = pram + 0x4000;
    dt_set(required("/pram"), "reg", cells(N94_RAM_BASE + pram, 0x4000));
    dt_set(required("/memory"), "reg", cells(N94_RAM_BASE, usable));
    dt_set(required("/vram"), "reg", cells(N94_RAM_BASE + usable, frame_size));
    if(ramdisk) dt_set(required("/chosen/memory-map"), "RAMDisk", cells(N94_RAM_BASE + ramdisk_offset, ramdisk.length));
    // Restore trees carry the iBoot placeholder bit in property lengths.
    // 13G37 walks those lengths as-is in its early device-tree lookup.
    dt_walk(tree, (_path, node) => {
        for(const property of node.properties) property.placeholder = false;
    });
    const dt = dt_serialize(tree);
    const args = align(tree_offset + dt.length, 4096);
    const target = install && install_target(install);
    if(target && target.model !== "iPhone4,1") throw new Error("N94 boot installation target does not match the board");
    const arena = target ? { physical: N94_RAM_BASE + args + 4096, virtual: KERNEL_VIRT_BASE + args + 4096,
        size: IOS_TRUST_ARENA_BYTES, used: 0, head: target.static_head } : null;
    const tables = align(args + 4096 + (arena?.size || 0), 16384);
    const root = ramdisk ? " rd=md0" : has_nand ? " rd=disk0s1s1" : "";
    const command = encode(cmdline || "-v serial=3" + root);
    if(tables + 0xA000 > usable || command.includes(0) || command.length >= 256) throw new Error("Invalid N94 boot arguments or RAM layout");

    for(const segment of kernel.segments)
    {
        const offset = segment.vmaddr - KERNEL_VIRT_BASE;
        ram.set(kernelcache.subarray(segment.fileoff, segment.fileoff + segment.filesize), offset);
        ram.fill(0, offset + segment.filesize, offset + segment.vmsize);
    }
    if(has_nand) configure_n94_diagnostics(ram, kernelcache, kernel);
    if(ramdisk) ram.set(ramdisk, ramdisk_offset);
    ram.set(dt, tree_offset);
    ram.fill(0, args, args + 4096);
    if(arena) ram.fill(0, arena.physical - N94_RAM_BASE, arena.physical - N94_RAM_BASE + arena.size);
    // The N94 10B329 platform initialization checks epoch 0x12.
    ram.set(cells(0x12 << 16 | 1, KERNEL_VIRT_BASE, N94_RAM_BASE, usable, N94_RAM_BASE + tables), args);
    ram.set(cells(N94_RAM_BASE + usable, 0, DISPLAY.stride, DISPLAY.width, DISPLAY.height, 32), args + 0x14);
    ram.set(cells(KERNEL_VIRT_BASE + tree_offset, dt.length), args + 0x30);
    ram.set(command, args + 0x38);
    const flash = dt_find(tree, "/arm-io/flash-controller0/disk");
    const chip_ids = flash && dt_property(flash, "dbg-chipids")?.value;
    return { entry: N94_RAM_BASE + kernel.entry - KERNEL_VIRT_BASE, r0: N94_RAM_BASE + args, length: tables, chip_ids, install_arena: arena };
}
