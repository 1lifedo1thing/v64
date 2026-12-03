// Local test with the verified RM-596 files produced by tools/symbian/syborg.mjs assemble.
// node tests/symbian/syborg_belle_boot.mjs [artifact-directory] [interpreter|jit]
import assert from "node:assert/strict";
import { mkdtemp, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { V86 } from "../../src/main.js";
import { SYBORG_N8_PROFILE as profile } from "../../src/symbian/syborg_profile.js";

const artifacts = resolve(process.argv[2] || "build/n8-s1/assembled");
const backends = process.argv[3] ? [process.argv[3]] : ["interpreter", "jit"];
const wasm = fileURLToPath(new URL("../../build/v86-arm64.wasm", import.meta.url));
// All four messages are emitted by the stock guest or its BSP in the S0 QEMU serial capture.
const checkpoints = [
    /Symbian 10\.1 exec personality enabled/,
    /SYBROFS: .*3 image\(s\), local drive 9/,
    /SYBCODE: Z:\\sys\\bin\\[^ ]+\.dll code=/i,
    /DisplayDriver open .* by EwSrv\.exe::Wserv/i,
];

for(const backend of backends)
{
    assert.ok(["jit", "interpreter"].includes(backend), "Unknown CPU backend: " + backend);
    const directory = await mkdtemp(join(tmpdir(), "syborg-belle-"));
    const c = join(directory, "C.img"), e = join(directory, "E.img");
    let vm, timer, report;
    try
    {
        for(const [path, length] of [[c, profile.c_seeds.blank.bytes], [e, profile.default_card_size]])
        {
            await writeFile(path, "");
            await truncate(path, length);
        }
        vm = new V86({
            machine_type: "symbian-syborg", cpu_type: "arm32", cpu_profile: "arm1176",
            cpu_cores: 1, memory_size: profile.ram_size, wasm_path: wasm,
            graphics_adapter: "none", net_device: { type: "none" }, disable_jit: backend === "interpreter",
            autostart: false, log_level: 0,
            symbian: {
                manifest: { url: join(artifacts, "manifest.json") }, rom: { url: join(artifacts, "ROM.img") },
                rofs: { url: join(artifacts, "ROM.rofs") }, devicetree: { url: join(artifacts, "syborg.dtb") },
                nvmemory: { url: c, disk_option: "read_write" }, nvmemory2: { url: e, disk_option: "read_write" },
            },
        });
        let index = 0, line = "";
        const started = performance.now();
        const elapsed = () => ((performance.now() - started) / 1000).toFixed(1) + "s";
        await new Promise((done, fail) => {
            vm.add_listener("emulator-error", fail);
            vm.add_listener("emulator-loaded", () => vm.run().catch(fail));
            vm.add_listener("serial0-output-byte", byte => {
                if(byte !== 10) { line += String.fromCharCode(byte); return; }
                const message = line.trimEnd();
                line = "";
                if(process.env.SYBORG_SERIAL) console.log(message);
                if(/FAULT:/.test(message)) fail(new Error(message));
                if(checkpoints[index]?.test(message))
                {
                    console.log(backend, elapsed(), message);
                    if(++index === checkpoints.length) done();
                }
            });
            const status = () => `${backend} ${elapsed()} PC ${vm.v86?.cpu?.read_pc()} next ${checkpoints[index]}`;
            report = setInterval(() => console.log(status()), 60000);
            timer = setTimeout(() => fail(new Error(status())), Number(process.env.TIMEOUT_MS || 900000));
        });
        await vm.stop();
        const cpu = vm.v86.cpu;
        assert.equal(cpu.profile, profile.cpu);
        assert.equal(cpu.page_tier_stats().compiled > 0, backend === "jit");
        console.log("PASS", backend, "mounted Belle system volume, loaded guest DLL and ran window server");
    }
    finally
    {
        clearInterval(report);
        clearTimeout(timer);
        try { await vm?.destroy(); }
        finally { await rm(directory, { recursive: true, force: true }); }
    }
}
