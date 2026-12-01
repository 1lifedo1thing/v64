// A temporary restore guest writes a new NAND through the original PPN FTL.
// It is discarded after native flush and shutdown; system boots use the
// separately prepared original kernel and never execute this helper.
import { BackdoorA32 } from "../arm/backdoor_a32.js";
import { STATE_OFFSETS } from "../arm/state_layout.js";
import { PPN_SLOT, ppn_offset } from "../apple/ppn_geometry.js";
import { ppn_partition_table } from "./ppn_layout.js";
import { cdhashes } from "./guest_load.js";
import { n94_trust_kernel } from "./n94_trust.js";
import { HFSPlus } from "./hfsplus.js";
import { rewrite_daemon } from "./system_volume.js";
import { N94_IOS6_RESTORE } from "./catalog.js";

export function initialize_n94_nand(nand)
{
    const slot = new Uint8Array(PPN_SLOT), table = ppn_partition_table();
    slot.set(table.map(b => ~b));
    for(let bus = 0; bus < 2; bus++)
        for(const row of [0, 1]) nand.write(ppn_offset(bus, 0, row), slot);
}

export async function n94_restore_ramdisk(original, helper)
{
    cdhashes(helper);
    const bytes = original.slice(), volume = await new HFSPlus((at, n) => bytes.subarray(at, at + n)).open();
    const compress = async data => new Uint8Array(await new Response(
        new Blob([data]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
    await rewrite_daemon(volume, (at, data) => bytes.set(data, at), "/sbin/launchd", compress, stock => {
        if(helper.length > stock.length) throw new Error("N94 restore helper exceeds the temporary ramdisk allocation");
        const padded = new Uint8Array(stock.length);
        padded.set(helper);
        return padded;
    });
    return bytes;
}

export function n94_restore_buffer(nand)
{
    // Leave the native core's stack before completing IOP disk requests.
    return {
        byteLength: nand.size,
        load() { this.onload?.({}); },
        get(at, length, done) {
            try { const bytes = nand.read(at, length); queueMicrotask(() => done(bytes)); }
            catch(error) { queueMicrotask(() => done(null, error)); }
        },
        set(at, bytes, done) {
            try { nand.write(at, bytes); if(done) queueMicrotask(done); }
            catch(error) { if(done) queueMicrotask(() => done(error)); else throw error; }
        },
    };
}

export async function restore_n94_native(V86, files, nand, helper, source, progress, wasm_path, options = {})
{
    const profile = options.profile || N94_IOS6_RESTORE, data = options.data === true;
    const service = data ? "v86.ios.data.n94" : "v86.ios.restore.n94";
    const marker = data ? "N94 native protected Data complete" : "N94 native restore complete";
    const halt = profile.build === "13G37" ? 0x800273D8n : 0x80086A88n;
    const ramdisk = await n94_restore_ramdisk(files.ramdisk, helper);
    const kernel = n94_trust_kernel(files.kernel, cdhashes(helper), profile.build);
    if(!data) initialize_n94_nand(nand);
    const buffer = n94_restore_buffer(nand);
    const vm = new V86({
        machine_type: "s5l8940", apple_model: profile.model, apple_build: profile.build, cpu_type: "arm32", cpu_profile: "cortex-a9",
        memory_size: 512 << 20, cpu_cores: 2, cpu_worker: false, graphics_adapter: "none", net_device: { type: "none" },
        wasm_path, autostart: false, log_level: 0, jit_switches: { a64_page: 1, a64_page_hot: 32768 },
        ios: { kernelcache: { buffer: kernel.buffer }, devicetree: { buffer: files.tree.buffer },
            ramdisk: { buffer: ramdisk.buffer }, nand: buffer, boot_args: "-v serial=3 rd=md0" +
                (profile.build === "13G37" ? " cpus=1" : "") + (data ? "" : " nand-enable-reformat=1") },
    });
    let serial = "", line = "", failed;
    vm.add_listener("serial0-output-byte", byte => {
        serial = (serial + String.fromCharCode(byte)).slice(-16384);
        if(byte === 10)
        {
            if(/FTL_Format.*OK|FTL_Open.*OK/.test(line)) progress("Preparing iPhone 4s storage", 1, 1);
            line = "";
        }
        else line += String.fromCharCode(byte);
    });
    vm.add_listener("emulator-error", error => { failed = error; });
    try
    {
        await new Promise((resolve, reject) => { vm.add_listener("emulator-loaded", resolve); vm.add_listener("emulator-error", reject); });
        const cpu = vm.v86.cpu;
        cpu.devices.backdoor = new BackdoorA32(cpu, name => name === service ? source : null);
        cpu.clock.resume();
        const started = performance.now();
        let yield_at = started;
        while(performance.now() - started < 60 * 60 * 1000)
        {
            cpu.run_machine_core();
            // Packed OPFS completions are microtasks. Drain them each turn
            // while retaining a bounded timer yield for UI/cancel messages.
            await Promise.resolve();
            if(failed) throw failed;
            if(/panic\(cpu|We are hanging here|FATAL KEYBAG ERROR|N94 install data failed/.test(serial))
                throw new Error("iPhone 4s storage preparation failed: " + serial.slice(-1800));
            if(cpu.powered_off() || source.complete && cpu.each_core(() =>
                new DataView(cpu.wasm_memory.buffer, cpu.state_base).getBigUint64(STATE_OFFSETS.pc, true)).includes(halt))
            {
                if(!source.complete || !serial.includes(marker))
                    throw new Error("iPhone 4s shut down before storage preparation completed");
                return;
            }
            if(performance.now() - yield_at >= 8)
            {
                await new Promise(resolve => setTimeout(resolve, 0));
                yield_at = performance.now();
            }
        }
        throw new Error("iPhone 4s storage preparation timed out");
    }
    finally { await vm.destroy(); }
}
