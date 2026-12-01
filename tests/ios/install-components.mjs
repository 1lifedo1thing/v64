import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { link_install_policy,INSTALL_POLICY } from "../../src/ios/install_components.js";
import { cdhashes } from "../../src/ios/guest_load.js";
import { macho_parse } from "../../src/apple/macho.js";
import path from "node:path";
import { V86 } from "../../src/main.js";
import { STATE_OFFSETS as O } from "../../src/arm/state_layout.js";

test("native adapter rejects an unknown installation daemon",()=>{
    assert.throws(()=>link_install_policy(new Uint8Array(1024)),/stock N90/);
    assert.throws(()=>link_install_policy(new Uint8Array(1024), "13G37"),/stock N94 13G37/);
    assert.throws(()=>link_install_policy(new Uint8Array(1024), "other"),/Unsupported/);
});
test("13G37 uses its own verified native installation daemon", {skip: !process.env.N94_IOS9_INSTALLD}, () => {
    const original = fs.readFileSync(process.env.N94_IOS9_INSTALLD), copy = Buffer.from(original), patched = link_install_policy(original, "13G37");
    assert.deepEqual(original, copy); assert.equal(patched.length, original.length);
    assert.ok(macho_parse(patched).dylibs.includes(INSTALL_POLICY)); assert.ok(cdhashes(patched).length);
    assert.deepEqual(Buffer.from(patched.subarray(0x437f0,0x4384e)), original.subarray(0x437f0,0x4384e));
    assert.deepEqual(Buffer.from(patched.subarray(0x43928,0x43bdc)), original.subarray(0x43928,0x43bdc));
    assert.equal(new TextDecoder().decode(patched.subarray(0x3028,0x3038)), "v86 local ad-hoc");
    const changed = Buffer.from(original); changed[0x4000] ^= 1;
    assert.throws(() => link_install_policy(changed, "13G37"), /stock N94 13G37/);
    assert.throws(() => link_install_policy(original), /stock N90/);
});
test("13G37 signer description executes with ASLR and preserves the native certificate path", {skip: !process.env.N94_IOS9_INSTALLD}, async () => {
    const patched = link_install_policy(fs.readFileSync(process.env.N94_IOS9_INSTALLD), "13G37");
    const vm = new V86({cpu_type:"arm32",memory_size:16<<20,graphics_adapter:"none",autostart:false,
        log_level:0,wasm_path:path.resolve(process.env.A64_WASM || "build/v86-arm64.wasm")});
    try {
        await new Promise((ok,fail)=>{vm.add_listener("emulator-loaded",ok);vm.add_listener("emulator-error",fail);});
        const cpu=vm.v86.cpu,ram=0x40000000,sp=ram+0xf0000;
        const state=()=>new DataView(cpu.wasm_memory.buffer,cpu.state_base);
        const memory=new DataView(cpu.mem8.buffer,cpu.mem8.byteOffset,cpu.mem8.length);
        for(const slide of [0,0x100000,0x500000]) for(const certificate of [0,0x123400]) {
            const base=ram+slide;
            cpu.mem8.set(patched.subarray(0x3000,0x303c),slide+0x7000);
            cpu.mem8.set(patched.subarray(0x437ec,0x437f0),slide+0x477ec);
            const regs=Array.from({length:15},(_,i)=>i===4?certificate:i===13?sp:0xa00+i),s=state();
            s.setBigUint64(O.pc,BigInt(base+0x477ec),true);s.setUint32(O.pstate,0xf0,true);
            s.setUint32(O.nzcv,0,true);s.setBigUint64(O.sctlr_el1,0n,true);
            regs.forEach((v,i)=>s.setBigUint64(O.x+i*8,BigInt(v),true));
            const end=base+(certificate?0x477f0:0xa3d04);
            let steps=0;for(;steps<40&&state().getUint32(O.pc,true)!==end;steps++)cpu.wm.exports.a64_step();
            assert.ok(steps>0&&steps<40);
            if(certificate) {
                regs.forEach((v,i)=>assert.equal(state().getUint32(O.x+i*8,true),v,"native certificate r"+i));
            } else {
                assert.equal(state().getUint32(O.x,true),0);
                assert.equal(state().getUint32(O.x+8,true),base+0x7028);
                assert.equal(state().getUint32(O.x+16,true),0x08000100);
                assert.equal(memory.getUint32(sp-ram+0x40,true),regs[11]);
                // Model the native CFString function's ABI return, then run
                // the real Thumb continuation to the original verifier.
                const ret=state().getUint32(O.x+14*8,true);
                state().setBigUint64(O.x,0x123456n,true);state().setBigUint64(O.pc,BigInt(ret&~1),true);
                state().setUint32(O.pstate,0xf0,true);
                for(steps=0;steps<20&&state().getUint32(O.pc,true)!==base+0x4784e;steps++)cpu.wm.exports.a64_step();
                assert.ok(steps<20);assert.equal(state().getUint32(O.x+8*8,true),0x123456);
                assert.equal(state().getUint32(O.x+10*8,true),1);
                for(const i of [4,5,6,7,9,11,12,13])assert.equal(state().getUint32(O.x+i*8,true),regs[i]);
            }
        }
    } finally {await vm.destroy();}
});
test("10B329 ad-hoc metadata keeps native checks and permits an absent certificate",{skip:!process.env.IPHONE4_INSTALLD&&"set IPHONE4_INSTALLD to the owner's stock installd"},()=>{
    const original=fs.readFileSync(process.env.IPHONE4_INSTALLD),copy=Buffer.from(original),patched=link_install_policy(original);
    assert.deepEqual(original,copy);
    assert.deepEqual(patched.subarray(0x1057c,0x10582),Uint8Array.of(0xb1,0xb9,0x04,0xa1,0x28,0x46));
    assert.equal(new TextDecoder().decode(patched.subarray(0x10590,0x105a0)),"v86 local ad-hoc");
    assert.ok(macho_parse(patched).dylibs.includes(INSTALL_POLICY));
    assert.ok(cdhashes(patched).length);
    const changed=Buffer.from(original);changed[0x1057c]^=1;
    assert.throws(()=>link_install_policy(changed),/stock N90/);
});
