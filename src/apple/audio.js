// CD3282 Mikey control port on the N90's first I2C bus. The board currently
// has no connected headset or remote; their sense and event bits stay clear.
export class AppleMikey
{
    constructor() { this.regs = new Uint8Array(16); }
    reset() { this.regs.fill(0); }

    read(reg)
    {
        const value = this.regs[reg] || 0;
        if(reg === 13 || reg === 14) this.regs[reg] = 0;
        return value;
    }

    write(reg, value)
    {
        if(reg === 1 && (value & 0x80)) this.reset();
        // Revision, accessory sense and event registers are hardware inputs.
        if(reg < 16 && ![7, 10, 12, 13, 14].includes(reg))
            this.regs[reg] = reg === 1 ? value & 0x7f : value;
    }

    get_state() { return [this.regs.slice()]; }
    set_state(state) { this.reset(); if(state) this.regs.set(state[0]); }
}

// CS42L61 codec register port. PCM transport is handled separately by I2S.
// The three identification bytes are hardware inputs, including revision 0.
export class AppleCS42L61
{
    constructor() { this.regs = new Uint8Array(128); this.reset(); }
    reset() { this.regs.fill(0); this.regs.set([0x42, 0xa6, 0x10], 1); }
    read(reg) { return this.regs[reg] || 0; }
    write(reg, value) { if(reg === 0 || reg > 3 && reg < 128) this.regs[reg] = value; }
    get_state() { return [this.regs.slice()]; }
    set_state(state) { this.reset(); if(state) this.regs.set(state[0]); }
}

// N94's CS42L63 uses the same three-byte identification transaction, with
// device family 3 in the high nibble of the third byte.
export class AppleCS42L63
{
    constructor() { this.regs = new Uint8Array(256); this.reset(); }
    reset() { this.regs.fill(0); this.regs.set([0x42, 0xa6, 0x30], 1); }
    read(reg)
    {
        // Bit 7 is the I2C MAP auto-increment flag, not a register bank.
        // 10B329 addresses the same shutdown status as 0xe2.
        reg &= 0x7f;
        // The native codec shutdown sets POWER_CTL1.PDN_ALL, then polls
        // status 0x62 bit 7 before stopping its clocks. The disconnected
        // analog outputs finish powering down synchronously in this model.
        if(reg === 0x62) return this.regs[6] & 1 ? 0x80 : 0;
        return this.regs[reg] || 0;
    }
    write(reg, value)
    {
        reg &= 0x7f;
        if(reg !== 0x62 && (reg === 0 || reg > 3 && reg < 256)) this.regs[reg] = value;
    }
    speaker_gain()
    {
        // N94's native speaker path uses register 0x1f in signed half-dB
        // steps; 0x19 is the driver's mute value. No headset is attached.
        const volume = this.regs[0x1f];
        if(this.regs[6] & 1 || this.regs[7] & 1 || volume > 0x18 && volume < 0x80) return 0;
        // Normalize the codec's +12 dB maximum to host full scale, retaining
        // the relative attenuation without adding analog amplifier clipping.
        return Math.pow(10, ((volume << 24 >> 24) / 2 - 12) / 20);
    }
    get_state() { return [this.regs.slice()]; }
    set_state(state) { this.reset(); if(state) this.regs.set(state[0]); }
}

// N94's analog headset switch is controlled through registers 2, 3 and 12.
// It has no attached headset; the codec and GPIO retain plug detection.
export class AppleTS3A8235
{
    constructor() { this.regs = new Uint8Array(16); }
    reset() { this.regs.fill(0); }
    read(reg) { return this.regs[reg] || 0; }
    write(reg, value) { if(reg === 2 || reg === 3 || reg === 12) this.regs[reg] = value; }
    get_state() { return [this.regs.slice()]; }
    set_state(state) { this.reset(); if(state) this.regs.set(state[0]); }
}

// A5's NCO frequency at +0x114 is 64 * fs on the native stereo S16 path.
// I2S version 3 puts TXCOM at +8; it is not the older bank's IISMOD.
export function n94_i2s_rate(regs, pmgr, index = 0)
{
    if(!(pmgr[(0x110 + index * 0x10) >>> 2] & 0x80000000)) return 0;
    return pmgr[(0x114 + index * 0x10) >>> 2] / 64;
}

// Samsung I2S control banks. Bit 0 requests the serial
// clock; bit 1 acknowledges that it has stopped. PCM DMA follows the
// programmed bit clock and advances only whole stereo S16 frames.
// Host packets coalesce 128 frames; DMA position and IRQs advance on each poll.
export class AppleI2S
{
    constructor(cpu, index, bus = null, dma = null, options = {})
    {
        this.cpu = cpu;
        this.index = index;
        this.bus = bus;
        this.dma = dma;
        const base = options.base ?? 0x84500000 + index * 0x1000;
        const registers = options.registers ?? 0x400;
        this.port = base + registers + 0x10;
        this.clock_rate = options.clock_rate || (() => (cpu.devices?.apple_timer?.regs[(0x104 + index * 0x10) >>> 2] || 0) / 64);
        this.output_gain = options.output_gain || (() => 1);
        this.last = cpu.clock?.now() || 0;
        this.receive_port = options.receive_port ?? null;
        this.receive_last = this.last;
        this.receive_frames = 0;
        this.receive_buffer = new Uint8Array(8192 * 4);
        this.rate = 0;
        this.frames = 0;
        this.dma_buffer = new Uint8Array(8192 * 4);
        this.pcm_buffer = new Uint8Array(128 * 4);
        this.pcm_used = 0;
        this.regs = new Uint32Array(0xc00 / 4);
        dma?.ports.set(this.port, () => { this.last = this.cpu.clock.now(); });
        if(this.receive_port !== null) dma?.ports.set(this.receive_port, () => { this.receive_last = this.cpu.clock.now(); });
        cpu.io.register_mmio(base, 0x1000, {
            name: "i2s",
            read: offset => this.read(offset - registers),
            write: (offset, width, value) => this.write(offset - registers, Number(value)),
        });
    }

    read(offset)
    {
        if(offset === 0) return this.regs[0] | (this.regs[0] & 1 ? 0 : 2);
        return this.regs[offset >>> 2] || 0;
    }
    write(offset, value)
    {
        this.poll();
        if(offset >= 0 && offset < 0xc00) this.regs[offset >>> 2] = offset === 0 ? value & ~2 : value;
        if(offset === 0 && !(this.regs[0] & 1)) this.flush_pcm();
    }

    poll()
    {
        if(!this.dma) return;
        const now = this.cpu.clock.now(), rate = this.clock_rate(this.regs);
        if(!(this.regs[0] & 1) || !Number.isInteger(rate) || rate < 8000 || rate > 192000)
        {
            this.flush_pcm();this.last = this.receive_last = now;return;
        }
        this.poll_receive(now, rate);
        for(let n = 1; n < this.dma.channel.length / 8; n++)
        {
            const i = n * 8;
            if(!(this.dma.channel[i] & 1) || this.dma.channel[i + 2] !== this.port) continue;
            const frames = Math.min(8192, Math.floor(Math.max(0, now - this.last) * rate / 1000));
            if(!frames) return;
            // iOS 9 uses peripheral ring mode with a zero total count:
            // descriptors supply the lengths and CDMA leaves the count at zero.
            const uncounted = (this.dma.channel[i] & 0x10) && !this.dma.channel[i + 3];
            const bytes = this.dma_buffer.subarray(0, uncounted ? frames * 4 : Math.min(frames * 4, this.dma.channel[i + 3]));
            let transferred = 0;
            this.dma.transfer(this.port, bytes, false, count => { transferred += count; });
            const used = Math.min(bytes.length, transferred) & ~3;
            if(!used) { this.flush_pcm();this.last = now;return; }
            this.last += used / 4 * 1000 / rate;
            this.frames += used / 4;
            if(this.bus && this.index === 0)
            {
                if(this.rate !== rate)
                {
                    this.flush_pcm();
                    this.rate = rate;
                    this.bus.send("dac-tell-sampling-rate", rate);
                    this.bus.send("dac-enable");
                }
                for(let at = 0; at < used;)
                {
                    const size = Math.min(used - at, this.pcm_buffer.length - this.pcm_used);
                    this.pcm_buffer.set(bytes.subarray(at, at + size), this.pcm_used);
                    at += size;this.pcm_used += size;
                    if(this.pcm_used === this.pcm_buffer.length) this.flush_pcm();
                }
            }
            if(!uncounted && this.dma.channel[i + 3] < 4 || !(this.dma.channel[i] & 1)) this.flush_pcm();
            return;
        }
        this.flush_pcm();this.last = now;
    }

    poll_receive(now, rate)
    {
        if(this.receive_port === null) return;
        for(let n = 1; n < this.dma.channel.length / 8; n++)
        {
            const i = n * 8;
            if(!(this.dma.channel[i] & 1) || this.dma.channel[i + 2] !== this.receive_port) continue;
            const frames = Math.min(8192, Math.floor(Math.max(0, now - this.receive_last) * rate / 1000));
            if(!frames) return;
            const uncounted = (this.dma.channel[i] & 0x10) && !this.dma.channel[i + 3];
            const bytes = this.receive_buffer.subarray(0, uncounted ? frames * 4 : Math.min(frames * 4, this.dma.channel[i + 3]));
            // No microphone is connected. The N94 stereo S16 receive clock
            // still advances DMA and its native completion interrupts.
            bytes.fill(0);
            let transferred = 0;
            this.dma.transfer(this.receive_port, bytes, true, count => { transferred += count; });
            const used = Math.min(bytes.length, transferred) & ~3;
            if(!used) { this.receive_last = now;return; }
            this.receive_last += used / 4 * 1000 / rate;
            this.receive_frames += used / 4;
            return;
        }
        this.receive_last = now;
    }

    flush_pcm()
    {
        const used = this.pcm_used;
        this.pcm_used = 0;
        if(!used || !this.bus || this.index !== 0) return;
        const left = new Float32Array(used / 4), right = new Float32Array(used / 4);
        const view = new DataView(this.pcm_buffer.buffer, this.pcm_buffer.byteOffset, used), gain = this.output_gain();
        for(let p = 0; p < left.length; p++)
        {
            left[p] = view.getInt16(p * 4, true) / 32768 * gain;
            right[p] = view.getInt16(p * 4 + 2, true) / 32768 * gain;
        }
        this.bus.send("dac-send-data", [left, right]);
    }

    reset() { this.regs.fill(0);this.last = this.receive_last = this.cpu.clock?.now() || 0;this.frames = this.receive_frames = 0;this.rate = 0;this.pcm_used = 0; }
    get_state() { return [this.regs.slice(), this.last, this.frames, this.rate, this.pcm_buffer.slice(0, this.pcm_used), this.receive_last, this.receive_frames]; }
    set_state(state)
    {
        const pending = state[4] || new Uint8Array(0);
        if(!(pending instanceof Uint8Array) || pending.length >= this.pcm_buffer.length || pending.length & 3)
            throw Error("Invalid pending I2S PCM samples");
        this.regs.set(state[0]);this.last = state[1] ?? (this.cpu.clock?.now() || 0);
        this.frames = state[2] || 0;this.rate = state[3] || 0;
        this.pcm_buffer.set(pending);this.pcm_used = pending.length;
        this.receive_last = state[5] ?? this.last;this.receive_frames = state[6] || 0;
    }
}
