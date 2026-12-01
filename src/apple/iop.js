// The Apple IOP starts the bundled firmware at local address zero using
// the DRAM window programmed by the application processor.
import { AppleVIC } from "./vic.js";

export class AppleIOP
{
    constructor(cpu, a5 = false)
    {
        this.cpu = cpu;
        this.a5 = a5;
        this.in_slice = false;
        this.polling = null;
        this.core = cpu.wm.exports;
        this.regs = new Uint32Array(0x1000 / 4);
        this.irq = false;
        this.fiq = false;
        this.pending_reset = false;
        this.running = false;
        this.vic = a5 ? null : new AppleVIC(cpu, 0xBF300000, (irq, fiq) => this.set_interrupts(irq, fiq));
        cpu.io.register_mmio(a5 ? 0x3F300000 : 0x86300000, 0x1000, {
            name: a5 ? "a5-iop" : "arm7m",
            read: offset => this.regs[offset >>> 2],
            write: (offset, width, value) => this.write(offset, Number(value)),
        });
        this.reset();
    }

    reset()
    {
        this.regs.fill(0);
        if(!this.a5) this.regs[0x100 >>> 2] = 2;
        this.irq = this.fiq = false;
        this.running = false;
        this.pending_reset = false;
        this.in_slice = false;
        this.polling = null;
        this.vic?.reset();
        this.core["a32_iop_remap"](0, 0);
    }

    write(offset, value)
    {
        if(this.a5 && offset === 0)
        {
            this.running = !!(value & 1) && this.remap(true);
            this.pending_reset = this.running;
            if(!this.running) this.remap(false);
        }
        if(!this.a5 && offset === 0x100)
        {
            if(value & 0x10) { this.running = false; value = 2; }
            else if(value & 1)
            {
                this.running = this.core["a32_iop_remap"](this.regs[0x110 >>> 2], this.regs[0x114 >>> 2]) &&
                    !!this.regs[0x114 >>> 2];
                this.pending_reset = this.running;
                value = this.running ? 1 : 2;
            }
        }
        this.regs[offset >>> 2] = value;
    }

    remap(running)
    {
        // The A5 control and firmware base registers are at +0 and +4.
        // Its window control at +0x34 includes the low-page address mask.
        const base = this.regs[this.a5 ? 1 : 0x110 >>> 2];
        const size = this.a5 ? ((this.regs[0x34 >>> 2] & 0x1FF) + 1) * 4096 : this.regs[0x114 >>> 2];
        return this.core["a32_iop_remap"](base, running ? size : 0);
    }

    set_interrupts(irq, fiq)
    {
        const wake = irq && !this.irq || fiq && !this.fiq;
        this.irq = irq;
        this.fiq = fiq;
        this.core["a32_set_iop_interrupt_lines"]?.(irq, fiq);
        if(wake) this.cpu.stop_idling?.();
    }

    // The NAND firmware polls the sequencer with interrupts masked. While
    // its host read is pending, give the event loop a chance to deliver
    // bytes instead of interpreting thousands of identical status reads.
    wait_for_io(pending)
    {
        if(this.in_slice) this.polling = pending;
    }

    run(quantum = 4096)
    {
        if(!this.running) return false;
        if(this.pending_reset)
        {
            this.core["a32_iop_reset"]();
            this.pending_reset = false;
        }
        const budget = this.polling?.size ? 32 : quantum;
        this.polling = null;
        this.in_slice = true;
        try
        {
            const busy = this.core["a32_iop_slice"](budget, this.irq, this.fiq);
            return !!busy && !this.polling?.size;
        }
        finally { this.in_slice = false; }
    }

    get_state()
    {
        let registers = null;
        if(this.running && !this.pending_reset)
        {
            this.core["a32_iop_select"](true);
            try { registers = this.cpu.save_core_state(); }
            finally { this.core["a32_iop_select"](false); }
        }
        return [this.regs.slice(), this.running, this.pending_reset, this.vic?.get_state() ?? null, registers];
    }

    wake_pending()
    {
        return this.running && (this.pending_reset ||
            (this.core["a32_iop_wake_pending"]?.(this.irq, this.fiq) ?? (this.irq || this.fiq)));
    }

    set_state(state)
    {
        this.polling = null;
        this.regs.set(state[0]);
        this.running = state[1];
        this.pending_reset = state[2];
        this.vic?.set_state(state[3]);
        if(!this.remap(this.running)) throw new Error("invalid IOP window in snapshot");
        if(state[4])
        {
            this.core["a32_iop_select"](true);
            try { this.cpu.load_core_state(state[4]); }
            finally { this.core["a32_iop_select"](false); }
        }
    }
}
