// Cold-start the owner's prepared N94 10B329 kernel and report the first boot checkpoint.
import fs from "node:fs";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { V86 } from "../../src/main.js";
import { BackdoorA32 } from "../../src/arm/backdoor_a32.js";
import { n94_restore_source } from "./n94-restore.mjs";
import { STATE_OFFSETS } from "../../src/arm/state_layout.js";
import { N94_IOS6_RESTORE } from "../../src/ios/catalog.js";
import { read_ios_media } from "../../src/ios/boot_media.js";
import { macho_parse, macho_symbols } from "../../src/apple/macho.js";
import { dt_parse, dt_serialize } from "../../src/apple/devicetree.js";
import { configure_ppn_tree } from "../../src/apple/n94_boot.js";
import { ppn_partition_table } from "../../src/ios/ppn_layout.js";
import { N94_PPN, ppn_offset, PPN_SLOT } from "../../src/apple/ppn_geometry.js";

const [media, ramdisk] = process.argv.slice(2);
const ppn_probe = process.env.N94_PPN_PROBE;
const raw_nand = process.env.N94_RAW_NAND;
const restore = process.env.N94_RESTORE;
const boot_args = process.env.N94_BOOT_ARGS || "";
const root = /(?:^|\s)rd=/.test(boot_args) ? "" : ramdisk ? "rd=md0" : raw_nand ? "rd=disk0s1s1" : "";
if(restore && (!ramdisk || !raw_nand || !["probe", "volumes"].includes(restore)))
    throw new Error("N94_RESTORE=probe or volumes requires a formatted N94_RAW_NAND and a diagnostic ramdisk");
if(!media) throw new Error("usage: node tests/ios/n94-boot.mjs <10B329-boot.img> [restore.dmg]");
const fd = fs.openSync(media, "r");
let boot;
try {
    boot = await read_ios_media((offset, length) => {
        const bytes = Buffer.allocUnsafe(length);
        return bytes.subarray(0, fs.readSync(fd, bytes, 0, length, offset));
    }, N94_IOS6_RESTORE);
}
finally { fs.closeSync(fd); }
if(ppn_probe && !raw_nand)
{
    // The restore tree has empty NAND IDs and geometry. A synthetic chip
    // profile exercises the firmware's controller probe on both buses.
    const tree = dt_parse(boot.tree);
    configure_ppn_tree(tree);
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

const vm = new V86({ machine_type: "s5l8940", apple_model: "iPhone4,1", apple_build: "10B329", graphics_adapter: "none",
    autostart: false, log_level: 0, wasm_path: resolve(process.env.A64_WASM || "build/v86-arm64.wasm"),
    ios: { kernelcache: { buffer: Uint8Array.from(boot.kernel).buffer }, devicetree: { buffer: Uint8Array.from(boot.tree).buffer },
        ramdisk: ramdisk ? { buffer: Uint8Array.from(fs.readFileSync(ramdisk)).buffer } : undefined,
        nand: raw_nand ? { url: resolve(raw_nand), size: N94_PPN.bytes, disk_option: "read_write" } : undefined,
        boot_args: ["-v serial=3", root, ppn_probe === "format" && "nand-enable-reformat=1", boot_args].filter(Boolean).join(" ") } });
let serial = "", restore_source;
vm.add_listener("serial0-output-byte", byte => { serial += String.fromCharCode(byte); });
try {
    await new Promise((resolve, reject) => { vm.add_listener("emulator-loaded", resolve); vm.add_listener("emulator-error", reject); });
    const cpu = vm.v86.cpu, core = cpu.wm.exports;
    if(!raw_nand && (ppn_probe === "partition" || ppn_probe === "format"))
        cpu.devices.apple_fmi0.nand = cpu.devices.apple_fmi1.nand = ppn_partition_fixture();
    if(restore)
        cpu.devices.backdoor = new BackdoorA32(cpu, name =>
            name === "v86.test.n94.restore" ? restore_source = n94_restore_source(media, boot.system.size, restore) : null);
    // This test drives the slices directly instead of starting the main loop.
    cpu.clock.resume();
    const registers = new DataView(cpu.wasm_memory.buffer, cpu.state_base);
    const pcs = () => cpu.each_core(() => new DataView(cpu.wasm_memory.buffer, cpu.state_base).getBigUint64(STATE_OFFSETS.pc, true))
        .map((pc, core) => `AP${core}=0x${pc.toString(16)}`).join(", ");
    const hex = n => `0x${n.toString(16)}`;
    const pc = () => registers.getUint32(STATE_OFFSETS.pc, true);
    const reg = n => registers.getUint32(STATE_OFFSETS.x + n * 8, true);
    const iop_pc = () => {
        if(!cpu.devices.apple_iop.running) return "IOP held in reset";
        core.a32_iop_select(true);
        try { return `IOP=${hex(pc())}`; }
        finally { core.a32_iop_select(false); }
    };
    if(process.env.N94_TRACE_MMIO)
    {
        const seen = new Set();
        for(const method of ["mmio_read", "mmio_write"])
        {
            const forward = cpu.io[method].bind(cpu.io);
            cpu.io[method] = (owner, offset, width, value) => {
                const result = forward(owner, offset, width, value);
                const range = cpu.io.ranges[owner];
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
                if((signal || fiq) && !seen.has(key) && seen.size < 500)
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
        const state = () => registers.getUint32(STATE_OFFSETS.pstate, true);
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
                console.error(`fault address=${hex(registers.getUint32(STATE_OFFSETS.far_el1, true))} ` +
                    `status=${hex(registers.getUint32(STATE_OFFSETS.esr_el1, true))}`);
                console.error(Array.from({ length: 15 }, (_, n) => `r${n}=${hex(reg(n))}`).join(" "));
                break;
            }
        }
    }
    const slices = Number(process.env.N94_SLICES || 10000);
    const idle_wait = Number(process.env.N94_IDLE_WAIT_MS || 0);
    const deadline = performance.now() + idle_wait;
    const checkpoint = process.env.N94_EXPECT_SERIAL || (restore ? "N94 native restore complete" : "corecrypto.kext FIPS POST passed!");
    let printed = 0, halted = false;
    // The original 10B329 kernel parks the shutdown thread here once
    // PEHaltRestart returns. Earlier serial output only confirms writes.
    const n94_halt_pc = 0x80086a88n;
    for(let i = 0; i < slices; i++)
    {
        const next = cpu.run_machine_core();
        await new Promise(resolve => setImmediate(resolve));
        if(serial.includes("We are hanging here")) break;
        if(serial.includes(checkpoint))
        {
            if(!restore && process.env.N94_EXPECT_SERIAL) break;
            if(restore && cpu.each_core(() => registers.getBigUint64(STATE_OFFSETS.pc, true)).includes(n94_halt_pc))
            {
                halted = true;
                break;
            }
        }
        if(next >= 1 && performance.now() < deadline) await delay(Math.min(10, Math.ceil(next)));
        if(process.env.N94_PROGRESS && (i + 1) % 500 === 0)
        {
            console.error(`${i + 1} slices ${pcs()}, ${iop_pc()}, ${serial.length} serial bytes`);
            const eol = serial.lastIndexOf("\n") + 1;
            if(eol > printed) process.stdout.write(serial.slice(printed, eol));
            printed = eol;
        }
    }
    process.stdout.write(serial.slice(printed));
    console.log(`Final PCs ${pcs()}, ${iop_pc()}`);
    for(const fault of serial.matchAll(/panic\(cpu (\d+)[^\n]+fault_addr=0x([a-f0-9]+)/gi))
    {
        const pe = Number(fault[1]), address = parseInt(fault[2], 16);
        cpu.each_core(() => {
            const ttbcr = registers.getUint32(STATE_OFFSETS.a32_ttbcr, true);
            if(ttbcr >>> 31) return;
            const n = ttbcr & 7, use_ttbr1 = n > 0 && address >>> (32 - n) !== 0;
            const ttbr = registers.getUint32(use_ttbr1 ? STATE_OFFSETS.ttbr1_el1 : STATE_OFFSETS.ttbr0_el1, true);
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
    if(!serial.includes(checkpoint)) throw new Error(`N94 did not reach the requested checkpoint: ${checkpoint}`);
    if(restore && !halted) throw new Error("The N94 restore did not finish native shutdown");
}
finally { restore_source?.close(); await vm.destroy(); }
