// A4 SDHCI 2.0 at 0x80000000. The original ARM7 IOP firmware drives
// commands and CDMA; the AP receives the separate card interrupt.
// Register reference: iDroid-Project/openiBoot, plat-a4/includes/hardware/sdio.h.
import { BCMWLANControl } from "./bcm_wlan.js";

export const N90_WLAN_MAC = Uint8Array.of(0x52, 0x54, 0, 0x86, 0x90, 1);
const BASE = 0x80000000, DATA = BASE + 0x20;
const CORE = 0x18011000, PAGE = 4096, MAX_PAGES = 512;

export class BCM4329
{
    constructor(signal)
    {
        this.signal = signal;
        /** @type {!Uint8Array} */ this.registers;
        /** @type {!Uint8Array} */ this.function1;
        /** @type {!Map<number, !Uint8Array>} */ this.pages;
        /** @type {number} */ this.window;
        /** @type {boolean} */ this.running;
        /** @type {number} */ this.firmware_bytes;
        /** @type {number} */ this.interrupts;
        /** @type {number} */ this.interrupt_mask;
        /** @type {!Array<!Uint8Array>} */ this.queue;
        /** @type {number} */ this.queue_offset;
        /** @type {number} */ this.sequence;
        this.firmware = new BCMWLANControl(N90_WLAN_MAC, "wl0: version 4.218.0 (v86 BCM4329)", 4,
            frame => this.enqueue(1, Uint8Array.of(0x20, 0, 0, 0, ...frame)));
        this.reset();
    }

    reset()
    {
        this.registers = new Uint8Array(0x20000);
        this.function1 = new Uint8Array(0x10000);
        this.function1[12] = 0x18;
        this.pages = new Map();
        this.window = 0x18000000;
        this.running = false;
        this.firmware_bytes = 0;
        this.interrupts = this.interrupt_mask = 0;
        this.queue = [];
        this.queue_offset = this.sequence = 0;
        this.firmware.reset();
        const r = this.registers;
        r.set([0x11, 1]);
        r[8] = 0x17; r[0x13] = 1;
        r.set([0, 0x10, 0], 9); // common CIS at 0x1000
        const strings = new TextEncoder().encode("\0\0s=B1\0P=N90 V=u\0");
        r.set([0x20, 4, 0xD0, 2, 0x29, 0x43, 0x15, strings.length + 3, 1, 0, ...strings, 0xFF,
            0x22, 8, 4, 6, ...N90_WLAN_MAC, 0xFF], 0x1000);
        for(let fn = 1; fn <= 2; fn++)
        {
            const cis = 0x1000 + fn * 0x100;
            r[fn * 0x100] = 0x0F;
            r.set([cis & 255, cis >>> 8, 0], fn * 0x100 + 9);
            const tuple = new Uint8Array(45);
            tuple.set([0x22, 42, 1]); tuple[15] = 2; tuple[44] = 0xFF;
            r.set(tuple, cis);
        }
        this.store_word(0x18000000, 0x00034329); // BCM4329 B1
        this.update_irq();
    }

    update_irq()
    {
        const enabled = this.registers[4];
        this.signal(!!(enabled & 1) && !!(enabled & 6) && !!(this.interrupts & this.interrupt_mask));
    }

    store_byte(address, value)
    {
        const page = address >>> 12;
        if(!this.pages.has(page))
        {
            if(this.pages.size >= MAX_PAGES) return;
            this.pages.set(page, new Uint8Array(PAGE));
        }
        this.pages.get(page)[address & (PAGE - 1)] = value;
    }

    store_word(address, value)
    {
        for(let i = 0; i < 4; i++) this.store_byte(address + i, value >>> (8 * i));
    }

    backplane_read(address)
    {
        const offset = address - CORE;
        if(offset >= 0x20 && offset < 0x24) return this.interrupts >>> ((offset - 0x20) * 8) & 255;
        if(offset >= 0x24 && offset < 0x28) return this.interrupt_mask >>> ((offset - 0x24) * 8) & 255;
        if(offset >= 0x4C && offset < 0x50) return (this.running ? 0x0004000A : 0) >>> ((offset - 0x4C) * 8) & 255;
        return this.pages.get(address >>> 12)?.[address & (PAGE - 1)] ?? 0;
    }

    backplane_write(address, value)
    {
        const offset = address - CORE;
        if(offset >= 0x20 && offset < 0x24) this.interrupts &= ~(value << ((offset - 0x20) * 8));
        else
        {
            this.store_byte(address, value);
            if(offset >= 0x24 && offset < 0x28)
            {
                const shift = (offset - 0x24) * 8;
                this.interrupt_mask = this.interrupt_mask & ~(255 << shift) | value << shift;
            }
            if(offset === 0x40 && value & 2) this.interrupts &= ~0x80;
            // Releasing the downloaded firmware's core or enabling its
            // host mailbox announces SDPCM version 4, without a radio peer.
            if(!this.running && this.firmware_bytes &&
                (address === 0x18000634 || address === 0x18002000 + 0x800 || offset === 0x24))
            {
                this.running = true;
                this.interrupts |= 0x80;
            }
        }
        this.update_irq();
    }

    direct(fn, address, write, value)
    {
        if(fn === 0)
        {
            if(write)
            {
                if(address === 6 && value & 8) { this.reset(); return 0; }
                this.registers[address] = value;
                if(address === 2) this.registers[3] = value & 6;
                this.update_irq();
            }
            if(address === 5) return this.interrupts & this.interrupt_mask ? 6 : 0;
            return this.registers[address];
        }
        if(fn !== 1) return 0;
        if(address >= 0x10000)
        {
            const offset = address - 0x10000;
            if(write)
            {
                this.function1[offset] = value;
                if(offset >= 10 && offset <= 12)
                    this.window = (this.function1[10] << 8 | this.function1[11] << 16 | this.function1[12] << 24) >>> 0;
            }
            return offset === 14 ? this.function1[offset] | 0xC0 : this.function1[offset];
        }
        const target = (this.window | address & 0x7FFF) >>> 0;
        if(write) this.backplane_write(target, value);
        return this.backplane_read(target);
    }

    command(command, arg, data = null)
    {
        const fn = arg >>> 28 & 7, address = arg >>> 9 & 0x1FFFF, write = !!(arg & 0x80000000);
        switch(command)
        {
            case 0: return 0;
            case 3: return 0x10000;
            case 5: return 0xA0FFF000;
            case 7: return 0;
            case 52:
                if(fn > 1) return 0x200;
                return this.direct(fn, address, write, arg & 255);
            case 53:
                if(!data || fn < 1 || fn > 2) return 0x200;
                if(fn === 1)
                {
                    for(let i = 0; i < data.length; i++)
                    {
                        const at = address + (arg & 0x04000000 ? i : 0) & 0x1FFFF;
                        if(write) this.direct(fn, at, true, data[i]);
                        else data[i] = this.direct(fn, at, false, 0);
                    }
                    if(write && this.window < 0x100000) this.firmware_bytes += data.length;
                }
                else if(write) this.transmit(data);
                else this.receive(data);
                return 0;
            default: return 0x4000;
        }
    }

    enqueue(channel, payload)
    {
        if(this.queue.length >= 64 || payload.length > 8192) return;
        const packet = new Uint8Array(12 + payload.length), v = new DataView(packet.buffer);
        v.setUint16(0, packet.length, true); v.setUint16(2, ~packet.length & 0xFFFF, true);
        packet.set([this.sequence++ & 255, channel, 0, 12, 0, 0x7F], 4);
        packet.set(payload, 12);
        this.queue.push(packet);
        this.interrupts |= 0x40;
        this.update_irq();
    }

    transmit(data)
    {
        if(data.length < 12) return;
        const v = new DataView(data.buffer, data.byteOffset, data.byteLength), length = v.getUint16(0, true), offset = data[7];
        if((length ^ v.getUint16(2, true)) !== 0xFFFF || length > data.length || offset < 12 || offset > length) return;
        if((data[5] & 15) === 0)
        {
            const reply = this.firmware.command(data.subarray(offset, length));
            if(reply) this.enqueue(0, reply);
        }
        // Channel 2 data has no peer or host network transport.
    }

    receive(data)
    {
        data.fill(0);
        const packet = this.queue[0];
        if(!packet) return;
        const n = Math.min(data.length, packet.length - this.queue_offset);
        data.set(packet.subarray(this.queue_offset, this.queue_offset + n));
        this.queue_offset += n;
        if(this.queue_offset === packet.length) { this.queue.shift(); this.queue_offset = 0; }
        if(!this.queue.length) this.interrupts &= ~0x40;
        this.update_irq();
    }

    get_state()
    {
        return [this.registers.slice(), this.function1.slice(), Array.from(this.pages, ([p, b]) => [p, b.slice()]),
            this.window, this.running, this.firmware_bytes, this.interrupts, this.interrupt_mask,
            this.queue.map(b => b.slice()), this.queue_offset, this.sequence, this.firmware.get_state()];
    }

    set_state(s)
    {
        this.registers.set(s[0]); this.function1.set(s[1]);
        this.pages = new Map(s[2].map(([p, b]) => [p, b.slice()]));
        this.window = s[3]; this.running = s[4]; this.firmware_bytes = s[5];
        this.interrupts = s[6]; this.interrupt_mask = s[7];
        this.queue = s[8].map(b => b.slice()); this.queue_offset = s[9]; this.sequence = s[10];
        this.firmware.set_state(s[11]); this.update_irq();
    }
}

export class N90SDIO
{
    constructor(cpu, dma, signal, card_signal)
    {
        this.dma = dma;
        this.signal = signal;
        this.card_signal = card_signal;
        this.card_irq = false;
        this.regs = new Uint8Array(0x100);
        this.view = new DataView(this.regs.buffer);
        /** @type {?Uint8Array} */ this.fifo;
        /** @type {number} */ this.position;
        /** @type {boolean} */ this.writing;
        /** @type {number} */ this.command;
        /** @type {number} */ this.arg;
        this.card = new BCM4329(level => { this.card_irq = level; this.update_irq(); });
        this.pumping = false;
        this.reset();
        dma.ports.set(DATA, () => this.pump());
        cpu.io.register_mmio(BASE, 0x1000, {
            name: "n90-sdio", read: (offset, width) => this.read(offset, width),
            write: (offset, width, value) => this.write(offset, width, Number(value)),
        });
    }

    update_irq()
    {
        const enabled = this.view.getUint16(0x34, true), signal = this.view.getUint16(0x38, true);
        this.signal(!!(this.view.getUint16(0x30, true) & signal & ~0x100));
        this.card_signal(this.card_irq && !!(enabled & signal & 0x100));
    }

    raise(bits)
    {
        this.view.setUint16(0x30, this.view.getUint16(0x30, true) | bits & this.view.getUint16(0x34, true), true);
        this.update_irq();
    }

    reset_host(mask)
    {
        if(mask & 1)
        {
            this.regs.fill(0);
            this.writing = false; this.command = this.arg = 0;
            this.view.setUint32(0x40, 0x01603200, true);
            this.view.setUint16(0xFE, 1, true);
        }
        if(mask & 7) { this.fifo = null; this.position = 0; }
        this.update_irq();
    }

    reset() { this.reset_host(1); this.card.reset(); }

    issue()
    {
        this.command = this.view.getUint16(0x0E, true) >>> 8 & 63;
        this.arg = this.view.getUint32(8, true);
        const mode = this.view.getUint16(0x0C, true), block = this.view.getUint16(4, true) & 0xFFF;
        const length = block * (mode & 2 ? this.view.getUint16(6, true) : 1);
        this.fifo = null; this.position = 0; this.writing = !(mode & 16);
        if(this.command === 53)
        {
            if(!block || block > 2048 || !length || length > 2048 * 511)
            {
                this.view.setUint16(0x32, 0x10, true); this.raise(0x8000); return;
            }
            this.fifo = new Uint8Array(length);
        }
        this.view.setUint32(0x10, this.fifo && this.writing ? 0 : this.card.command(this.command, this.arg, this.fifo), true);
        this.regs.fill(0, 0x14, 0x20);
        this.raise(1 | (this.fifo ? this.writing ? 16 : 32 : 0));
        this.pump();
    }

    finish()
    {
        if(this.writing) this.card.command(this.command, this.arg, this.fifo);
        this.fifo = null; this.position = 0; this.raise(2);
    }

    pump()
    {
        if(this.pumping || !this.fifo || !(this.view.getUint16(0x0C, true) & 1)) return;
        this.pumping = true;
        try
        {
            const bytes = this.fifo.subarray(this.position);
            this.dma.transfer(DATA, bytes, !this.writing, n => { this.position += n; });
            if(this.position === this.fifo.length) this.finish();
        }
        finally { this.pumping = false; }
    }

    data(width, value, write)
    {
        if(!this.fifo || this.writing !== write) return 0;
        let result = 0;
        for(let i = 0; i < width && this.position < this.fifo.length; i++)
            if(write) this.fifo[this.position++] = value >>> (8 * i);
            else result |= this.fifo[this.position++] << (8 * i);
        if(this.position === this.fifo.length) this.finish();
        return result >>> 0;
    }

    read(offset, width = 4)
    {
        if(offset === 0x20) return this.data(width, 0, false);
        let value = 0;
        for(let i = 0; i < width; i++)
        {
            const at = offset + i;
            let byte = this.regs[at] || 0;
            if(at >= 0x24 && at < 0x28)
                byte = (0x01FF0000 | (this.fifo ? this.writing ? 0x400 : 0x800 : 0)) >>> ((at - 0x24) * 8) & 255;
            if(at === 0x2C) byte = byte & ~2 | (byte & 1 ? 2 : 0);
            if(at === 0x31) byte = byte & ~1 | +(this.card_irq && !!(this.view.getUint16(0x34, true) & 0x100));
            value |= byte << (8 * i);
        }
        return value >>> 0;
    }

    write(offset, width, value)
    {
        if(offset === 0x20) { this.data(width, value, true); return; }
        let issue = false;
        for(let i = 0; i < width; i++)
        {
            const at = offset + i, byte = value >>> (8 * i) & 255;
            if(at >= 0x30 && at < 0x34) this.regs[at] &= ~byte;
            else if(at === 0x2F) this.reset_host(byte);
            else if(at < 0x100 && !(at >= 0x24 && at < 0x28) && !(at >= 0x40 && at < 0x50) && at < 0xFC)
            {
                this.regs[at] = byte;
                if(at === 0x0F) issue = true;
            }
        }
        if(issue) this.issue();
        this.update_irq();
    }

    get_state()
    {
        return [this.regs.slice(), this.fifo?.slice() ?? null, this.position, this.writing, this.command, this.arg, this.card.get_state()];
    }
    set_state(s)
    {
        this.regs.set(s[0]); this.fifo = s[1]?.slice() ?? null; this.position = s[2];
        this.writing = s[3]; this.command = s[4]; this.arg = s[5]; this.pumping = false;
        this.card.set_state(s[6]); this.update_irq();
    }
}
