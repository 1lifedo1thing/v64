// S5L8940X PMGR core release and AIC v1 IPI / timer paths. The N94 device
// tree describes the same hooks as the A5 hardware notes in iphone4s-plan.md.
export const A5_PMGR = 0x3F100000;
export const A5_AIC = 0x3F200000;
const TIMER_KHZ = 24000;
const IOP_TARGET = 2;
const OTHER_IPI = 1, SELF_IPI = 2;
const IRQ_COUNT = 192;

// The event number is 1 or 2. The mask and acknowledge registers put
// the self IPI at bit 31, as does IPI send.
const ipi_bits = value => value & 1 | (value >>> 30 & 2);

export class A5Smp {
    constructor(cpu, iop = null)
    {
        this.cpu = cpu;
        this.core = cpu.wm.exports;
        this.iop = iop;
        this.target_count = iop ? 3 : 2;
        this.iop_nmi = false;
        this.pmgr = new Uint32Array(0x7000 / 4);
        this.targets = new Uint32Array(IRQ_COUNT);
        this.mask = new Uint32Array(IRQ_COUNT / 32 + 1);
        this.lines = new Uint32Array(this.mask.length);
        this.software = new Uint32Array(this.mask.length);
        this.config = 1;
        this.ipi = [0, 0, 0];
        this.ipi_mask = [3, 3, 3];
        this.timer_control = [0, 0, 0];
        this.timer_deadline = [-1, -1, -1];
        this.timer_pending = [false, false, false];
        this.reset();
        cpu.io.register_mmio(A5_PMGR, 0x7000, { name: "a5-pmgr", read: offset => this.read_pmgr(offset),
            write: (offset, width, value) => { if(width === 4) this.write_pmgr(offset, Number(value)); } });
        cpu.io.register_mmio(A5_AIC, 0x10000, { name: "aic1", read: offset => this.read_aic(offset),
            write: (offset, width, value) => { if(width === 4) this.write_aic(offset, Number(value)); } });
    }

    reset()
    {
        this.pmgr.fill(0);
        // The kernel handoff uses an enabled distributor with masked lines.
        this.config = 1;
        this.targets.fill(1);
        this.mask.fill(0xFFFFFFFF);
        this.lines.fill(0);
        this.software.fill(0);
        this.ipi.fill(0);
        this.ipi_mask.fill(3);
        this.timer_control.fill(0);
        this.timer_deadline.fill(-1);
        this.timer_pending.fill(false);
        this.iop_nmi = false;
        this.update();
    }

    ticks() { return Math.floor(this.cpu.clock.now() * TIMER_KHZ); }

    share_pmgr()
    {
        if(!(this.pmgr.buffer instanceof SharedArrayBuffer))
        {
            const shared = new Uint32Array(new SharedArrayBuffer(this.pmgr.byteLength));
            shared.set(this.pmgr);this.pmgr = shared;
        }
        return this.pmgr.buffer;
    }

    read_pmgr(offset)
    {
        if(offset === 0x3020) return this.ticks() >>> 0;
        return this.pmgr[offset >>> 2];
    }

    write_pmgr(offset, value)
    {
        if(offset >= 0x1004 && offset < 0x1210) value = value & ~0xF0 | (value & 15) << 4;
        Atomics.store(this.pmgr, offset >>> 2, value);
        if(offset === 0x1210 && value & 2) this.core["a32_power_off_secondary"](1);
        if(offset === 0x1220 && (value & this.pmgr[0x1214 >>> 2] & 2)) this.core["a32_release_secondary"](1, 0, 0);
    }

    cpu_register(offset)
    {
        if(offset >= 0x2000 && offset < 0x2080)
        {
            const core = this.cpu.io_core >= 0 ? this.cpu.io_core : this.core["a64_current_core"]();
            return [core < 2 ? core : IOP_TARGET, offset - 0x2000];
        }
        if(offset >= 0x5000 && offset < 0x5000 + this.target_count * 0x80) return [(offset - 0x5000) >>> 7, offset & 0x7F];
        return [-1, 0];
    }

    event(core, take = false)
    {
        if(core === IOP_TARGET)
        {
            if(this.iop_nmi) return 0x70004;
            if(this.timer_pending[core]) return 0x70001;
        }
        const ipi = this.ipi[core] & ~this.ipi_mask[core];
        if(ipi)
        {
            const active = ipi & -ipi;
            if(take) this.ipi_mask[core] |= active;
            return 0x40000 | active;
        }
        if(!(this.config & 1)) return 0;
        for(let word = 0; word < this.lines.length; word++)
        {
            let pending = (this.lines[word] | this.software[word]) & ~this.mask[word];
            while(pending)
            {
                const bit = pending & -pending, irq = word * 32 + 31 - Math.clz32(bit);
                if(this.targets[irq] & 1 << core)
                {
                    if(take) this.mask[word] |= bit;
                    return 0x10000 | irq;
                }
                pending &= ~bit;
            }
        }
        return 0;
    }

    read_aic(offset)
    {
        if(offset === 4) return ((this.target_count - 1) << 16) | IRQ_COUNT;
        if(offset === 0x10) return this.config;
        if(offset === 0x20) return this.ticks() >>> 0;
        if(offset === 0x28) return Math.floor(this.ticks() / 0x100000000);
        if(offset >= 0x3000 && offset < 0x3000 + IRQ_COUNT * 4) return this.targets[(offset - 0x3000) >>> 2];
        const [core, reg] = this.cpu_register(offset);
        if(core < 0) return 0;
        if(reg === 0) return core;
        if(reg === 4)
        {
            const event = this.event(core, true);
            this.update();
            return event;
        }
        if(reg === 0x10) return this.timer_control[core];
        if(reg === 0x14) return Math.max(0, this.timer_deadline[core] - this.ticks());
        if(reg === 0x18) return Number(this.timer_pending[core]);
        return 0;
    }

    write_aic(offset, value)
    {
        if(offset === 0x10) this.config = value >>> 0;
        if(offset >= 0x3000 && offset < 0x3000 + IRQ_COUNT * 4)
            this.targets[(offset - 0x3000) >>> 2] = value & ((1 << this.target_count) - 1);
        for(const [base, words, set] of [[0x4000, this.software, true], [0x4080, this.software, false],
            [0x4100, this.mask, true], [0x4180, this.mask, false]])
        {
            if(offset < base || offset >= base + words.length * 4) continue;
            const word = (offset - base) >>> 2;
            words[word] = set ? words[word] | value : words[word] & ~value;
            break;
        }
        const [core, reg] = this.cpu_register(offset);
        if(core >= 0)
        {
            if(reg === 8)
            {
                if(value >>> 31) this.ipi[core] |= SELF_IPI;
                for(let target = 0; target < this.target_count; target++)
                    if(target !== core && value & (1 << target)) this.ipi[target] |= OTHER_IPI;
            }
            if(reg === 0xC) this.ipi[core] &= ~ipi_bits(value);
            if(reg === 0x10) this.timer_control[core] = value;
            if(reg === 0x14) this.timer_deadline[core] = this.ticks() + (value >>> 0);
            if(reg === 0x18 && value & 1) this.timer_pending[core] = false;
            if(core === IOP_TARGET && reg === 0x1C && (value & 1)) this.iop_nmi = true;
            if(core === IOP_TARGET && reg === 0x20 && (value & 1)) this.iop_nmi = false;
            if(reg === 0x24) this.ipi_mask[core] |= ipi_bits(value);
            if(reg === 0x28) this.ipi_mask[core] &= ~ipi_bits(value);
        }
        this.update();
    }

    update()
    {
        // N94 XNU acknowledges its decrementer in the FIQ vector. The IRQ
        // vector delegates to the platform interrupt controller driver.
        for(let core = 0; core < 2; core++) this.core["a32_set_core_interrupt_lines"](core, this.event(core) !== 0, this.timer_pending[core]);
        if(this.iop)
        {
            const event = this.event(IOP_TARGET);
            this.iop.set_interrupts(event !== 0 && event < 0x70000, event >= 0x70000);
        }
    }

    set_line(irq, asserted)
    {
        if(irq < 0 || irq >= IRQ_COUNT) return;
        const word = irq >>> 5, bit = 1 << (irq & 31);
        this.lines[word] = asserted ? this.lines[word] | bit : this.lines[word] & ~bit;
        this.update();
    }

    timer()
    {
        const now = this.ticks();
        let next = 100;
        for(let core = 0; core < this.target_count; core++)
        {
            if(!(this.timer_control[core] & 1) || this.timer_deadline[core] === -1) continue;
            const left = this.timer_deadline[core] - now;
            if(left > 0) next = Math.min(next, left / TIMER_KHZ);
            else
            {
                this.timer_deadline[core] = -1;
                this.timer_pending[core] = true;
            }
        }
        this.update();
        return next;
    }

    get_state()
    {
        return [this.config, ...[this.pmgr, this.targets, this.mask, this.lines, this.software,
            this.ipi, this.ipi_mask, this.timer_control, this.timer_deadline, this.timer_pending].map(value => value.slice()), this.iop_nmi];
    }

    set_state(state)
    {
        this.config = state[0];
        this.pmgr.set(state[1]); this.targets.set(state[2]); this.mask.set(state[3]); this.lines.set(state[4]); this.software.set(state[5]);
        for(const [i, target] of [this.ipi, this.ipi_mask, this.timer_control, this.timer_deadline, this.timer_pending].entries())
            state[6 + i].forEach((value, index) => { target[index] = value; });
        this.iop_nmi = !!state[11];
    }
}
