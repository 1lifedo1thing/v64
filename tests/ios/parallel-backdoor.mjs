// A real A9 secondary in a host worker, with its own EL0 page tables.
// No Apple code: generated buffers cross pages; a failed read consumes none.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { V86 } from "../../src/main.js";
import { BackdoorA32 } from "../../src/arm/backdoor_a32.js";
import { A5Smp } from "../../src/apple/a5_smp.js";
import { AppleIOP } from "../../src/apple/iop.js";
import { ApplePL310 } from "../../src/apple/pl310.js";
import { STATE_OFFSETS } from "../../src/arm/state_layout.js";
import { default_worker_url } from "../../src/parallel/machine.js";
import { build32, root } from "../a32/runner.mjs";

const out = path.join(root, "build/ios/parallel-backdoor");
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "guest.S"), `
.syntax unified
.arm
.text
.global main
main: wfi
 b main
.global secondary
secondary:
 ldr r8,=0x80050000
 ldr r0,=0x3f202000
 ldr r1,[r0]
 str r1,[r8,#40]
 ldr r1,[r0,#0x10]
 str r1,[r8,#68]
 ldr r0,=0x3f200020
3: ldr r1,[r0,#8]
 ldr r2,[r0]
 ldr r3,[r0,#8]
 cmp r1,r3
 bne 3b
 str r1,[r8,#52]
 str r2,[r8,#56]
 str r3,[r8,#60]
 ldr r0,=0x3f103020
 ldr r1,[r0]
 str r1,[r8,#64]
 ldr r0,=0x3e000000
 ldr r1,[r0,#0x100]
 str r1,[r8,#72]
 mov r1,#3
 str r1,[r0,#0x100]
 ldr r1,[r0,#0x100]
 str r1,[r8,#76]
 ldr r1,=0x30000
 str r1,[r0,#0x104]
 ldr r1,[r0,#4]
 str r1,[r8,#80]
 mvn r1,#0
 str r1,[r0,#0x7f0]
 ldr r1,[r0,#0x7f0]
 str r1,[r8,#84]
 ldr r1,[r0]
 str r1,[r8,#96]
 ldr r0,=0x3f1010c4
 mov r1,#0xf3
 str r1,[r0]
 ldr r1,[r0]
 str r1,[r8,#88]
 ldr r0,=0x3f100300
 ldr r1,[r0]
 str r1,[r8,#92]
 ldr r0,=0x3d00103c
 mov r1,#0
97: str r1,[r0]
 add r1,r1,#1
 cmp r1,#16
 blo 97b
#ifdef TEST_CP15_DSB
 mcr p15,0,r1,c7,c10,4
#elif defined(TEST_CP15_ISB)
 mcr p15,0,r1,c7,c5,4
#elif defined(TEST_CP15_DMB)
 mcr p15,0,r1,c7,c10,5
#else
 dmb ish
#endif
 mov r1,#1
 str r1,[r8,#104]
 mov r1,#0
98: str r1,[r0]
 add r1,r1,#1
 cmp r1,#256
 blo 98b
 dmb ish
 sub r0,r0,#0x14
 mov r1,#0x77
 str r1,[r0]
 ldr r1,[r0,#4]
 str r1,[r8,#100]
 ldr r0,=0x80040000
 mcr p15,0,r0,c2,c0,0
 mov r0,#0
 mcr p15,0,r0,c2,c0,2
 mov r0,#1
 mcr p15,0,r0,c3,c0,0
 mrc p15,0,r0,c1,c0,0
 orr r0,r0,#1
 orr r0,r0,#0x10000
 mcr p15,0,r0,c1,c0,0
 isb
 msr cpsr_c,#0xd0
#ifdef TEST_THUMB
 adr r0,user
 orr r0,r0,#1
 bx r0
.thumb
.thumb_func
#endif
user:
 movw r0,#0
 movt r0,#0x8664
 mov r1,#0
 mov r2,#0
 mov r3,#0
 bl call
 str r0,[r8,#4]
 movw r0,#1
 movt r0,#0x8664
 ldr r1,=0x10000ff8
 mov r2,#14
 bl call
 mov r4,r0
 str r0,[r8,#8]
 ldr r1,=0x10000ffc
 ldr r0,=0x44332211
 str r0,[r1]
 ldr r0,=0x88776655
 str r0,[r1,#4]
 movw r0,#2
 movt r0,#0x8664
 mov r2,#8
 mov r3,r4
 bl call
 str r0,[r8,#12]
 movw r0,#3
 movt r0,#0x8664
 ldr r1,=0x10003000
 mov r2,#4
 movw r3,#999
 bl call
 str r0,[r8,#16]
 movw r0,#3
 movt r0,#0x8664
 ldr r1,=0x10002ffc
 mov r2,#8
 mov r3,r4
 bl call
 str r0,[r8,#20]
 movw r0,#3
 movt r0,#0x8664
 ldr r1,=0x10004000
 mov r2,#4
 bl call
 str r0,[r8,#36]
 movw r0,#3
 movt r0,#0x8664
 ldr r1,=0x10002020
 mov r2,#8
 bl call
 str r0,[r8,#24]
 movw r0,#3
 movt r0,#0x8664
 ldr r1,=0x10003000
 bl call
 str r0,[r8,#28]
 movw r0,#3
 movt r0,#0x8664
 ldr r1,=0x10003000
 mov r2,#0x05000000
 bl call
 str r0,[r8,#108]
 movw r0,#5
 movt r0,#0x8664
 bl call
 str r0,[r8,#32]
 ldr r1,=0x80060000
 ldr r0,=0xe3a070c8
 str r0,[r1]
 dsb sy
 ldr r0,=0x12345678
 str r0,[r8]
1: wfi
 b 1b
call:
#ifdef TEST_THUMB
 .inst.w 0xf7f8a664
#else
 .word 0xe7f866f4
#endif
 bx lr
.arm
.global reset_wake
reset_wake:
 ldr r8,=0x80050000
 ldr r0,=0xcafebabe
 str r0,[r8,#44]
 ldr r0,[r8,#48]
 add r0,r0,#1
 str r0,[r8,#48]
 ldr r1,=0x3f20508c
 mov r0,#1
 str r0,[r1]
2: wfi
 b 2b
`);

function symbol(file, name)
{
    const bytes = fs.readFileSync(file), sections = bytes.readUInt32LE(32), size = bytes.readUInt16LE(46);
    for(let i=0;i<bytes.readUInt16LE(48);i++)
    {
        const at = sections+i*size;
        if(bytes.readUInt32LE(at+4) !== 2) continue;
        const strings = bytes.readUInt32LE(sections+bytes.readUInt32LE(at+24)*size+16);
        for(let p=bytes.readUInt32LE(at+16), end=p+bytes.readUInt32LE(at+20);p<end;p+=16)
        {
            const start = strings+bytes.readUInt32LE(p);
            if(bytes.toString("utf8",start,bytes.indexOf(0,start)) === name) return bytes.readUInt32LE(p+4);
        }
    }
    throw Error("Missing generated symbol: " + name);
}

const wasm = fs.readFileSync(path.join(root, "build/v86-arm64-parallel.wasm"));
for(const barrier of ["dmb", "cp15-dmb", "cp15-dsb", "cp15-isb"])
for(const thumb of [false,true])
{
    const dir = build32("parallel-backdoor-"+barrier+"-"+(thumb?"thumb":"arm"), [path.join(out,"guest.S")],
        { cflags:[...(thumb?["-DTEST_THUMB"]:[]), ...(barrier.startsWith("cp15-")?["-DTEST_"+barrier.toUpperCase().replace("-","_")]:[])] });
    for(const jit of [false,true])
    {
        const vm = new V86({cpu_type:"arm32",machine_type:"virt",cpu_cores:2,memory_size:32<<20,
            graphics_adapter:"none",autostart:false,log_level:0,wasm_path:path.join(root,"build/v86-arm64-parallel.wasm"),
            jit_switches:{a64_page:+jit,a64_page_hot:1,a64_page_aarch32:1}});
        try
        {
            await new Promise((r,j)=>{vm.add_listener("emulator-loaded",r);vm.add_listener("emulator-error",j);});
            const cpu=vm.v86.cpu, ex=cpu.wm.exports;
            cpu.set_profile("cortex-a9");
            assert.ok(ex.a64_bus_set_ram_at(32<<20,0x80000000));
            cpu.ram_base=0x80000000;
            const iop=cpu.devices.apple_iop=new AppleIOP(cpu,true);
            cpu.devices.apple_a5_smp=new A5Smp(cpu,iop);
            cpu.devices.apple_a5_smp.write_pmgr(0x300,0x5a000055);
            // The synthetic virt board reserves its unused PCI MMIO window
            // here; replace that mapping with the actual A5 L2 address.
            for(const [owner,range] of cpu.io.ranges.entries())
                if(range && !range.base_high && range.base<=0x3e000000 && range.base+range.size>0x3e000000)
                { assert.equal(range.handler.name,"pcie-window");cpu.io.unregister_mmio(owner); }
            const l2=cpu.devices.apple_pl310=new ApplePL310(cpu,0x3e000000);
            const display_words=[];
            let display_barrier=false;
            cpu.io.register_mmio(0x3d000000,0x10000,{
                name:"clcd",
                read(offset) { assert.equal(offset,0x102c);assert.ok(display_barrier);return display_words.length; },
                write(offset,width,value) {
                    assert.equal(cpu.io_core,1,"the device still runs on the owner thread for the requesting core");
                    assert.equal(width,4);
                    if(offset===0x103c) display_words.push(Number(value));
                    else {
                        assert.equal(offset,0x1028);assert.equal(Number(value),0x77);
                        assert.equal(display_words.length,272,"a later register write flushes every FIFO word");
                        display_barrier=true;
                    }
                },
            });
            l2.write(0x100,1);
            let remote_l2_reads=0,remote_l2_writes=0,remote_pmgr_reads=0;
            const l2_read=l2.read,l2_write=l2.write,pmgr_read=cpu.devices.apple_a5_smp.read_pmgr;
            l2.read=function(offset){remote_l2_reads++;return l2_read.call(this,offset);};
            l2.write=function(offset,value){remote_l2_writes++;return l2_write.call(this,offset,value);};
            cpu.devices.apple_a5_smp.read_pmgr=function(offset){remote_pmgr_reads++;return pmgr_read.call(this,offset);};
            cpu.devices.apple_a5_smp.timer_control[1]=0x5a00;
            const aic_read=cpu.devices.apple_a5_smp.read_aic;
            let remote_counters=0;
            cpu.devices.apple_a5_smp.read_aic=function(offset) {
                if(offset===0x20||offset===0x28)remote_counters++;
                return aic_read.call(this,offset);
            };
            let reads=0,closed=0,available=false;
            const payload=new Uint8Array([0x11,0x22,0x33,0x44,0x55,0x66,0x77,0x88]);
            cpu.devices.backdoor=new BackdoorA32(cpu,name=>{
                assert.equal(name,"parallel-echo");
                return {available:()=>available,write:bytes=>{assert.deepEqual(bytes,payload);available=true;},
                    read:()=>{reads++;available=false;return payload;},close:()=>closed++};
            });
            cpu.write_blob_physical(new Uint8Array(fs.readFileSync(dir+"guest.bin")),0x80010000);
            const table=new Uint32Array(4096);
            table[0x800]=0x80000c0e; // Identity A5 RAM; core 0 has no EL0 VA map.
            table[0x100]=0x80044001;
            cpu.write_blob_physical(new Uint8Array(table.buffer),0x80040000);
            const pages=new Uint32Array(256);
            for(let i=0;i<3;i++)pages[i]=0x8010003e+i*4096;
            pages[4]=0x8010402e; // User-readable, not writable.
            cpu.write_blob_physical(new Uint8Array(pages.buffer),0x80044000);
            cpu.write_blob_physical(new TextEncoder().encode("parallel-echo\0"),0x80100ff8);
            // Keep AP0 busy while AP1 requests devices. Its normal machine
            // budget must still yield immediately for I/O, maintenance and
            // stop requests, with the independent IOP running alongside it.
            cpu.write_blob_physical(new Uint8Array(new Uint32Array([0xe2800001,0xeafffffd]).buffer),0x80008000);
            cpu.write_blob_physical(new Uint8Array(new Uint32Array([
                0xe3a070c7,0xe59f0010,0xe5901000,0xe2811001,0xe5801000,0xeafffff9,0xe320f000,0xc0051000,
            ]).buffer),0x80060000);
            cpu.write_blob_physical(new Uint8Array(new Uint32Array([
                0xe51ff004,symbol(dir+"guest.elf","reset_wake")+0x40000000,
            ]).buffer),0x80000000);
            cpu.boot(0x80008000,0);
            cpu.clock.set_time(0x100000000/24000+100);
            // Every normal scheduling gap exceeds this limit. In parallel
            // mode AP0 must retain time that the worker can already observe.
            cpu.clock.max_host_delta_ms=1;
            await cpu.start_parallel({bytes:wasm,settings:{cpu_type:"arm32",disable_jit:!jit,
                jit_switches:{a64_page:+jit,a64_page_hot:1,a64_page_aarch32:1}},worker_url:await default_worker_url()});
            // Hold consumption while the first short run reaches its DMB.
            // A following shared RAM publication must remain blocked. This
            // catches ordering errors that a later MMIO read would hide.
            const fifo=cpu.parallel.mmio_fifos[1],drain=fifo.drain_mmio;
            let drain_after=0,barrier_checks=0;
            fifo.drain_mmio=function(consume,wake) {
                const read=Atomics.load(this.words,0),write=Atomics.load(this.words,1),at=3+(read>>>0)%64*5;
                if(!drain_after && read!==write && this.words[at+1]===0x103c) drain_after=Date.now()+20;
                if(drain_after && Date.now()<drain_after) {
                    assert.equal(new DataView(cpu.read_blob_physical(0x80050068,4).slice().buffer).getUint32(0,true),0,
                        barrier+" drains posted I/O before publishing to shared RAM");
                    barrier_checks++;
                    return 0;
                }
                return drain.call(this,consume,wake);
            };
            iop.write(4,0x80060000);iop.write(0x34,0);iop.write(0,1);
            assert.ok(iop.running,"the independent IOP remains available with parallel APs");
            vm.run();
            assert.equal(cpu.clock.shared_host_time,true);
            const discarded_before=cpu.clock.discarded_host_ms;
            const end=Date.now()+30000;
            while(ex.core_statistics_get(0,0)===0) {
                if(Date.now()>end) throw Error("Primary did not start");
                await new Promise(r=>setTimeout(r,10));
            }
            const earliest_ticks=cpu.clock.now()*24000;
            assert.ok(ex.a32_release_secondary(1,symbol(dir+"guest.elf","secondary")+0x40000000,0));
            const mailbox=()=>new Uint32Array(cpu.read_blob_physical(0x80050000,112).slice().buffer);
            while(mailbox()[0]!==0x12345678)
            {
                if(cpu.parallel.failure) throw cpu.parallel.failure;
                if(Date.now()>end) throw Error("Secondary timed out: "+JSON.stringify([...mailbox()])+" "+JSON.stringify(cpu.get_diagnostics().parallel));
                await new Promise(r=>setTimeout(r,10));
            }
            const until=async predicate=>{
                while(!predicate()) {
                    if(Date.now()>end) throw Error("A5 power transition timed out: "+JSON.stringify([...mailbox()])+" "+JSON.stringify(cpu.get_diagnostics().cores));
                    await new Promise(r=>setTimeout(r,10));
                }
            };
            const off=()=>cpu.get_diagnostics().cores[1].state==="off";
            await until(off);
            const smp=cpu.devices.apple_a5_smp;
            smp.write_aic(0x50a8,1);smp.write_aic(0x5008,2);
            await until(()=>mailbox()[12]===1);
            assert.equal(mailbox()[11],0xcafebabe,"IPI wakes a real worker from A5 deep idle through its reset alias");
            await until(off);
            smp.write_pmgr(0x1210,2);smp.write_aic(0x5008,2);
            await new Promise(r=>setTimeout(r,30));
            assert.ok(off());assert.equal(mailbox()[12],1,"an explicitly parked core stays off despite an IPI");
            smp.write_pmgr(0x1214,2);smp.write_pmgr(0x1220,2);
            await until(()=>mailbox()[12]===2);
            await until(off);
            cpu.write_blob_physical(new Uint8Array(new Uint32Array([0xe3010234]).buffer),
                symbol(dir+"guest.elf","reset_wake")+0x40000000+4);
            smp.write_aic(0x5008,2);
            await until(()=>mailbox()[12]===3);
            assert.equal(mailbox()[11],0x1234,"host writes retire code compiled only by the secondary");
            await vm.stop();
            assert.deepEqual(display_words,[...Array.from({length:16},(_,i)=>i),...Array.from({length:256},(_,i)=>i)],
                "all CLCD command words arrive once, in order");
            assert.equal(mailbox()[25],272,"a subsequent device read observes the drained FIFO");
            assert.equal(mailbox()[26],1);assert.ok(barrier_checks>0,"the delayed device exercised barrier ordering");
            assert.equal(mailbox()[27],0xfffffffe,"an empty 80 MiB read keeps AGAIN ahead of buffer faults");
            assert.equal(cpu.clock.discarded_host_ms,discarded_before,"one thread cannot discard shared elapsed time");
            assert.deepEqual([...mailbox()].slice(0,9),[0x12345678,1,1,8,0xfffffffd,0xffffffff,8,0xfffffffe,0]);
            assert.equal(mailbox()[10],1,"AIC local register selects the actual worker");
            assert.equal(mailbox()[17],0x5a00,"mutable local AIC state still uses the requesting core");
            const ticks=mailbox()[13]*0x100000000+mailbox()[14];
            assert.equal(mailbox()[13],1);assert.equal(mailbox()[15],1);
            assert.ok(ticks>=earliest_ticks-1000 && ticks<=cpu.clock.now()*24000+1000,
                "24 MHz ticks use the same machine epoch: "+JSON.stringify({ticks,earliest_ticks,latest:cpu.clock.now()*24000}));
            assert.ok(mailbox()[16]>=mailbox()[14],"PMGR and AIC read the same free-running counter");
            assert.equal(remote_counters,0,"immutable clock reads avoid a worker round trip");
            assert.deepEqual([...mailbox()].slice(18,25),[1,1,0x1c900140,0,0x33,0x5a000055,0x410000c4]);
            assert.equal(remote_pmgr_reads,0,"PMGR reads use its shared view after posted side effects finish");
            assert.equal(remote_l2_reads,0);assert.equal(remote_l2_writes,0,"coherent L2 maintenance and configuration need no RPC");
            assert.equal(l2.read(4),0x1c900140,"the primary observes secondary L2 configuration");
            assert.equal(smp.pmgr[0x10c4>>>2],0x33,"the primary processed and folded the secondary PMGR write");
            const l2_buffer=l2.regs.buffer,pmgr_buffer=smp.pmgr.buffer,l2_saved=l2.get_state(),smp_saved=smp.get_state();
            assert.ok(!(l2_saved[0].buffer instanceof SharedArrayBuffer));
            assert.ok(!(smp_saved[1].buffer instanceof SharedArrayBuffer));
            l2.reset();smp.reset();l2.set_state(l2_saved);smp.set_state(smp_saved);
            assert.equal(l2.regs.buffer,l2_buffer);assert.equal(smp.pmgr.buffer,pmgr_buffer);
            assert.equal(l2.read(4),0x1c900140);assert.equal(smp.pmgr[0x10c4>>>2],0x33);
            assert.equal(mailbox()[9],0xffffffff,"EL0 read-only pages cannot receive a response");
            assert.deepEqual(cpu.read_blob_physical(0x80102020,8),payload);
            assert.equal(reads,1,"faulting read did not consume the response");assert.equal(closed,1);
            assert.equal(cpu.devices.backdoor.calls,10,"small direct reads and large-read preflight count one actual call each");
            iop.run(1024);
            ex.a32_iop_select(true);
            try { assert.equal(new DataView(cpu.wasm_memory.buffer,cpu.state_base).getUint32(STATE_OFFSETS.x+7*8,true),0xc8,
                "worker code writes retire the IOP's compiled low-alias code"); }
            finally { ex.a32_iop_select(false); }
            assert.ok(new DataView(cpu.read_blob_physical(0x80051000,4).slice().buffer).getUint32(0,true)>0);
            if(jit)assert.ok(ex.a32_iop_native()>0,"IOP retains its real compiled execution path");
            assert.equal(cpu.get_diagnostics().execution.mode,"parallel");
            console.log(`PASS: ${thumb?"Thumb":"ARM"} ${jit?"JIT":"interpreter"} ${barrier} worker: A5 RAM, EL0 transport, AIC, deep idle/PMGR and independent coherent IOP`);
        }
        finally { await vm.destroy(); }
    }
}
