// ARM DDI 0246C. The emulator's shared backing RAM is coherent, so L2
// maintenance completes synchronously and has no dirty lines to flush.
export class ApplePL310
{
    constructor(cpu, base)
    {
        this.regs = new Uint32Array(0x1000 / 4);
        this.reset();
        cpu.io.register_mmio(base, 0x1000, { name: "pl310", read: offset => this.read(offset),
            write: (offset, width, value) => { if(width === 4) this.write(offset, Number(value)); } });
    }

    reset()
    {
        this.regs.fill(0);
        this.regs[0x104 >>> 2] = 0x02020000;
    }

    read(offset)
    {
        if(offset === 0) return 0x410000C4;
        if(offset === 4)
        {
            const aux = Atomics.load(this.regs, 0x104 >>> 2), way = aux >>> 17 & 7, assoc = aux >>> 16 & 1;
            return 0x1C000000 | assoc << 23 | way << 20 | way << 8 | assoc << 6;
        }
        return Atomics.load(this.regs, offset >>> 2);
    }

    write(offset, value)
    {
        if(offset < 0x100 || offset >= 0x700 && offset < 0x800) return;
        Atomics.store(this.regs, offset >>> 2, offset === 0x100 ? value & 1 : value);
    }

    share_regs()
    {
        if(!(this.regs.buffer instanceof SharedArrayBuffer))
        {
            const shared = new Uint32Array(new SharedArrayBuffer(this.regs.byteLength));
            shared.set(this.regs);this.regs = shared;
        }
        return this.regs.buffer;
    }

    static shared_view(buffer)
    {
        const view = Object.create(ApplePL310.prototype);
        view.regs = new Uint32Array(buffer);
        return view;
    }

    get_state() { return [this.regs.slice()]; }
    set_state(state) { this.regs.set(state[0]); }
}
