// A4 I2C controllers. The command couples a register-address phase to
// a FIFO transfer. The status is latched until the guest acknowledges it.
import { AppleCS42L61, AppleMikey } from "./audio.js";

const D1815_RTC = 0x4C, D1815_RTC_OFFSET = 0x84;
// The N90 driver converts 819 to the board thermistor's 10 kΩ at 25°C.
// With the driver's default die calibration, 1064 is approximately 25°C.
const D1815_ROOM_TEMPERATURE_ADC = [0, 0, 819, 0, 0, 0, 0, 0, 1064, 0, 819, 819, 819, 819, 819, 0];

export class AppleI2C
{
    constructor(cpu, base, irq, vic, pmu, backlight = null, pmu_irq = null, slaves = null, power_off = null)
    {
        this.backlight = backlight;
        this.pmu_irq = pmu_irq;
        this.power_off = power_off;
        this.slaves = slaves;
        this.irq = irq;
        this.vic = vic;
        this.clock = cpu.clock;
        this.pmu = pmu ? new Uint8Array(256) : null;
        this.mikey = pmu ? new AppleMikey() : null;
        this.codec = pmu ? new AppleCS42L61() : null;
        this.regs = new Uint32Array(10);
        this.fifo = [];
        this.reset();
        cpu.io.register_mmio(base, 0x1000, {
            name: "i2c",
            read: offset => offset === 0x20 ? this.fifo.shift() || 0 : this.regs[offset >>> 2] || 0,
            write: (offset, width, value) => this.write(offset, Number(value)),
        });
    }

    reset()
    {
        this.regs.fill(0);
        this.fifo = [];
        this.mikey?.reset();
        this.codec?.reset();
        if(this.pmu)
        {
            const offset = this.pmu.slice(D1815_RTC_OFFSET, D1815_RTC_OFFSET + 4);
            this.pmu.fill(0);
            this.pmu.set(offset, D1815_RTC_OFFSET);
            this.pmu[0x66] = 255;
            this.pmu[0x67] = 7;
            this.pmu[0x68] = 0x15;
            this.update_backlight();
            this.pmu[7] = 8; // USB supply present
        }
        this.vic.set_line(this.irq, false);
    }

    update_backlight()
    {
        if(this.backlight) this.backlight(this.pmu[0x68] & 1 ? (this.pmu[0x66] << 3) | (this.pmu[0x67] & 7) : 0);
    }

    write(offset, value)
    {
        if(offset === 0x20)
        {
            if(this.fifo.length < 256) this.fifo.push(value & 255);
            return;
        }
        if(offset === 0x0C) this.regs[3] &= ~value;
        else if(offset < 40) this.regs[offset >>> 2] = value;
        if(offset === 0x24 && (value & 4))
        {
            const count = this.regs[6];
            const device = this.slaves?.get(this.regs[0]) ||
                (this.regs[0] === 0x39 ? this.mikey : this.regs[0] === 0x4a ? this.codec : null);
            if(this.pmu && this.regs[0] === 0x74 && count <= 256)
            {
                const subaddress = this.regs[4];
                if(value & 1)
                {
                    for(let i = 0; i < Math.min(count, this.fifo.length); i++)
                    {
                        const reg = subaddress + i & 255;
                        if(reg >= D1815_RTC && reg < D1815_RTC + 4) continue;
                        const before = this.pmu[reg];
                        this.pmu[reg] = this.fifo[i];
                        // D1815 OOCSHDWN: the native OS has already synced
                        // and unmounted its volumes before requesting power.
                        if(reg === 0x12 && this.pmu[reg] & 1 && !(before & 1)) this.power_off?.();
                        // D1815 software-start conversion and completion interrupt.
                        if(reg === 0x30 && (this.pmu[reg] & 0x10) && !(before & 0x10))
                        {
                            const reading = D1815_ROOM_TEMPERATURE_ADC[this.pmu[reg] & 0xF];
                            this.pmu[0x31] = reading & 0xF;
                            this.pmu[0x32] = reading >> 4;
                            const pending = this.pmu[2] & 0x20;
                            this.pmu[2] |= 0x20;
                            if(!pending) this.pmu_irq?.();
                        }
                    }
                    this.update_backlight();
                    this.fifo = [];
                }
                else
                {
                    // A single burst is one little-endian seconds sample.
                    // The native driver applies its persistent offset itself.
                    const seconds = Math.floor((this.clock?.wall_time?.() ?? 0) / 1000) >>> 0;
                    this.fifo = Array.from({ length: count }, (_, i) => {
                        const reg = subaddress + i & 255;
                        if(reg >= D1815_RTC && reg < D1815_RTC + 4)
                            return seconds >>> ((reg - D1815_RTC) * 8) & 255;
                        const byte = this.pmu[reg];
                        if(reg === 2) this.pmu[reg] &= ~0x20; // read-to-clear conversion event
                        return byte;
                    });
                }
                this.regs[3] |= 0x10;
            }
            else if(device && count <= 256)
            {
                const address = this.regs[4], start = address & 0x7f;
                const reg = i => device.transfer_register ? device.transfer_register(address & 255, i) :
                    address & 0x80 ? start + i & 0x7f : start;
                if(value & 1)
                {
                    for(let i = 0; i < Math.min(count, this.fifo.length); i++) device.write(reg(i), this.fifo[i]);
                    this.fifo = [];
                }
                else this.fifo = Array.from({ length: count }, (_, i) => device.read(reg(i)));
                this.regs[3] |= 0x10;
            }
            else
            {
                this.fifo = [];
                this.regs[3] |= 0x20;
            }
        }
        this.vic.set_line(this.irq, !!(this.regs[2] & this.regs[3]));
    }

    get_state()
    {
        return [this.regs.slice(), this.fifo.slice(), this.pmu?.slice() || null, this.mikey?.get_state() || null,
            this.codec?.get_state() || null];
    }
    set_state(state)
    {
        this.regs.set(state[0]);
        this.fifo = Array.from(state[1]);
        if(this.pmu) { this.pmu.set(state[2]); this.update_backlight(); }
        this.mikey?.set_state(state[3]);
        this.codec?.set_state(state[4]);
        this.vic.set_line(this.irq, !!(this.regs[2] & this.regs[3]));
    }
}

// N94 uses a PA Semi-style command FIFO. The S5L8940 driver clears
// completion in SMSTA and sends START, READ and STOP in MTXFIFO words.
const TX_START = 0x100, TX_STOP = 0x200, TX_READ = 0x400;
const RX_EMPTY = 0x100, BUS_PINS_HIGH = 0x18;
const TRANSFER_END = 0x08000000, NO_ACK = 0x00200000, RX_THRESHOLD = 0x00100000;

export class AppleFifoI2C
{
    constructor(cpu, base, irq, aic, slaves)
    {
        this.irq = irq;
        this.aic = aic;
        this.slaves = slaves;
        this.regs = new Uint32Array(0x40 / 4);
        this.rx = [];
        this.status = 0;
        this.address = -1;
        this.register = 0;
        this.position = 0;
        this.first = false;
        cpu.io.register_mmio(base, 0x1000, {
            name: "i2c-fifo",
            read: offset => this.read(offset),
            write: (offset, width, value) => this.write(offset, Number(value)),
        });
    }

    reset()
    {
        this.regs.fill(0);
        this.rx = [];
        this.status = 0;
        this.address = -1;
        this.register = 0;
        this.position = 0;
        this.first = false;
        this.update_irq();
    }

    status_value()
    {
        const threshold = this.regs[0x2C >>> 2] >>> 8 & 0xFF;
        return this.status | (threshold && this.rx.length >= threshold ? RX_THRESHOLD : 0);
    }

    update_irq() { this.aic.set_line(this.irq, !!(this.regs[6] & this.status_value())); }

    read(offset)
    {
        if(offset === 0x04)
        {
            const value = this.rx.shift() ?? RX_EMPTY;
            this.update_irq();
            return value;
        }
        if(offset === 0x08) return this.rx.length << 8;
        if(offset === 0x14) return this.status_value() | BUS_PINS_HIGH;
        return this.regs[offset >>> 2] || 0;
    }

    write(offset, value)
    {
        if(offset === 0x00) this.command(value);
        else if(offset === 0x14) this.status &= ~value;
        else if(offset === 0x1C)
        {
            if(value & 0x400) this.rx.length = 0;
            if(value & 0x200) this.address = -1;
            this.regs[7] = value & ~0x600;
        }
        else if(offset < this.regs.byteLength) this.regs[offset >>> 2] = value;
        this.update_irq();
    }

    command(value)
    {
        const byte = value & 255;
        if(value & TX_START)
        {
            this.address = byte >>> 1;
            this.first = (byte & 1) === 0;
            this.position = 0;
            const slave = this.slaves.get(this.address);
            if(!slave) this.status |= NO_ACK;
            else if(!this.first) slave.begin_read?.();
        }
        else
        {
            const slave = this.slaves.get(this.address);
            if(slave)
            {
                if(value & TX_READ)
                {
                    for(let i = 0; i < byte && this.rx.length < 256; i++) this.rx.push(slave.read(this.next_register(slave)) & 255);
                }
                else if(this.first)
                {
                    this.register = byte;
                    this.first = false;
                }
                else slave.write(this.next_register(slave), byte);
            }
        }
        if(value & TX_STOP)
        {
            this.status |= TRANSFER_END;
            this.address = -1;
        }
    }

    next_register(slave)
    {
        const position = this.position++;
        return (slave.transfer_register?.(this.register, position) ?? (this.register + position)) & 255;
    }

    get_state()
    {
        return [this.regs.slice(), this.rx.slice(), this.status, this.address, this.register, this.position, this.first];
    }

    set_state(state)
    {
        this.regs.set(state[0]);
        this.rx = state[1].slice();
        [, , this.status, this.address, this.register, this.position, this.first] = state;
        this.update_irq();
    }
}

const D1881_EVENT_B = 0x02;
const D1881_MASK_B = 0x0F;
const D1881_ADC_CONTROL = 0x43;
const D1881_ADC_RESULT_LO = 0x44;
const D1881_ADC_RESULT_HI = 0x45;
const D1881_ADC_START = 0x20;
const D1881_ADC_READY = 0x20;
const D1881_ADC_CONVERSION_MS = 20;
const D1881_RTC = 0x5D;

export class AppleD1881
{
    constructor(power_off = null, clock = null, interrupt = null, wlan_reset = null)
    {
        this.regs = new Uint8Array(256);
        this.power_off = power_off;
        this.clock = clock;
        this.interrupt = interrupt;
        this.wlan_reset = wlan_reset;
        this.rtc_seconds = 0;
        this.adc_deadline = null;
    }
    // The native driver reads the little-endian counter twice and compares
    // the samples. Each addressed read must deliver one coherent value.
    begin_read() { this.rtc_seconds = Math.floor((this.clock?.wall_time() ?? 0) / 1000) >>> 0; }
    read(reg)
    {
        if(reg >= D1881_RTC && reg < D1881_RTC + 4) return this.rtc_seconds >>> ((reg - D1881_RTC) * 8) & 255;
        const value = this.regs[reg];
        if(reg === D1881_EVENT_B) this.regs[reg] &= ~D1881_ADC_READY;
        return value;
    }

    write(reg, value)
    {
        if(reg >= D1881_RTC && reg < D1881_RTC + 4) return;
        const previous = this.regs[reg];
        const unmask_can_assert = reg === D1881_MASK_B && this.irq_pin_level();
        this.regs[reg] = value;
        // N94's function-device_reset selects D1881 GPIO 10. The stock
        // driver writes 0 then 2 to its 0x6b control to reset BCM4330.
        if(reg === 0x6B) this.wlan_reset?.(!!(value & 2));
        if(unmask_can_assert && !this.irq_pin_level()) this.interrupt?.();
        if(reg === D1881_ADC_CONTROL && (value & D1881_ADC_START) && !(previous & D1881_ADC_START))
        {
            this.adc_deadline = (this.clock?.now?.() ?? 0) + D1881_ADC_CONVERSION_MS;
        }
        // The native shutdown sequence programs the standby rails first,
        // then sets bit zero of D1881's power control register.
        if(reg === 0x15 && (value & 1) && !(previous & 1)) this.power_off?.();
    }

    irq_pin_level()
    {
        return !(this.regs[D1881_EVENT_B] & ~this.regs[D1881_MASK_B] & D1881_ADC_READY);
    }

    timer(now)
    {
        if(this.adc_deadline === null) return 100;
        if(now < this.adc_deadline) return this.adc_deadline - now;
        this.adc_deadline = null;
        // Supply a fixed sample for the N94 boot-time ADC channel.
        const channel = this.regs[D1881_ADC_CONTROL] & 0x1F;
        const sample = channel === 3 ? 32 : 0;
        this.regs[D1881_ADC_RESULT_LO] = sample & 0x0F;
        this.regs[D1881_ADC_RESULT_HI] = sample >>> 4;
        const pin_was_high = this.irq_pin_level();
        // The native driver's IRQ descriptor 0x120 selects event 13, bank B bit 5.
        this.regs[D1881_EVENT_B] |= D1881_ADC_READY;
        if(pin_was_high && !this.irq_pin_level()) this.interrupt?.();
        return 100;
    }

    reset() { this.regs.fill(0); this.rtc_seconds = 0; this.adc_deadline = null; }
    get_state() { return [this.regs.slice(), this.rtc_seconds, this.adc_deadline]; }
    set_state(state)
    {
        this.regs.set(state[0]);
        this.rtc_seconds = state[1] ?? 0;
        this.adc_deadline = state[2] ?? null;
    }
}
