// A5 AE2 control transport, as observed by AppleA5AE2/EmbeddedIOP on N94.
// The AP supplies firmware and shared 64-byte message rings. System audio
// uses I2S; this implements power/control messages, not the protected AAC DSP.
// Register/ring reference: kazin1898/iPhonEmu, hw/arm/s5l8940_ae2.c (GPL-2.0).
export class AppleAE2
{
    constructor(cpu, signal)
    {
        this.cpu = cpu;
        this.signal = signal;
        this.banks = Array.from({ length: 4 }, () => new Uint32Array(0x1000 / 4));
        this.rx = new Uint32Array(8);
        this.running = false;
        this.config = 0;
        this.pending = 0;
        this.due = 0;
        this.starts = 0;
        this.messages = 0;
        this.unsupported = 0;
        this.sram = cpu.mmio_ram_allocate(0x30000);
        if(this.sram < 0 || !cpu.wm.exports["a64_bus_map_device"](0x34000000, 0, 0x30000, 0, cpu.device_regions[this.sram].backing))
            throw new Error("Cannot map AE2 SRAM");
        [0x341E0000, 0x341E1000, 0x341A0000, 0x341C1000].forEach((base, bank) => cpu.io.register_mmio(base, 0x1000, {
            name: "ae2",
            read: offset => this.read(bank, offset),
            write: (offset, width, value) => this.write(bank, offset, Number(value)),
        }));
        this.reset();
    }

    memory() { return new Uint8Array(this.cpu.wasm_memory.buffer, this.cpu.mmio_ram_backing(this.sram), 0x30000); }
    valid(at, size) { return Number.isSafeInteger(at) && this.cpu.ram_offset(at, size) >= 0; }
    word(at)
    {
        if(!this.valid(at, 4)) return 0;
        const b = this.cpu.read_blob_physical(at, 4);
        return new DataView(b.buffer, b.byteOffset, 4).getUint32(0, true);
    }
    store(at, value)
    {
        const bytes = new Uint8Array(4);
        new DataView(bytes.buffer).setUint32(0, value, true);
        this.cpu.write_blob_physical(bytes, at);
    }
    physical(at)
    {
        return at >= 0xC0000000 && at < 0xE0000000 ? at - 0x40000000 : at;
    }

    read(bank, offset)
    {
        if(bank === 1 && offset === 0x24) return this.pending;
        const value = this.banks[bank][offset >>> 2];
        return bank === 2 && offset === 0 ? value & ~0x10000 : value;
    }
    write(bank, offset, value)
    {
        value >>>= 0;
        this.banks[bank][offset >>> 2] = value;
        if(bank === 0 && offset === 4)
        {
            this.running = false;
            if(value & 1) this.start();
        }
        if(bank === 1 && offset === 0x20 && value & 0x10) this.doorbell();
        if(bank === 1 && offset === 0x24)
        {
            this.pending &= ~value;
            this.signal(!!this.pending);
        }
    }
    start()
    {
        const base = this.banks[0][2];
        if(!this.valid(base, 0x320)) return;
        const begin = this.word(base + 0x318), end = this.word(base + 0x31C);
        if(begin < end && end <= 0x100000 && this.valid(base + begin, end - begin))
            this.cpu.write_blob_physical(new Uint8Array(end - begin), base + begin);
        this.config = 0;
        for(let off = 0; off < 0x100000 && this.valid(base + off, 0x50); off += 4)
            if(this.word(base + off) === 0x636E6667) { this.config = base + off; break; }
        this.running = !!this.config;
        if(this.running) this.starts++;
        // EmbeddedIOP retains its next ring slot across an audio idle/wake.
    }
    doorbell()
    {
        if(!this.running) return;
        let served = 0;
        for(let endpoint = 0; endpoint < 8; endpoint++)
        {
            if(endpoint === 1) continue; // unsolicited coprocessor -> AP messages
            const ring = this.physical(this.word(this.config + 0x10 + endpoint * 8));
            const count = this.word(this.config + 0x14 + endpoint * 8);
            if(!count || count > 1024 || !this.valid(ring, count * 64)) continue;
            const pending = n => { const word = this.word(ring + n * 64); return !(word & 1) && !!(word & ~3); };
            this.rx[endpoint] %= count;
            if(!pending(this.rx[endpoint]))
                for(let n = 1; n < count; n++)
                {
                    const at = (this.rx[endpoint] + n) % count;
                    if(pending(at)) { this.rx[endpoint] = at; break; }
                }
            for(let n = 0; n < count && pending(this.rx[endpoint]); n++)
            {
                const slot = ring + this.rx[endpoint] * 64, entry = this.word(slot), item = this.physical((entry & ~3) >>> 0);
                if(!this.valid(item, 8)) break;
                const op = this.word(item);
                const control = endpoint === 0 && [0x6E6F7020, 0x736C6570, 0x7273756D, 0x73706E64, 0x7474696E].includes(op);
                this.store(item + 4, control ? 0 : 1);
                if(!control) this.unsupported++;
                if(control && op === 0x736C6570) this.running = false;
                this.store(slot, entry | 1);
                this.rx[endpoint] = (this.rx[endpoint] + 1) % count;
                this.messages++; served++;
            }
        }
        if(served) this.due = this.cpu.clock.now() + 0.1;
    }
    timer(now)
    {
        if(this.due && now >= this.due)
        {
            this.due = 0;
            this.pending |= 0x10;
            this.signal(true);
        }
        return this.due ? Math.max(0, this.due - now) : 100;
    }
    reset()
    {
        for(const bank of this.banks) bank.fill(0);
        this.rx.fill(0); this.memory().fill(0);
        this.running = false; this.config = this.pending = this.due = 0;
        this.starts = this.messages = this.unsupported = 0;
        this.signal(false);
    }
    get_state()
    {
        return [this.banks.map(b => b.slice()), this.rx.slice(), this.memory().slice(), this.running,
            this.config, this.pending, this.due, this.starts, this.messages, this.unsupported];
    }
    set_state(state)
    {
        this.reset();
        state[0].forEach((b, n) => this.banks[n].set(b)); this.rx.set(state[1]); this.memory().set(state[2]);
        [this.running, this.config, this.pending, this.due, this.starts, this.messages, this.unsupported] = state.slice(3);
        this.signal(!!this.pending);
    }
}
