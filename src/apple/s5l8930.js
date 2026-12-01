import { DisplayHub } from "../display.js";
import { AppleCDMA } from "./cdma.js";
import { AppleCLCD } from "./clcd.js";
import { AppleNAND } from "./nand.js";
import { AppleH2FMI } from "./h2fmi.js";
import { AppleIOP } from "./iop.js";
import { AppleI2C } from "./i2c.js";
import { AppleTimer } from "./timer.js";
import { AppleUART } from "./uart.js";
import { AppleVIC } from "./vic.js";
import { AppleI2S } from "./audio.js";
import { AppleAMC } from "./amc.js";
import { AppleSPI } from "./spi.js";
import { N90Baseband } from "./n90_baseband.js";
import { N90SDIO } from "./n90_sdio.js";
import { AppleMultitouch } from "./multitouch.js";
import { AppleDART } from "./dart.js";
import { AppleAK8975B, AppleCT700, AppleLIS331DLH, AppleMPU3100 } from "./sensors.js";

export const N90_BUTTONS = ["home", "power", "volume-up", "volume-down", "mute"];

const auxiliary_uarts = ["apple_uart1", "apple_uart2", "apple_uart3", "apple_uart4", "apple_uart5", "apple_uart6"];
const audio_controllers = ["apple_i2s0", "apple_i2s1", "apple_i2s2"];
const spi_controllers = ["apple_spi0", "apple_spi1"];

// Append new devices to preserve the order in snapshots.
export const N90_DEVICE_ORDER = [
    "apple_uart", "apple_vectors", "apple_vic", "apple_timer", "apple_gpio", "apple_cdma", "apple_miu", "apple_clcd",
    "apple_i2c0", "apple_i2c2", "apple_swi", "apple_dart1", "apple_dart2", "apple_sgx", "apple_iop", "apple_fmi0", "apple_fmi1", "apple_nand", ...auxiliary_uarts, ...audio_controllers, ...spi_controllers, "apple_multitouch", "apple_accelerometer", "apple_gyroscope", "apple_compass", "apple_light_sensor", "apple_amc",
];

export function create_n90_devices(cpu, bus, screen, buffer, cellular)
{
    const display = new DisplayHub(bus, screen);
    const vic = new AppleVIC(cpu);
    const gpio = new AppleGPIO(cpu, vic);
    const accelerometer = new AppleLIS331DLH((line, level) => { if(level) gpio.pulse(line ? 38 : 36); });
    const gyroscope = new AppleMPU3100(() => gpio.pulse(33), accelerometer);
    const compass = new AppleAK8975B(() => gpio.pulse(35), () => cpu.clock.now());
    const light = new AppleCT700(() => gpio.pulse(37));
    gpio.inputs.set(37, () => !light.asserted());
    bus.register("ios-orientation", angle => accelerometer.set_orientation(angle));
    bus.register("ios-button", event => gpio.queue_button(event[0], event[1]));
    const clcd = new AppleCLCD(cpu, display, vic);
    const nand = buffer ? new AppleNAND(cpu, buffer) : null;
    const iop = new AppleIOP(cpu);
    const wait_for_io = pending => iop.wait_for_io(pending);
    const dma = new AppleCDMA(cpu, (n, level) => {
        const ap = n <= 2 || n === 18 || n === 19 || n >= 23 || cellular && (n === 16 || n === 17);
        (ap ? vic : iop.vic).set_line(0x30 + n, level);
    });
    const devices = {
        display,
        apple_fmi0: new AppleH2FMI(cpu, 0x81200000, 0, nand, level => iop.vic.set_line(34, level), dma, wait_for_io),
        apple_fmi1: new AppleH2FMI(cpu, 0x81300000, 1, nand, level => iop.vic.set_line(35, level), dma, wait_for_io),
        apple_iop: iop,
        apple_uart: new AppleUART(cpu, bus),
        apple_vectors: new AppleVectors(cpu),
        apple_vic: vic,
        apple_timer: new AppleTimer(cpu, vic),
        apple_gpio: gpio,
        apple_cdma: dma,
        apple_miu: new AppleRegisterWindow(cpu, "miu", 0xBFC00000, 0x1000),
        apple_clcd: clcd,
        apple_i2c0: new AppleI2C(cpu, 0x83200000, 19, vic, true, level => clcd.set_backlight(level),
            () => gpio.pulse(13), new Map([[0x0C, compass], [0x29, light]]),
            () => cpu.wm.exports["a64_request_power_off"]()),
        apple_i2c2: new AppleI2C(cpu, 0x83400000, 21, vic, false, null, null, new Map([[0x19, accelerometer], [0x68, gyroscope]])),
        apple_accelerometer: accelerometer,
        apple_gyroscope: gyroscope,
        apple_compass: compass,
        apple_light_sensor: light,
        apple_swi: new AppleSWI(cpu),
        apple_dart1: new AppleDART(cpu, "dart1", 0x88D00000),
        apple_dart2: new AppleDART(cpu, "dart2", 0x89D00000),
        apple_sgx: new AppleRegisterWindow(cpu, "sgx", 0x85100000, 0x1000),
    };
    devices.apple_n90_sdio = new N90SDIO(cpu, dma,
        level => iop.vic.set_line(0x26, level), level => vic.set_line(0x26, level));
    gpio.outputs.set(6, level => { if(!level) devices.apple_n90_sdio.card.reset(); });
    auxiliary_uarts.forEach((name, i) => { devices[name] = new AppleUART(cpu, bus, i + 1); });
    audio_controllers.forEach((name, i) => { devices[name] = new AppleI2S(cpu, i, bus, dma); });
    devices.apple_amc = new AppleAMC(cpu, (controller, level) => vic.set_line(0x56 + 7 * (controller + 1), level), dma);
    spi_controllers.forEach((name, i) => { devices[name] = new AppleSPI(cpu, i, level => vic.set_line(29 + i, level), undefined, dma); });
    if(cellular)
    {
        const baseband = devices.apple_n90_baseband = new N90Baseband(gpio, bus);
        devices.apple_spi2 = new AppleSPI(cpu, 2, level => vic.set_line(31, level),
            (byte, first, length) => baseband.exchange(byte, first, length), dma);
    }
    clcd.translate = address => devices.apple_dart2.translate(address, 0);
    const touch = devices.apple_multitouch = new AppleMultitouch(() => gpio.pulse(21), ready => {
        bus.send("mouse-enable", ready);
        bus.send("absolute-pointer", [ready, false]);
    }, () => Math.floor(cpu.clock.now() * 1000));
    devices.apple_spi1.exchange = (byte, first, length) => touch.exchange(byte, first, length);
    gpio.outputs.set(20, level => { if(!level) touch.reset(); });
    bus.register("mouse-absolute", data => touch.absolute(data));
    bus.register("mouse-click", data => touch.click(data));
    bus.register("touch", event => touch.touch_input(event));
    if(nand) devices.apple_nand = nand;
    return devices;
}

// The N90 board's writable low exception vectors. XNU maps physical zero
// during CPU bootstrap and copies the reset vector and its handler here.
export class AppleVectors
{
    constructor(cpu)
    {
        this.cpu = cpu;
        this.region = cpu.mmio_ram_allocate(4096);
        if(this.region < 0 || !cpu.wm.exports["a64_bus_map_device"](0, 0, 4096, 0, cpu.device_regions[this.region].backing))
        {
            throw new Error("cannot map A4 reset vectors");
        }
    }

    bytes() { return new Uint8Array(this.cpu.wasm_memory.buffer, this.cpu.mmio_ram_backing(this.region), 4096); }
    get_state() { return [this.bytes().slice()]; }
    set_state(state) { this.bytes().set(state[0]); }
}

// The GPIO bank has eight pins per port. A pin's low bit is the
// sampled/driven value; its mode and pull configuration share the word.
export class AppleGPIO
{
    constructor(cpu, vic, { base = 0xBFA00000, irq = 0x74, ports = 22, groups = 6, buttons = true, button_names = N90_BUTTONS } = {})
    {
        this.vic = vic;
        this.clock = cpu.clock;
        this.irq = irq;
        this.button_names = button_names;
        this.button_count = buttons ? button_names.length : 0;
        this.buttons = 0;
        this.button_active = 0;
        this.button_sampled = 0;
        this.button_due = new Float64Array(N90_BUTTONS.length);
        this.button_queue = N90_BUTTONS.map(() => []);
        this.pins = new Uint32Array(ports * 8);
        this.mask = new Uint32Array(groups);
        this.pending = new Uint32Array(groups);
        this.outputs = new Map();
        this.inputs = new Map();
        this.reset();
        cpu.io.register_mmio(base, 0x1000, {
            name: "gpio",
            read: offset => this.read(offset),
            write: (offset, width, value) => this.write(offset, Number(value)),
        });
    }

    groups()
    {
        let groups = 0;
        for(let i = 0; i < this.pending.length; i++) if(this.pending[i] & ~this.mask[i]) groups |= 1 << i;
        return groups;
    }

    update_irq() { this.vic.set_line(this.irq, !!this.groups()); }

    // Latch an interrupt from an edge-triggered peripheral.
    pulse(pin)
    {
        this.pending[pin >>> 5] |= 1 << (pin & 31);
        this.update_irq();
    }

    set_button(name, pressed)
    {
        const pin = this.button_names.indexOf(name);
        if(pin < 0 || typeof pressed !== "boolean") return;
        const bit = 1 << pin;
        if(!!(this.buttons & bit) === pressed) return;
        this.buttons ^= bit;
        this.pulse(pin);
    }

    // Browser input can arrive in one Worker turn, before XNU has run its
    // GPIO interrupt and debounce work. Preserve those edges instead of
    // replacing a press with its release before the guest ever samples it.
    queue_button(name, pressed)
    {
        const pin = this.button_names.indexOf(name);
        if(pin < 0 || typeof pressed !== "boolean") return;
        const bit = 1 << pin, queue = this.button_queue[pin];
        const last = queue.length ? !!queue[queue.length - 1] : !!(this.buttons & bit);
        if(last === pressed) return;
        if(this.button_active & bit)
        {
            // Bound input backlog, retaining the final physical state even
            // when an automated sender overwhelms an unresponsive guest.
            if(queue.length < 256) queue.push(+pressed);
            else queue[queue.length - 1] = +pressed;
        }
        else this.start_button(pin, pressed);
    }

    start_button(pin, pressed)
    {
        const bit = 1 << pin;
        this.button_active |= bit;
        this.button_sampled &= ~bit;
        this.button_due[pin] = Infinity;
        this.set_button(this.button_names[pin], pressed);
    }

    timer(now)
    {
        let next = 100;
        for(let pin = 0; pin < this.button_count; pin++)
        {
            const bit = 1 << pin;
            if(!(this.button_active & this.button_sampled & bit) || this.pending[0] & bit) continue;
            if(now < this.button_due[pin]) { next = Math.min(next, this.button_due[pin] - now); continue; }
            const queue = this.button_queue[pin];
            this.button_active &= ~bit;
            if(queue.length) this.start_button(pin, !!queue.shift());
        }
        return next;
    }

    read(offset)
    {
        if(offset < this.pins.byteLength)
        {
            const pin = offset >>> 2;
            // These five active-low wires are inputs. Programming a pin's
            // mode does not press a physical button.
            const level = this.buttons & 1 << pin ? 0 : 1;
            if(pin < this.button_count)
            {
                const bit = 1 << pin;
                if(this.button_active & bit && !(this.button_sampled & bit))
                {
                    this.button_sampled |= bit;
                    // Machine time, rather than a page setTimeout: pausing or
                    // a busy Worker must not shorten the native debounce gap.
                    this.button_due[pin] = this.clock.now() + 50;
                }
                return (this.pins[pin] & ~1) | level;
            }
            const input = this.inputs.get(pin);
            return input ? (this.pins[pin] & ~1) | +input() : this.pins[pin];
        }
        if(offset === 0xC00) return this.groups();
        const bank = (offset & 63) >>> 2;
        if(bank >= this.mask.length) return 0;
        if((offset & ~63) === 0x800) return this.mask[bank];
        if((offset & ~63) === 0x880) return (this.pending[bank] & ~this.mask[bank]) >>> 0;
        return 0;
    }

    write(offset, value)
    {
        if(offset < this.pins.byteLength)
        {
            const pin = offset >>> 2, changed = (this.pins[pin] ^ value) & 1;
            this.pins[pin] = value;
            if(changed) this.outputs.get(pin)?.(!!(value & 1));
            return;
        }
        const bank = (offset & 63) >>> 2;
        if(bank >= this.mask.length) return;
        switch(offset & ~63)
        {
            case 0x800: this.mask[bank] |= value; break;
            case 0x840: this.mask[bank] &= ~value; break;
            case 0x880: this.pending[bank] &= ~value; break;
            default: return;
        }
        this.update_irq();
    }

    reset()
    {
        this.buttons = this.button_active = this.button_sampled = 0;
        this.button_due = new Float64Array(N90_BUTTONS.length);
        this.button_queue = N90_BUTTONS.map(() => []);
        this.pins.fill(0); this.mask.fill(0xFFFFFFFF); this.pending.fill(0); this.update_irq();
    }
    get_state()
    {
        return [this.pins.slice(), this.mask.slice(), this.pending.slice(), this.buttons,
            this.button_active, this.button_sampled, this.button_due.slice(), this.button_queue.map(q => Uint8Array.from(q))];
    }
    set_state(state)
    {
        this.buttons = (state[3] || 0) & 31;
        this.button_active = (state[4] || 0) & 31;
        this.button_sampled = (state[5] || 0) & this.button_active;
        this.button_due.fill(0);
        if(state[6]) this.button_due.set(state[6]);
        this.button_queue = N90_BUTTONS.map((_, pin) => Array.from(state[7]?.[pin] || []));
        this.pins.set(state[0]);
        this.mask.fill(0xFFFFFFFF);
        this.pending.fill(0);
        if(state[1]) this.mask.set(state[1]);
        if(state[2]) this.pending.set(state[2]);
        this.update_irq();
    }
}

// Configuration latches for the MIU and the single-wire voltage controller.
// The platform driver programs the bus timeout and SWI timings at probe.
export class AppleRegisterWindow
{
    constructor(cpu, name, base, size)
    {
        this.regs = new Uint32Array(size / 4);
        cpu.io.register_mmio(base, size, {
            name,
            read: offset => this.read(offset),
            write: (offset, width, value) => this.write(offset, Number(value)),
        });
    }

    read(offset) { return this.regs[offset >>> 2]; }
    write(offset, value) { this.regs[offset >>> 2] = value; }
    reset() { this.regs.fill(0); }
    get_state() { return [this.regs.slice()]; }
    set_state(state) { this.regs.set(state[0]); }
}

export class AppleDSIClock extends AppleRegisterWindow
{
    constructor(cpu) { super(cpu, "mipi-clock", 0x3F110000, 0x1000); }

    read(offset)
    {
        const value = super.read(offset);
        // The N94 DSIM driver enables the PLL with bit 0, waits for bit 8,
        // then enables the output clock with bit 1.
        return offset === 0 ? (value & ~0x100) | (value & 1) << 8 : value;
    }
}


// SWI's voltage transactions complete synchronously. AppleSamsungSWI polls
// the busy bit at +0x14 before issuing the next PMU voltage command.
class AppleSWI extends AppleRegisterWindow
{
    constructor(cpu) { super(cpu, "swi", 0xBF600000, 0x1000); }
    write(offset, value) { super.write(offset, offset === 0x14 ? value & ~1 : value); }
}
