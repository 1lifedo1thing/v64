// A vCPU worker of the ARM core (docs/plan/arm64-virt-android16-plan.md P8.2;
// the x86 one is src/parallel/vcpu.js): one core of a virt machine whose
// core 0 and devices run on another thread (src/parallel/machine.js).
//
// The worker relocates its own instance of v86-arm64-parallel.wasm into the
// shared memory and attaches it to the machine: guest RAM, the GIC, PSCI's
// power states, the exclusive monitor and the machine's map are the
// machine's (src/rust/aarch64/isa_hooks.rs); the core's state block, TLB, page
// tier and Rust heap are this instance's. The core is off until PSCI CPU_ON
// (another core's call) turns it on; device register accesses go to the
// machine through the control block while the worker waits. Its loop never
// returns to the event loop: generated code is compiled synchronously and
// all coordination goes through shared memory.

import { A64CPU } from "../arm/cpu.js";
import { MachineClock } from "../machine_clock.js";
import { WASM_TABLE_OFFSET, WASM_TABLE_SIZE } from "../const.js";
import { relocate } from "./relocate.js";
import { ExtendedStore } from "../extended_memory.js";
import * as C from "./control.js";
import { set_jit_switches } from "../jit_switches.js";
import { BACKDOOR, BACKDOOR_ERROR, BACKDOOR_NOT_HANDLED } from "../arm/backdoor_a32.js";
import { ApplePL310 } from "../apple/pl310.js";
import { PostedFIFO } from "./posted_fifo.js";

/**
 * @param {Object} init from ParallelMachine.start
 * @param {function(Object)} post message to the machine
 * @param {{exports: Object}} handle receives the instance's exports (for the failure path)
 */
export async function run_vcpu_arm(init, post, handle)
{
    const core = init.core;
    const memory = init.memory;
    const ctrl = new Int32Array(init.control);
    const clock_offset = new Float64Array(init.control, C.CONTROL_WORDS * 4 + 8 * C.SLOT_CLOCK_OFFSET, 1);
    const word = w => C.core_word(core, w);
    const table = new WebAssembly.Table({ "element": "anyfunc", "initial": WASM_TABLE_SIZE + WASM_TABLE_OFFSET });

    let cpu = null, exports = null;
    const extended = init.extended ? new ExtendedStore(init.extended["pages"], init.extended["chunks"], init.extended["touched"]) : null;
    const host_now = () => performance.timeOrigin + performance.now();
    const now = () => host_now() - clock_offset[0];
    const a5 = init["a5_counters"];
    const pmgr = a5?.["pmgr_regs"] ? new Uint32Array(a5["pmgr_regs"]) : null;
    const pl310 = a5?.["pl310_regs"] ? ApplePL310.shared_view(a5["pl310_regs"]) : null;
    const mmio_fifo = a5?.["mmio_fifo"] ? new PostedFIFO(a5["mmio_fifo"]) : null;
    const shutdown = () => !!Atomics.load(ctrl, C.SHUTDOWN);
    const wake_machine = () => {
        Atomics.add(ctrl, C.DOORBELL, 1);
        Atomics.notify(ctrl, C.DOORBELL);
        exports["parallel_kick"](0);
    };

    // A posted request (an MMIO write) not waited for yet: the next request,
    // and a park, wait for it first, so this core's device accesses stay in
    // order and a stopped machine has done them all
    let posted = false;
    function settle_posted()
    {
        if(!posted) return;
        posted = false;
        while(Atomics.load(ctrl, word(C.IO_STATE)) === C.IO_REQUEST)
        {
            Atomics.wait(ctrl, word(C.IO_STATE), C.IO_REQUEST, 1000);
            if(Atomics.load(ctrl, C.SHUTDOWN)) throw new Error("machine shut down during I/O");
        }
        Atomics.store(ctrl, word(C.IO_STATE), C.IO_IDLE);
    }
    function settle()
    {
        settle_posted();
        mmio_fifo?.flush(shutdown);
        exports["a64_set_posted_io"](false);
    }
    // a request the machine performs on the devices' thread: the result's low
    // 32 bits (IO_RESULT_HI the high); `post`: the result is not needed, the
    // core goes on (MMIO writes are posted, as PCIe's)
    function request(op, addr, v0 = 0, v1 = 0, v2 = 0, v3 = 0, post = false)
    {
        settle();
        ctrl[word(C.IO_OP)] = op;
        ctrl[word(C.IO_ADDR)] = addr;
        ctrl[word(C.IO_V0)] = v0;
        ctrl[word(C.IO_V1)] = v1;
        ctrl[word(C.IO_V2)] = v2;
        ctrl[word(C.IO_V3)] = v3;
        Atomics.store(ctrl, word(C.IO_STATE), C.IO_REQUEST);
        Atomics.add(ctrl, C.DOORBELL, 1);
        Atomics.notify(ctrl, C.DOORBELL);
        // the machine's core leaves its slice to serve it
        exports["parallel_kick"](0);
        if(post)
        {
            posted = true;
            exports["a64_set_posted_io"](true);
            return 0;
        }
        while(Atomics.load(ctrl, word(C.IO_STATE)) === C.IO_REQUEST)
        {
            Atomics.wait(ctrl, word(C.IO_STATE), C.IO_REQUEST, 1000);
            if(Atomics.load(ctrl, C.SHUTDOWN)) throw new Error("machine shut down during I/O");
        }
        const result = ctrl[word(C.IO_RESULT)];
        Atomics.store(ctrl, word(C.IO_STATE), C.IO_IDLE);
        return result;
    }
    const halves = value => {
        const v = BigInt.asUintN(64, BigInt(value));
        return [Number(v & 0xFFFFFFFFn) | 0, Number(v >> 32n) | 0];
    };
    // Keep translation on this core: another core can have different page
    // tables and permissions for the same user address. Only the checked
    // physical page bases cross the synchronous device request.
    let backdoor_pages = 0;
    const backdoor = (r0, r1, r2, r3) => {
        if(!init["a32_backdoor"]) return BACKDOOR_NOT_HANDLED;
        const command = r0 & 0xFFFF, length = r2 >>> 0, address = r1 >>> 0;
        const maximum = 80 << 20;
        if(length > maximum) return BACKDOOR_ERROR.INVALID;
        if(command === BACKDOOR.READ && (address & 4095) + length > 4096)
        {
            // Poll without walking a large pixel buffer while the GPU reply
            // is pending. The actual read checks readiness again before it
            // consumes bytes, as on the machine core. A single-page reply
            // is cheap to translate and needs only that actual read, avoiding
            // a second cross-thread round trip for small GLES results.
            const ready = request(C.OP_A32_BACKDOOR_READ_READY, r3, r2);
            if(ready !== 0) return ready;
        }
        if(command === BACKDOOR.OPEN || command === BACKDOOR.WRITE || command === BACKDOOR.READ)
        {
            if(command === BACKDOOR.OPEN && (!length || length > 256)) return BACKDOOR_ERROR.INVALID;
            if(!backdoor_pages) backdoor_pages = exports["v86_malloc"]((maximum / 4096 + 1) * 4);
            // malloc can grow shared memory; obtain the view afterwards.
            const pages = new Uint32Array(memory.buffer, backdoor_pages, Math.ceil(((address & 4095) + length) / 4096));
            for(let at=address, i=0; at<address+length; i++)
            {
                const physical = at < 0x100000000 ? exports["a32_backdoor_translate"](at, command === BACKDOOR.READ) : -1;
                // The service still checks connection/availability first. An
                // empty read must return AGAIN even with an unmapped buffer.
                if(physical < 0) { pages.fill(0xFFFFFFFF, i); break; }
                pages[i] = physical - (at & 4095);
                at += Math.min(address+length-at, 4096-(at & 4095));
            }
        }
        return request(C.OP_A32_BACKDOOR, r0, r1, r2, r3, backdoor_pages);
    };

    const env = {
        "memory": memory,
        "__indirect_function_table": table,
        // The same epoch as AP0 and the local A5 counter fast path. A private
        // clock must not start at zero or discard a long host scheduling gap.
        "microtick": now,
        // a device register of the virt machine (src/virt/io.js), on the machine's thread
        "a64_mmio_read": (owner, offset, width) => {
            const address = Number(offset);
            if(width === 4 && address >= 0 && !(address & 3))
            {
                if(pl310 && owner === a5["pl310"] && address < 0x1000)
                {
                    settle();
                    return BigInt(pl310.read(address) >>> 0);
                }
                if(pmgr && owner === a5["pmgr"] && address < 0x7000 && address !== 0x3020)
                {
                    // Power/reset writes stay on the machine. Complete this
                    // core's preceding posted write before reading its result.
                    settle();
                    return BigInt(Atomics.load(pmgr, address >>> 2));
                }
            }
            if(a5 && width === 4 &&
                (owner === a5["aic"] && (offset === 0x20n || offset === 0x28n || offset === 0x2000n) ||
                 owner === a5["pmgr"] && offset === 0x3020n))
            {
                // These registers are read-only. Use the shared machine
                // epoch, not this worker's initially zero-based clock.
                // A pending posted device write still completes first.
                settle();
                if(owner === a5["aic"] && offset === 0x2000n) return BigInt(core);
                const ticks = Math.floor(Math.max(0, now()) * 24000);
                return BigInt((owner === a5["aic"] && offset === 0x28n ? Math.floor(ticks / 0x100000000) : ticks) >>> 0);
            }
            const [low, high] = halves(offset);
            const result = request(C.OP_A64_MMIO_READ, owner | width << 24, low, high);
            return BigInt(result >>> 0) | BigInt(ctrl[word(C.IO_RESULT_HI)] >>> 0) << 32n;
        },
        "a64_mmio_write": (owner, offset, width, value) => {
            const address = Number(offset);
            if(pl310 && width === 4 && owner === a5["pl310"] && address >= 0 && address < 0x1000 && !(address & 3))
            {
                // Coherent shared RAM makes maintenance the same synchronous
                // no-op as on AP0. Configuration uses the same atomic view.
                settle();
                pl310.write(address, Number(BigInt.asUintN(32, BigInt(value))));
                return;
            }
            const [low, high] = halves(offset);
            const [value_low, value_high] = halves(value);
            if(mmio_fifo)
            {
                settle_posted();
                exports["a64_set_posted_io"](true);
                mmio_fifo.post_mmio(owner | width << 24, low, high, value_low, value_high, wake_machine, shutdown);
            }
            else request(C.OP_A64_MMIO_WRITE, owner | width << 24, low, high, value_low, value_high, true);
        },
        "jit_publish": (client, id, slot, pointer, length) => cpu.jit_publish(client, id, slot, pointer, length),
        "a64_io_fence": settle,
        "jit_clear_func": index => cpu.jit_clear_func(index),
        "a32_backdoor": backdoor,
        "parallel_notify": address => { Atomics.notify(new Int32Array(memory.buffer), address >>> 2); },
        // the machine's extended RAM store (src/extended_memory.js)
        "extended_load": (page, pointer) => { extended.load(page, memory, pointer); },
        "extended_store": (page, pointer) => { extended.store(page, memory, pointer); },
        "console_log_from_wasm": (offset, length) => {
            const bytes = new Uint8Array(memory.buffer, offset >>> 0, length >>> 0).slice();
            console.error("[vCPU " + core + "] " + new TextDecoder().decode(bytes));
        },
    };

    const { instance } = await WebAssembly.instantiate(relocate(new Uint8Array(init.bytes), init.base, core), { "env": env });
    exports = handle.exports = instance.exports;
    exports["rust_init"]();
    exports["parallel_attach"](init.base, core);

    cpu = new A64CPU({ send() {}, register() {}, pair: null }, { exports, wasm_table: table }, () => {});
    cpu.clock = new MachineClock({ now });
    cpu.clock.shared_host_time = true;
    cpu.clock.set_time(now());
    // no event loop in this worker: install generated code synchronously
    cpu.ir_sync_publication = true;
    const settings = init.settings;
    // the machine's JIT switches (src/browser/starter.js)
    set_jit_switches(exports, memory, settings["jit_switches"], "jit_switches (from the machine)");
    exports["parallel_set_active"](true);
    exports["parallel_idle"](true);

    ctrl[word(C.STATE_BASE)] = cpu.state_base;
    Atomics.store(ctrl, word(C.STATUS), C.STATUS_WAIT_SIPI);
    post({ "type": "ready", "core": core, "state_base": cpu.state_base });

    const publish_counters = () => {
        const retired = exports["core_statistics_get"](core, 0);
        ctrl[word(C.STEPS)] = retired % 0x100000000 | 0;
        ctrl[word(C.STEPS_HI)] = Math.floor(retired / 0x100000000) | 0;
        // (the instructions its page tier retired, cumulative while no reset clears them; installations given up)
        ctrl[word(C.JIT_ENTRIES)] = exports["jit_stat"](1, 2) % 0x100000000 | 0;
        ctrl[word(C.REFUSED)] = exports["parallel_code_stat"](0);
        // (diagnostics: TLB maintenance posted, unsatisfied ACK polls, entries taken; runs a kick ended)
        for(let i = 0; i < 3; i++) ctrl[word(C.RING_STATS + i)] = exports["a64_tlb_ring_stat"](i);
        ctrl[word(C.KICKED)] = exports["a64_kicked"]();
        ctrl[word(C.DSB_WAIT_US)] = Math.round(exports["a64_dsb_wait_stat"](0) * 1000);
        ctrl[word(C.DSB_WAIT_INTERVALS)] = exports["a64_dsb_wait_stat"](1);
        ctrl[word(C.DSB_WAIT_MAX_US)] = Math.round(exports["a64_dsb_wait_stat"](2) * 1000);
    };

    // a safe point: the machine stops every core for a snapshot, a reset or a pause
    function park(epoch)
    {
        settle();
        publish_counters();
        Atomics.store(ctrl, word(C.STATUS), C.STATUS_PARKED);
        exports["parallel_idle"](true);
        Atomics.store(ctrl, word(C.ACK), epoch);
        Atomics.add(ctrl, C.DOORBELL, 1);
        Atomics.notify(ctrl, C.DOORBELL);
        for(;;)
        {
            const resumed = Atomics.load(ctrl, C.RESUME);
            if(resumed >= epoch || Atomics.load(ctrl, C.SHUTDOWN)) break;
            Atomics.wait(ctrl, C.RESUME, resumed, 1000);
        }
        if(Atomics.load(ctrl, C.SHUTDOWN)) return;
        // (the machine's clock as resume() synchronized it: after a restore
        // into a new machine this core's own clock, which only goes on by
        // at most a second per reading, would stay behind it for good)
        cpu.clock.set_time(now());
        const command = Atomics.load(ctrl, C.COMMAND);
        if(command === C.COMMAND_RESET || command === C.COMMAND_RELOAD)
        {
            // (a reset: the core is off until CPU_ON again, a64_boot set that;
            // a restore: the machine wrote this core's state block)
            exports["jit_clear_cache_js"]();
            exports["a64_worker_restored"]();
        }
        exports["parallel_sync"]();
        exports["parallel_idle"](false);
    }

    const wake = new Int32Array(memory.buffer);
    const wake_index = exports["parallel_wake_addr"](core) >>> 2;
    const quantum = settings.cpu_quantum || 20000;
    // test hook (tests/parallel/lifecycle.mjs): this core fails after some slices
    const fault = settings["parallel_fault"];
    const faulty = fault && fault["core"] === core;
    let acked = Atomics.load(ctrl, C.STOP);

    for(;;)
    {
        if(Atomics.load(ctrl, C.SHUTDOWN)) break;
        const stop = Atomics.load(ctrl, C.STOP);
        if(stop !== acked)
        {
            park(stop);
            acked = stop;
            continue;
        }
        const seen = Atomics.load(wake, wake_index);
        // (its code writes, publications and TLB maintenance first, then up to `quantum` instructions)
        const ms = exports["a64_worker_slice"](quantum);
        ctrl[word(C.SLICES)]++;
        if((ctrl[word(C.SLICES)] & 63) === 0) publish_counters();
        Atomics.store(ctrl, word(C.RUNNING), ms >= 0 ? 1 : 0);
        if(faulty && ctrl[word(C.SLICES)] >= fault["after_slices"])
        {
            if(fault["kind"] === "trap") exports["parallel_test_fault"]();
            if(fault["kind"] === "exit") typeof process !== "undefined" ? process.exit(3) : globalThis.close();
            throw new Error("injected fault");
        }
        if(ms !== 0)
        {
            // off (until CPU_ON), or waiting (WFI, WFE) until its timers or a kick
            Atomics.store(ctrl, word(C.STATUS), ms < 0 ? C.STATUS_WAIT_SIPI : C.STATUS_HALTED);
            ctrl[word(C.WAITS)]++;
            exports["parallel_idle"](true);
            Atomics.wait(wake, wake_index, seen, ms < 0 ? 100 : Math.min(ms, 50));
            exports["parallel_idle"](false);
        }
        Atomics.store(ctrl, word(C.STATUS), C.STATUS_RUNNING);
    }
    Atomics.store(ctrl, word(C.STATUS), C.STATUS_EXITED);
    post({ "type": "exited", "core": core });
}
