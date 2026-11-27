// Cold-start a prepared N94 kernel and check the original firmware serial output.
import fs from "node:fs";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { deflateSync } from "node:zlib";
import { crc32 } from "../../src/android/bytes.js";
import { V86 } from "../../src/main.js";
import { BackdoorA32 } from "../../src/arm/backdoor_a32.js";
import { n94_restore_source } from "./n94-restore.mjs";
import { trust_n94_diagnostic } from "./n94-diagnostic-trust.mjs";
import { process_list } from "./process-list.mjs";
import { STATE_OFFSETS } from "../../src/arm/state_layout.js";
import { ios_restore } from "../../src/ios/catalog.js";
import { read_ios_media } from "../../src/ios/boot_media.js";
import { macho_parse, macho_symbols } from "../../src/apple/macho.js";
import { dt_find, dt_parse, dt_serialize, dt_set } from "../../src/apple/devicetree.js";
import { configure_ppn_tree, N94_RAM_BASE } from "../../src/apple/n94_boot.js";
import { ppn_partition_table } from "../../src/ios/ppn_layout.js";
import { N94_PPN, ppn_offset, PPN_SLOT } from "../../src/apple/ppn_geometry.js";
import { N90_VIDEO } from "../../src/apple/clcd.js";

const [media, ramdisk] = process.argv.slice(2);
const profile = ios_restore("iPhone4,1", process.env.N94_BUILD || "10B329");
if(!profile) throw new Error("N94_BUILD must select 10B329 or 13G37");
const ppn_probe = process.env.N94_PPN_PROBE;
const raw_nand = process.env.N94_RAW_NAND;
const prepared_media = Boolean(process.env.N94_PREPARED_MEDIA);
const restore = process.env.N94_RESTORE;
const restore_media = process.env.N94_RESTORE_MEDIA || media;
const restore_profile = ios_restore(profile.model, process.env.N94_RESTORE_BUILD || profile.build);
const expect_shutdown = Boolean(restore || process.env.N94_EXPECT_SHUTDOWN);
const expected_processes = (process.env.N94_EXPECT_PROCESSES || "").split(",").filter(Boolean);
const graphics_probe = Boolean(process.env.N94_GLES_PROBE);
const panel_probe = Boolean(process.env.N94_PANEL_PROBE);
const panel_output = panel_probe ? process.env.N94_PANEL_OUTPUT : undefined;
const panel_commands = panel_output && process.env.N94_PANEL_COMMANDS ? join(panel_output, "command.json") : null;
const touch_probe = Boolean(process.env.N94_TOUCH_PROBE);
const transport_only = process.env.N94_GLES_PROBE === "transport";
const contexts_only = process.env.N94_GLES_PROBE === "contexts";
const graphics_directory = process.env.N94_SYSTEM_GLES_DIR;
const pixel_probe = process.env.N94_GLES_PROBE === "system";
const desktop_probe = process.env.N94_GLES_PROBE === "desktop";
const system_graphics = pixel_probe || desktop_probe;
const release_desktop = desktop_probe && prepared_media && profile.build === "13G37";
const boot_args = process.env.N94_BOOT_ARGS || "";
const root = /(?:^|\s)rd=/.test(boot_args) ? "" : ramdisk ? "rd=md0" : raw_nand ? "rd=disk0s1s1" : "";
if(restore && (!ramdisk || !raw_nand || !restore_profile || !["probe", "volumes", "data", "system"].includes(restore)))
    throw new Error("N94_RESTORE=probe, volumes, data or system requires a formatted N94_RAW_NAND and a diagnostic ramdisk");
if(restore === "system" && restore_profile.build !== "13G37")
    throw new Error("N94_RESTORE=system requires an existing 13G37 system volume");
if(!media) throw new Error("usage: node tests/ios/n94-boot.mjs <boot-media.img> [restore.dmg]");
if(prepared_media && (!raw_nand || ramdisk || restore || process.env.N94_DIAGNOSTIC || ppn_probe))
    throw new Error("N94_PREPARED_MEDIA requires a restored NAND and a stock system boot");
if(graphics_directory && (!raw_nand || (restore ? restore_profile.build !== "13G37" || restore === "probe" :
    profile.build !== "13G37" || ramdisk || prepared_media || !system_graphics)))
    throw new Error("N94_SYSTEM_GLES_DIR requires a 13G37 system-volume restore or a system graphics run with its restored NAND");
if(system_graphics && (restore || !graphics_directory && !release_desktop))
    throw new Error("N94_GLES_PROBE=system requires N94_SYSTEM_GLES_DIR. The desktop probe also accepts 13G37 prepared media");
if(desktop_probe && !panel_output)
    throw new Error("N94_GLES_PROBE=desktop requires N94_PANEL_PROBE and N94_PANEL_OUTPUT");

function save_panel(path, rgba)
{
    const { width, height, stride } = N90_VIDEO;
    const data = Buffer.alloc((stride + 1) * height);
    for(let y = 0; y < height; y++) data.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(height, 4);
    header[8] = 8;
    header[9] = 6;
    const chunk = (type, bytes) => {
        const block = Buffer.alloc(12 + bytes.length);
        block.writeUInt32BE(bytes.length, 0);
        block.write(type, 4);
        block.set(bytes, 8);
        block.writeUInt32BE(crc32(block.subarray(4, 8 + bytes.length)), 8 + bytes.length);
        return block;
    };
    const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
        chunk("IHDR", header), chunk("IDAT", deflateSync(data)), chunk("IEND", Buffer.alloc(0))]);
    fs.writeFileSync(path, png);
    return png;
}
async function open_media(path, selected)
{
    const fd = fs.openSync(path, "r");
    try {
        return await read_ios_media((offset, length) => {
            const bytes = Buffer.allocUnsafe(length);
            return bytes.subarray(0, fs.readSync(fd, bytes, 0, length, offset));
        }, selected);
    }
    finally { fs.closeSync(fd); }
}
const boot = await open_media(media, profile);
if(restore && (restore_media !== media || restore_profile !== profile)) await open_media(restore_media, restore_profile);
const diagnostics = (process.env.N94_DIAGNOSTIC_FILES || "").split(":").filter(Boolean).map(file => {
    const name = file.split("/").pop();
    if(!/^[a-zA-Z0-9_.-]+$/.test(name) || name === "." || name === "..") throw new Error("Invalid N94 diagnostic filename");
    return { path: "/v86/" + name, bytes: fs.readFileSync(file), mode: 0o755 };
});
if(process.env.N94_DIAGNOSTIC)
{
    if(!ramdisk || profile.build !== "13G37") throw new Error("N94_DIAGNOSTIC requires the 13G37 recovery ramdisk");
    boot.kernel = trust_n94_diagnostic(boot.kernel, fs.readFileSync(process.env.N94_DIAGNOSTIC), ...diagnostics.map(file => file.bytes));
}
if(system_graphics && graphics_directory)
    boot.kernel = trust_n94_diagnostic(boot.kernel, ...["backboardd", "SpringBoard", "libv86gles.dylib"]
        .map(name => fs.readFileSync(join(graphics_directory, name))));
if(ppn_probe && !raw_nand)
{
    // The restore tree has empty NAND IDs and geometry. A synthetic chip
    // profile exercises the firmware's controller probe on both buses.
    const tree = dt_parse(boot.tree);
    configure_ppn_tree(tree);
    boot.tree = dt_serialize(tree);
}
if(process.env.N94_NO_EFFACEABLE)
{
    const tree = dt_parse(boot.tree), defaults = dt_find(tree, "/defaults");
    if(!defaults) throw new Error("Missing N94 defaults node");
    dt_set(defaults, "no-effaceable-storage", new Uint8Array(0));
    boot.tree = dt_serialize(tree);
}

function ppn_partition_fixture()
{
    const page = ppn_partition_table();
    const programmed = new Map();
    const key = (bus, ce, row) => bus * 0x10000000 + ce * 0x1000000 + (row & ~0x800000);
    return {
        read(bus, ce, row, done) {
            // Read both Grdn copies with either SLC address encoding.
            done((row & ~0x800000) < 2 ? page : programmed.get(key(bus, ce, row)) || null);
        },
        program(bus, ce, row, data, done) {
            const at = key(bus, ce, row), old = programmed.get(at);
            programmed.set(at, old ? data.map((byte, i) => byte & old[i]) : data.slice());
            done();
        },
        erase(bus, ce, row, done) {
            const first = key(bus, ce, row & ~255);
            for(const at of programmed.keys()) if(at >= first && at < first + 256) programmed.delete(at);
            done();
        },
    };
}

if(raw_nand && process.env.N94_CREATE_NAND)
{
    const fd = fs.openSync(raw_nand, "wx");
    try {
        fs.ftruncateSync(fd, N94_PPN.bytes);
        const slot = new Uint8Array(PPN_SLOT);
        slot.set(ppn_partition_table().map(byte => ~byte));
        for(const bus of [0, 1])
            for(const row of [0, 1]) fs.writeSync(fd, slot, 0, slot.length, ppn_offset(bus, 0, row));
    }
    finally { fs.closeSync(fd); }
}

const renderer = transport_only || contexts_only ? (await import("../gles/lib.mjs")).fake_renderer() :
    graphics_probe ? await (await import("../gles/chrome_renderer.mjs")).chrome_renderer({ record: process.env.N94_GPU_RECORD }) : null;
const vm = new V86({ machine_type: "s5l8940", apple_model: profile.model, apple_build: profile.build, graphics_adapter: "none",
    gles_backdoor: graphics_probe, graphics_adapter_renderer_channel: renderer,
    jit_switches: process.env.N94_JIT === "1" ? { a64_page: 1, a64_page_hot: 32768 } : undefined,
    autostart: false, log_level: 0, wasm_path: resolve(process.env.A64_WASM || "build/v86-arm64.wasm"),
    ios: { ...(prepared_media ? { boot_media: { url: resolve(media) } } :
        { kernelcache: { buffer: Uint8Array.from(boot.kernel).buffer }, devicetree: { buffer: Uint8Array.from(boot.tree).buffer } }),
        display: system_graphics || panel_probe || touch_probe || Boolean(process.env.N94_PANEL),
        cellular: process.env.N94_CELLULAR_PROBE === "1",
        ramdisk: ramdisk ? { buffer: Uint8Array.from(fs.readFileSync(ramdisk)).buffer } : undefined,
        nand: raw_nand ? { url: resolve(raw_nand), size: fs.statSync(raw_nand).size, disk_option: "read_write" } : undefined,
        boot_args: ["-v serial=3", root, ppn_probe === "format" && "nand-enable-reformat=1", boot_args].filter(Boolean).join(" ") } });
let serial = "", restore_source;
vm.add_listener("serial0-output-byte", byte => { serial += String.fromCharCode(byte); });
try {
    await new Promise((resolve, reject) => { vm.add_listener("emulator-loaded", resolve); vm.add_listener("emulator-error", reject); });
    const cpu = vm.v86.cpu, core = cpu.wm.exports;
    const panel = cpu.devices.apple_clcd, touch = cpu.devices.apple_multitouch;
    if(process.env.N94_TRACE_CELLULAR && cpu.devices.apple_n94_usb_host?.baseband)
    {
        const { baseband, controller } = cpu.devices.apple_n94_usb_host;
        const request = baseband.request.bind(baseband);
        const data_in = baseband.data_in.bind(baseband);
        const data_out = baseband.data_out.bind(baseband);
        const transaction = baseband.transaction.bind(baseband);
        const device_at = controller.device_at.bind(controller);
        const gpio = cpu.devices.apple_gpio;
        const write_gpio = gpio.write.bind(gpio);
        const gpio_pins = new Set([10, 11, 14, 15, 17, 20, 48, 56, 169]);
        const polled = new Set();
        const transfers = new Set(), unavailable = new Set();
        baseband.transaction = (pid, endpoint, data, length) => {
            const key = pid + ":" + endpoint;
            if(endpoint && !transfers.has(key)) console.error("N94 baseband endpoint transaction", pid, endpoint, length);
            transfers.add(key);
            return transaction(pid, endpoint, data, length);
        };
        controller.device_at = address => {
            const device = device_at(address), status = controller.portsc[1];
            const key = address + ":" + status;
            if(!device && address === baseband.address && !unavailable.has(key))
            {
                unavailable.add(key);
                console.error("N94 baseband USB address unavailable", address, status.toString(16));
            }
            return device;
        };
        baseband.request = (setup, data) => {
            const response = request(setup, data);
            console.error("N94 baseband control", setup, Buffer.from(data || []).subarray(0, 24).toString("hex"),
                response?.length ?? response);
            return response;
        };
        baseband.data_out = (endpoint, data) => {
            console.error("N94 baseband OUT", endpoint, data.length, Buffer.from(data).subarray(0, 24).toString("hex"));
            return data_out(endpoint, data);
        };
        baseband.data_in = (endpoint, length) => {
            if(!polled.has(endpoint)) console.error("N94 baseband IN", endpoint, length);
            polled.add(endpoint);
            return data_in(endpoint, length);
        };
        gpio.write = (offset, value) => {
            const pin = offset >>> 2;
            if(gpio_pins.has(pin) && gpio.pins[pin] !== value) console.error("N94 baseband GPIO", pin, value.toString(16));
            return write_gpio(offset, value);
        };
    }
    const queued_panel_touches = panel_commands ? new WeakMap() : null;
    let swaps = 0, spi_bytes = 0, retrace_acks = 0;
    const panel_irqs = { 42: 0, 43: 0 };
    if(panel_probe)
    {
        const trace_panel = Boolean(process.env.N94_TRACE_PANEL);
        if(trace_panel)
        {
            const dart = cpu.devices.apple_dart2, observed = new Set();
            const write_dart = dart.write.bind(dart);
            dart.write = (offset, value) => {
                if(observed.size < 24)
                {
                    const write = `0x${offset.toString(16)} = 0x${value.toString(16)}`;
                    if(!observed.has(write)) console.log("N94 display DART write", write);
                    observed.add(write);
                }
                write_dart(offset, value);
            };
        }
        const exchange = touch.exchange.bind(touch);
        touch.exchange = (...args) => {
            spi_bytes++;
            const last_frame = touch.last_frame;
            const value = exchange(...args);
            if(queued_panel_touches && touch.last_frame && touch.last_frame !== last_frame)
            {
                const receipt = queued_panel_touches.get(touch.last_frame);
                if(receipt)
                {
                    queued_panel_touches.delete(touch.last_frame);
                    record_input(cpu.clock.now(), { op: "touch-read", ...receipt, sequence: touch.last_sequence });
                }
            }
            return value;
        };
        const write = panel.write.bind(panel);
        panel.write = (offset, value) => {
            if(offset === 0x102C && (panel.regs[offset >>> 2] & value & 1)) retrace_acks++;
            write(offset, value);
        };
        const aic = cpu.devices.apple_a5_smp;
        const event = aic.event.bind(aic);
        aic.event = (core, take) => {
            const id = event(core, take);
            if(take && (id === 0x1002A || id === 0x1002B)) panel_irqs[id & 255]++;
            return id;
        };
        const vblank = panel.on_vblank.bind(panel);
        panel.on_vblank = () => {
            const batch = trace_panel && swaps < 6 ? panel.commands[0] : null;
            vblank();
            if(!swaps && panel.performance.swaps) console.log("N94 panel completed its first command batch");
            if(trace_panel && swaps < 6 && swaps !== panel.performance.swaps)
            {
                const window = offset => Array.from(panel.regs.subarray(offset >>> 2, (offset + 0x38) >>> 2), hex);
                const base = panel.regs[0x4044 >>> 2], dart = cpu.devices.apple_dart2;
                const translated = Array.from({ length: 4 }, (_, stream) => {
                    const address = dart.translate(base, stream);
                    return address < 0 ? null : hex(address);
                });
                const window_physical = panel.translate_window(base, 0);
                console.log("N94 panel windows", {
                    swap: panel.performance.swaps, layers: hex(panel.regs[0x1038 >>> 2]),
                    address: hex(base), translated,
                    window_table: hex(panel.regs[0x4098 >>> 2]),
                    window_physical: window_physical < 0 ? null : hex(window_physical),
                    dma_control: hex(panel.regs[0x104C >>> 2]),
                    awake: panel.panel_on, backlight: panel.backlight,
                    writes: batch?.[4].map(pair => pair.map(hex)),
                    first: window(0x4040), second: window(0x5040),
                });
            }
            swaps = panel.performance.swaps;
        };
    }
    const inspect_processes = Boolean(process.env.N94_PROCESSES || expected_processes.length);
    const kernproc = inspect_processes ? macho_symbols(boot.kernel, macho_parse(boot.kernel)).find(symbol => symbol.name === "_kernproc")?.value : 0;
    if(inspect_processes && !kernproc) throw new Error("The N94 kernel has no _kernproc symbol");
    const processes = () => process_list(cpu, { ram: N94_RAM_BASE, kernproc, name_offset: profile.build === "13G37" ? 0x190 : 0x170 });
    if(!raw_nand && (ppn_probe === "partition" || ppn_probe === "format"))
        cpu.devices.apple_fmi0.nand = cpu.devices.apple_fmi1.nand = ppn_partition_fixture();
    if(restore)
        cpu.devices.backdoor = new BackdoorA32(cpu, name =>
            name === "v86.test.n94.restore" ? restore_source = n94_restore_source(restore_media, restore_profile, restore, diagnostics, graphics_directory) : null);
    // This test drives the slices directly instead of starting the main loop.
    cpu.clock.resume();
    let register_view;
    const registers = () => {
        const buffer = cpu.wasm_memory.buffer;
        if(register_view?.buffer !== buffer) register_view = new DataView(buffer, cpu.state_base);
        return register_view;
    };
    const pcs = () => cpu.each_core(() => new DataView(cpu.wasm_memory.buffer, cpu.state_base).getBigUint64(STATE_OFFSETS.pc, true))
        .map((pc, core) => `AP${core}=0x${pc.toString(16)}`).join(", ");
    const hex = n => `0x${n.toString(16)}`;
    const pc = () => registers().getUint32(STATE_OFFSETS.pc, true);
    const reg = n => registers().getUint32(STATE_OFFSETS.x + n * 8, true);
    const iop_pc = () => {
        if(!cpu.devices.apple_iop.running) return "IOP held in reset";
        core.a32_iop_select(true);
        try { return `IOP=${hex(pc())}`; }
        finally { core.a32_iop_select(false); }
    };
    if(process.env.N94_TRACE_CDMA)
    {
        const dma = cpu.devices.apple_cdma;
        const transfer = dma.run_aes_pair.bind(dma);
        const reported_ecb = new Set();
        dma.run_aes_pair = () => {
            const active = dma.channel[8] & dma.channel[16] & 1;
            const bytes = dma.channel[11];
            transfer();
            if(!active) return;
            const config = dma.aes[(dma.channel[8] >>> 8 & 15) * 1024];
            if(!(dma.channel[8] & 0x40000))
            {
                const key = `${hex(config)} ${bytes}`;
                if(!(config & 0x20000) && !reported_ecb.has(key))
                {
                    reported_ecb.add(key);
                    console.log("N94 CDMA AES-ECB completed", { config: hex(config), bytes });
                }
                return;
            }
            console.error("N94 CDMA memory transfer error", {
                config: hex(config), pc: hex(pc()),
                channels: [8, 16].map(index => ({
                    control: hex(dma.channel[index]), bytes: dma.channel[index + 3],
                    descriptor: hex(dma.channel[index + 5]),
                    valid_chain: !!dma.descriptors(index),
                })),
            });
        };
    }
    if(process.env.N94_TRACE_PMU && cpu.devices.apple_d1881)
    {
        const pmu = cpu.devices.apple_d1881, seen = new Set();
        for(const operation of ["read", "write"])
        {
            const access = pmu[operation].bind(pmu);
            pmu[operation] = (register, value) => {
                const result = access(register, value);
                const entry = `N94 D1881 ${operation} ${hex(register)} = ${hex(value ?? result)}`;
                if(!seen.has(entry)) console.error(entry, `at ${hex(pc())}`);
                seen.add(entry);
                return result;
            };
        }
    }
    if(process.env.N94_TRACE_MMIO)
    {
        const selected = process.env.N94_TRACE_MMIO;
        const seen = new Set();
        for(const method of ["mmio_read", "mmio_write"])
        {
            const forward = cpu.io[method].bind(cpu.io);
            cpu.io[method] = (owner, offset, width, value) => {
                const result = forward(owner, offset, width, value);
                const range = cpu.io.ranges[owner];
                if(selected !== "1" && !range?.handler.name?.startsWith(selected)) return result;
                const address = (range?.base || 0) + Number(offset);
                const variable_write = method === "mmio_write" && range?.handler.name !== "uart0";
                const key = `${method} ${range?.handler.name} ${hex(address)} / ${width} at ${hex(pc())}`;
                const event = variable_write && (seen.size < 500 || range?.handler.name === "h2fmi") ? key + ` = ${hex(value)}` : key;
                if(!seen.has(event))
                {
                    seen.add(event);
                    console.error(`${key} = 0x${(value ?? result).toString(16)}`);
                }
                return result;
            };
        }
        const aic = cpu.devices.apple_a5_smp;
        const update = aic.update.bind(aic);
        aic.update = () => {
            for(let core = 0; core < 2; core++)
            {
                const signal = aic.event(core), fiq = aic.timer_pending[core];
                const key = `AP${core} IRQ ${hex(signal)}, FIQ ${Number(fiq)} at ${hex(pc())}`;
                if(selected === "1" && (signal || fiq) && !seen.has(key) && seen.size < 500)
                {
                    seen.add(key);
                    console.error(key);
                }
            }
            update();
        };
    }
    if(process.env.N94_TRACE_STEPS)
    {
        const state = () => registers().getUint32(STATE_OFFSETS.pstate, true);
        const panic = macho_symbols(boot.kernel, macho_parse(boot.kernel)).find(symbol => symbol.name === "_panic")?.value;
        for(let i = 0; i < Number(process.env.N94_TRACE_STEPS); i++)
        {
            const at = pc(), before = state();
            if(at === panic)
            {
                const message = Buffer.from(cpu.read_blob_physical(reg(0), 256)).toString("utf8").split("\0", 1)[0];
                console.error(`XNU panic at ${hex(reg(14))}: ${message}`);
                console.error(`panic arguments: ${[1, 2, 3].map(n => hex(reg(n))).join(" ")}`);
                break;
            }
            core.a64_step();
            const mode = state() & 31;
            if(i < 12 || mode !== (before & 31))
            {
                let instruction = "unmapped";
                try { instruction = Buffer.from(cpu.read_blob_physical(at, 4)).toString("hex"); }
                catch {}
                console.error(`${i} ${hex(at)} [${instruction}] CPSR=${hex(before)} → PC=${hex(pc())} CPSR=${hex(state())}`);
            }
            if([23, 27].includes(mode))
            {
                console.error(`fault address=${hex(registers().getUint32(STATE_OFFSETS.far_el1, true))} ` +
                    `status=${hex(registers().getUint32(STATE_OFFSETS.esr_el1, true))}`);
                console.error(Array.from({ length: 15 }, (_, n) => `r${n}=${hex(reg(n))}`).join(" "));
                break;
            }
        }
    }
    let slices = Number(process.env.N94_SLICES || 10000);
    const idle_wait = Number(process.env.N94_IDLE_WAIT_MS || 0);
    const deadline = performance.now() + idle_wait;
    const graphics_marker = transport_only ? "stock TLS wrappers returned unexpected pixel colors" : "stock TLS wrappers matched 64 pixels";
    const checkpoint = process.env.N94_EXPECT_SERIAL || (contexts_only ? "N94 native ES 2.0 EAGL lifecycle passed" :
        graphics_probe && !system_graphics ? "N94 ES 2.0 " + graphics_marker : restore ? "N94 native restore complete" :
        profile.build === "13G37" ? "AppleKeyStore starting" : "corecrypto.kext FIPS POST passed!");
    const pixel_labels = ["V86 ES 1.1 framebuffer", "V86 IOSurface pixels", "V86 shader triangle", "V86 framebuffer publish"];
    const pixel_steps = new Map([...pixel_labels, "V86 native display"].map(label => [label, new Set()]));
    let scan_position = 0;
    const scan_pixel_steps = (start, end) => {
        const { buffer, byteOffset, length } = cpu.mem8;
        const image = Buffer.from(buffer, byteOffset, length);
        const window = image.subarray(start, Math.min(end + 96, image.length));
        let position = -1;
        while((position = window.indexOf("V86 ", position + 1)) !== -1 && start + position < end)
        {
            const result = /^(V86 [a-zA-Z0-9. ]+) pid (\d+) step (\d+)(?: open ([0-9a-f]+) size ([0-9a-f]+)(?: (-?\d+x-?\d+))?)?/.exec(
                window.toString("ascii", position, position + 96));
            if(!result) continue;
            const [, label, pid, step, opened, sized, geometry] = result;
            const steps = pixel_steps.get(label);
            if(!steps) continue;
            const key = pid + ":" + step;
            if(!steps.has(key))
            {
                const status = opened ? ` (open 0x${opened}, size 0x${sized}${geometry ? " " + geometry : ""})` : "";
                console.log(`N94 guest: ${label} pid ${pid} step ${step}${status}`);
            }
            steps.add(key);
        }
        return pixel_labels.every(label => [...pixel_steps.get(label)].some(value => value.endsWith(":0")));
    };
    let printed = 0, halted = false;
    let services_ready = !expected_processes.length, previous_pids = "", first_seen = 0;
    let printed_processes = "", pixels_ready = !pixel_probe;
    let sent_touch = null, received_touches = 0;
    let last_captured_swap = 0, captured_visible = false, captured_color = false;
    let completed_commands = !panel_commands, previous_command, panel_action;
    if(panel_output) fs.mkdirSync(panel_output, { recursive: true });
    const panel_events = panel_commands && join(panel_output, `panel-events-${process.pid}-${Date.now()}.jsonl`);
    function record_input(now, event)
    {
        fs.appendFileSync(panel_events, JSON.stringify({ guest_ms: Math.round(now), id: previous_command, ...event }) + "\n");
    }
    function send_panel_touches(now, touches)
    {
        const { width, height } = N90_VIDEO;
        const frame_count = touch.frame_number;
        vm.bus.send("touch", { width, height, touches });
        const frame = touch.frame_number === frame_count ? null : touch.frames.at(-1);
        const receipt = { id: previous_command, frame: frame ? frame_count : null };
        if(frame) queued_panel_touches.set(frame, receipt);
        record_input(now, { op: "touch", touches, ...receipt });
    }
    function report_gles()
    {
        const { errors, failed, malformed, refused } = cpu.devices.gles.device["summary"]();
        console.log("N94 GLES renderer", renderer.stats, "panel swaps", swaps, cpu.get_diagnostics().graphics.native);
        console.log("N94 GLES errors", { errors, failed, malformed, refused });
    }
    function read_panel_command(now)
    {
        if(!panel_commands || panel_action || !fs.existsSync(panel_commands)) return;
        const { id, op, button, start, end, duration = op === "button" ? 140 : 700, extra_slices } =
            JSON.parse(fs.readFileSync(panel_commands, "utf8"));
        if(!id || id === previous_command) return;
        if(typeof id !== "string" || !/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error("Invalid panel command ID");
        // The endpoint discards host touches before the firmware starts.
        // Keep the command pending so the first point reaches the guest.
        if(op === "touch" && !touch.running) return;
        previous_command = id;
        if(op === "capture")
        {
            cpu.devices.display.request_frame(true);
            const file = id + ".png", png = save_panel(join(panel_output, file), panel.rgba);
            record_input(now, { op, file, sha256: createHash("sha256").update(png).digest("hex"), swaps,
                panel_on: panel.panel_on, backlight: panel.backlight });
            if(system_graphics) report_gles();
        }
        else if(op === "finish") completed_commands = true;
        else if(op === "extend")
        {
            if(!Number.isSafeInteger(extra_slices) || extra_slices < 1 || !Number.isSafeInteger(slices + extra_slices))
                throw new Error("Invalid panel run extension");
            slices += extra_slices;
            console.log("N94 panel run limit", slices, "slices");
        }
        else if(op === "button")
        {
            if(!Number.isFinite(duration) || duration < 100 || duration > 5000) throw new Error("Invalid panel button duration");
            vm.ios_send_button(button, true);
            record_input(now, { op, button, pressed: true });
            panel_action = { button, until: now + duration };
        }
        else if(op === "touch")
        {
            const { width, height } = N90_VIDEO;
            for(const point of [start, end || start])
                if(point?.length !== 2 || !point.every(Number.isInteger) || point[0] < 0 || point[0] >= width || point[1] < 0 || point[1] >= height)
                    throw new Error("Invalid panel touch coordinates");
            if(!Number.isFinite(duration) || duration < 100 || duration > 5000) throw new Error("Invalid panel touch duration");
            send_panel_touches(now, [[1, ...start]]);
            panel_action = { start, end: end || start, duration, at: now, next: now + 32 };
        }
        else throw new Error("Unknown panel operation " + op);
        console.log("N94 panel command", id, op, Math.round(now), "ms", { button, start, end, duration });
    }
    function advance_panel_action(now)
    {
        if(!panel_action) return;
        const { button, until, start, end, duration, at, next } = panel_action;
        if(button)
        {
            if(now < until) return;
            vm.ios_send_button(button, false);
            record_input(now, { op: "button", button, pressed: false });
            panel_action = null;
        }
        else if(now >= next)
        {
            if(panel_action.release)
            {
                send_panel_touches(now, []);
                panel_action = null;
                return;
            }
            const progress = Math.min(1, (now - at) / duration);
            const point = start.map((from, axis) => Math.round(from + (end[axis] - from) * progress));
            send_panel_touches(now, [[1, ...point]]);
            panel_action.release = progress === 1;
            panel_action.next = now + 32;
        }
    }
    const trace_timing = Boolean(process.env.N94_TRACE_TIMING);
    let last_slice = trace_timing ? performance.now() : 0;
    // Serial-only boards also let the shutdown caller park when PEHaltRestart returns.
    const n94_halt_pc = profile.build === "13G37" ? 0x800273d8n : 0x80086a88n;
    for(let i = 0; i < slices; i++)
    {
        const started = trace_timing ? performance.now() : 0;
        if(trace_timing && started - last_slice >= 100)
            console.error(`N94 timing at slice ${i}: host gap ${(started - last_slice).toFixed(1)}ms, APs ${pcs()}`);
        const next = cpu.run_machine_core();
        if(trace_timing)
        {
            last_slice = performance.now();
            if(last_slice - started >= 100)
                console.error(`N94 timing at slice ${i}: CPU turn ${(last_slice - started).toFixed(1)}ms, APs ${pcs()}`);
        }
        await new Promise(resolve => setImmediate(resolve));
        if(serial.includes("We are hanging here") || serial.includes("Dumping thread state and stacks") ||
            serial.includes("FATAL KEYBAG ERROR: kb_load")) break;
        if(cpu.powered_off() || cpu.each_core(() => registers().getBigUint64(STATE_OFFSETS.pc, true)).includes(n94_halt_pc))
        {
            halted = true;
            break;
        }
        if(expected_processes.length && i % 250 === 0)
        {
            const now = cpu.clock.now(), names = processes();
            const pids = expected_processes.map(name => names.find(p => p.name === name && (name !== "launchd" || p.pid === 1))?.pid);
            const present = pids.every(pid => pid !== undefined) ? pids.join(",") : "";
            if(present !== previous_pids) first_seen = now;
            previous_pids = present;
            services_ready = Boolean(present && now - first_seen >= 2000);
        }
        if(touch_probe && touch.running && received_touches < 2 && serial.includes(checkpoint) && services_ready)
        {
            if(sent_touch && touch.last_frame === sent_touch)
            {
                received_touches++;
                sent_touch = null;
            }
            if(!sent_touch && received_touches < 2)
            {
                if(!received_touches) touch.absolute([310, 610, 640, 960]);
                touch.click([received_touches === 0]);
                sent_touch = touch.frames.at(-1);
            }
        }
        if(serial.includes(checkpoint) && services_ready)
        {
            if(panel_commands && i % 16 === 0)
            {
                const now = cpu.clock.now();
                if(i % 128 === 0) read_panel_command(now);
                advance_panel_action(now);
            }
            if(pixel_probe && i % 128 === 0 && renderer.stats.writes && (!pixels_ready || !pixel_steps.get("V86 native display").size))
            {
                // Whole-RAM scans stalled the emulator long enough to cross
                // the original kernel's spinlock deadline between AP turns.
                const end = Math.min(scan_position + (8 << 20), cpu.mem8.length);
                pixels_ready = scan_pixel_steps(scan_position, end);
                scan_position = end === cpu.mem8.length ? 0 : end;
            }
            const capture_swap = swaps !== last_captured_swap && last_captured_swap < 8;
            if(panel_output && swaps && (capture_swap || i % 128 === 0 && !captured_color))
            {
                // The Node runner uses a dummy screen adapter. Unlike the
                // browser, it must request scanout before reading RGBA.
                cpu.devices.display.request_frame(capture_swap);
                const pixels = panel.rgba, colors = new Set();
                let visible = false;
                for(let at = 0; at < pixels.length; at += 4 * 97)
                {
                    const r = pixels[at], g = pixels[at + 1], b = pixels[at + 2];
                    if(r || g || b) visible = true;
                    if(r !== g || g !== b) colors.add(r << 16 | g << 8 | b);
                }
                if(capture_swap)
                {
                    const file = last_captured_swap ? `swap-${swaps}.png` : "first-swap.png";
                    save_panel(join(panel_output, file), pixels);
                    last_captured_swap = swaps;
                }
                if(!captured_visible && visible)
                {
                    save_panel(join(panel_output, "first-visible.png"), pixels);
                    captured_visible = true;
                    console.log("N94 native panel produced visible pixels", { swaps });
                }
                if(!captured_color && colors.size >= 300)
                {
                    save_panel(join(panel_output, "first-color.png"), pixels);
                    captured_color = true;
                    console.log("N94 native panel produced a color frame", { colors: colors.size, swaps });
                }
            }
            if(!expect_shutdown && pixels_ready && (!panel_probe || swaps && touch.running) && (!touch_probe || received_touches === 2) &&
                (!panel_output || captured_color) && completed_commands &&
                (graphics_probe || panel_probe || touch_probe || process.env.N94_EXPECT_SERIAL || expected_processes.length)) break;
        }
        if(next >= 1 && performance.now() < deadline) await delay(Math.min(10, Math.ceil(next)));
        if(process.env.N94_PROGRESS && (i + 1) % 500 === 0)
        {
            console.error(`${i + 1} slices ${pcs()}, ${iop_pc()}, ${serial.length} serial bytes`);
            const eol = serial.lastIndexOf("\n") + 1;
            if(eol > printed) process.stdout.write(serial.slice(printed, eol));
            printed = eol;
            if(inspect_processes && (i + 1) % 5000 === 0)
            {
                const names = processes().map(({ pid, name }) => `${pid} ${name}`).join(", ");
                if(names && names !== printed_processes) console.error("N94 running:", names);
                printed_processes = names;
            }
            if(panel_probe && (i + 1) % 10000 === 0)
            {
                const aic = cpu.devices.apple_a5_smp;
                console.error("N94 display IRQs:", panel_irqs, "retrace acknowledgements:", retrace_acks,
                    "AIC mask:", hex(aic.mask[1]), "CLCD mask:", hex(panel.regs[0x1028 >>> 2]));
            }
        }
    }
    process.stdout.write(serial.slice(printed));
    console.log(`Final PCs ${pcs()}, ${iop_pc()}`);
    if(inspect_processes) console.log("N94 processes:", processes());
    if(panel_probe) console.log("N94 panel:", {
        retraces: cpu.devices.display.frame_count, swaps, dma_command_bytes: panel.dma_command_bytes,
        retrace_acks, panel_irqs, spi_bytes, touch_loaded: touch.loaded, touch_running: touch.running,
    });
    if(pixel_probe)
    {
        pixels_ready = scan_pixel_steps(0, cpu.mem8.length);
        console.log("N94 native GLES probe steps (pid:step):", Object.fromEntries([...pixel_steps].map(([label, steps]) => [label, [...steps]])));
        console.log("N94 native GLES renderer:", renderer.stats);
    }
    for(const fault of serial.matchAll(/panic\(cpu (\d+)[^\n]+fault_addr=0x([a-f0-9]+)/gi))
    {
        const pe = Number(fault[1]), address = parseInt(fault[2], 16);
        cpu.each_core(() => {
            const ttbcr = registers().getUint32(STATE_OFFSETS.a32_ttbcr, true);
            if(ttbcr >>> 31) return;
            const n = ttbcr & 7, use_ttbr1 = n > 0 && address >>> (32 - n) !== 0;
            const ttbr = registers().getUint32(use_ttbr1 ? STATE_OFFSETS.ttbr1_el1 : STATE_OFFSETS.ttbr0_el1, true);
            const l1_bits = use_ttbr1 ? 14 : 14 - n;
            const pte = (level, base, slot) => {
                const descriptor = (base + slot * 4) >>> 0;
                const value = Number(core.a64_bus_read(descriptor, 0, 4));
                console.error(`AP${pe} ${hex(address)} L${level} descriptor at ${hex(descriptor)} = ${hex(value)}`);
                return value;
            };
            const l1 = pte(1, ttbr & ~((1 << l1_bits) - 1), address >>> 20 & ((1 << (l1_bits - 2)) - 1));
            if((l1 & 3) === 1) pte(2, l1 & 0xFFFFFC00, address >>> 12 & 255);
        }, pe);
    }
    if(/panic\(cpu/.test(serial)) throw new Error("N94 XNU panicked during startup");
    if(serial.includes("FATAL KEYBAG ERROR: kb_load")) throw new Error("N94 could not load the system keybag");
    if(!serial.includes(checkpoint)) throw new Error(`N94 did not reach the requested checkpoint: ${checkpoint}`);
    if(!services_ready) throw new Error(`N94 services did not remain running: ${expected_processes.join(", ")}`);
    if(expect_shutdown && !halted) throw new Error("N94 did not finish native shutdown");
    if(expect_shutdown && cpu.powered_off()) console.log("PASS: N94 removed power after native D1881 shutdown");
    if(touch_probe)
    {
        if(received_touches !== 2) throw new Error("N94 did not read both contact reports over SPI");
        console.log("PASS: stock N94 touch driver read the contact down and up reports");
    }
    if(contexts_only && !serial.includes("N94 native ES 1.1 EAGL lifecycle passed"))
        throw new Error("N94 EAGL lifecycle check did not reach both APIs");
    if(graphics_probe && !system_graphics && !contexts_only && !serial.includes("N94 ES 1.1 " + graphics_marker))
        throw new Error("N94 GLES probe did not read back both guest buffers");
    if(transport_only)
    {
        const records = renderer.records();
        for(const opcode of ["POST", "COLOR_BUFFER_READ"])
            if(records.filter(record => record.name === opcode).length !== 2) throw new Error(`Expected two GLES ${opcode} commands`);
        console.log("PASS: both N94 APIs posted a buffer and read back the transport fixture");
    }
    else if(pixel_probe)
    {
        if(!pixels_ready) throw new Error("N94 native EAGL pixel probes did not pass on WebGPU");
        console.log("PASS: both N94 EAGL APIs read their expected WebGPU pixels");
    }
    else if(desktop_probe)
    {
        report_gles();
        if(!renderer.stats.writes) throw new Error("N94 system compositor did not read back WebGPU pixels");
    }
    else if(graphics_probe && !contexts_only && !renderer.stats.frames) throw new Error("N94 GLES probe did not render a frame");
    if(panel_probe && !swaps) throw new Error("N94 did not complete a panel swap");
    if(panel_output && !captured_color) throw new Error("N94 did not render a color frame on the native panel");
    if(!completed_commands) throw new Error("N94 panel interaction sequence did not finish");
    if(panel_probe && !touch.running) throw new Error("N94 did not start the SPI touch endpoint");
}
finally {
    restore_source?.close();
    try { await vm.destroy(); }
    finally { renderer?.close?.(); }
}
