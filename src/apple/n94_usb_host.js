import { EHCIController } from "../usb/ehci.js";
import { N94Baseband } from "./n94_baseband.js";
import { N94WLAN } from "./n94_wlan.js";
import { AppleRegisterWindow } from "./s5l8930.js";

// HSIC port 2 is the baseband; port 3 is the offline BCM4330 WLAN card.
const EHCI_BASE = 0x36400000;
const EHCI_IRQ = 0x0C;
const EHCI_IRQ_DELAY_MS = 1 / 8;
const BASEBAND_RESET_DETECT = 11;
const BASEBAND_PMU_RESET = 15;
const BASEBAND_DEVICE_READY = 17;
const BASEBAND_GPIO = 20;
const BASEBAND_HOST_READY = 56;
const BASEBAND_PORT = 1;
const BASEBAND_BOOT_MS = 131;
const WLAN_DEVICE_READY = 31;
const WLAN_HOST_READY = 47;

export class N94USBHost
{
    constructor(cpu, interrupt, bus, gpio, cdc_qmux = false, cellular = true)
    {
        this.gpio = gpio;
        this.interrupt = interrupt;
        this.ehci_irq_at = Infinity;
        this.baseband_booted = false;
        this.baseband_reset_asserted = false;
        this.baseband_wait_host_off = false;
        // A modem released at board power-on also boots without the AP
        // first asserting RESET_BB_PMU_L (the 13G37 bring-up path).
        this.baseband_boot_at = cellular ? gpio.clock.now() + BASEBAND_BOOT_MS : Infinity;
        this.baseband_ready = true;
        this.baseband_ready_at = Infinity;
        this.wlan_ready = true;
        this.wlan_ready_at = Infinity;
        this.wlan_reset_asserted = false;
        this.phy = new AppleRegisterWindow(cpu, "n94-usb-phy", 0x36000000, 0x1000);
        this.complex = new AppleRegisterWindow(cpu, "n94-usb-complex", 0x3F108000, 0x1000);
        this.hsic = new AppleRegisterWindow(cpu, "n94-usb-hsic", 0x36700000, 0x1000);
        const machine = {
            now: () => cpu.clock.now(),
            read_physical: (address, length) => cpu.read_blob_physical(address, length),
            read32_physical: address => cpu.read32_physical(address),
            write_physical: (bytes, address) => cpu.write_blob_physical(bytes, address),
            write32_physical: (address, value) => cpu.write32_physical(address, value),
            // Delay SoC interrupt delivery by one microframe. Delivering
            // it inline with USBINTR can interrupt the driver's wake path
            // before the controller is marked available.
            raise_irq: () => { this.ehci_irq_at = gpio.clock.now() + EHCI_IRQ_DELAY_MS; },
            lower_irq: () => {
                this.ehci_irq_at = Infinity;
                interrupt.set_line(EHCI_IRQ, false);
            },
        };
        this.controller = new EHCIController(machine, [], { port_count: 3, cap_length: 0x10 });
        this.wlan = new N94WLAN();
        gpio.inputs.set(WLAN_DEVICE_READY, () => this.wlan_ready);
        gpio.outputs.set(WLAN_HOST_READY, () => { this.wlan_ready_at = gpio.clock.now() + 1; });
        this.baseband = cellular ? new N94Baseband(bus, cdc_qmux, () => gpio.clock.wall_time(), () => gpio.clock.now()) : null;
        // The booted modem advertises readiness first. The HSIC port then
        // waits for DEVICE_READY to follow both HOST_READY edges.
        if(cellular)
        {
            gpio.inputs.set(BASEBAND_RESET_DETECT, () => this.baseband_booted);
            gpio.inputs.set(BASEBAND_DEVICE_READY, () => this.baseband_ready);
            gpio.inputs.set(BASEBAND_GPIO, () => this.baseband_booted);
            gpio.outputs.set(BASEBAND_HOST_READY, ready => {
                const now = gpio.clock.now();
                if(!ready && this.baseband_wait_host_off)
                {
                    this.baseband_wait_host_off = false;
                    if(!this.baseband_reset_asserted) this.baseband_boot_at = now + BASEBAND_BOOT_MS;
                }
                this.baseband_ready_at = now + 1;
            });
        }
        cpu.io.register_mmio(EHCI_BASE, 0x10000, {
            name: "n94-ehci",
            read: (offset, width) => this.controller.read(offset, width),
            write: (offset, width, value) => this.controller.write(offset, width, Number(value)),
        });
    }

    timer(now)
    {
        const baseband_delay = this.baseband_timer(now);
        if(!this.wlan_reset_asserted && now >= this.wlan_ready_at)
        {
            this.wlan_ready_at = Infinity;
            const ready = !!(this.gpio.pins[WLAN_HOST_READY] & 1);
            const connect = ready && !this.controller.devices[2];
            if(!ready) this.controller.attach(2, null);
            else if(connect) this.controller.attach(2, this.wlan);
            if(ready !== this.wlan_ready || connect) { this.wlan_ready = ready; this.gpio.pulse(WLAN_DEVICE_READY); }
        }
        if(this.baseband?.has_pending_host_traffic()) this.controller.signal_port_resume(BASEBAND_PORT);
        const controller_delay = this.controller.timer(now);
        if(now >= this.ehci_irq_at)
        {
            this.ehci_irq_at = Infinity;
            this.interrupt.set_line(EHCI_IRQ, true);
        }
        return Math.min(controller_delay, baseband_delay, this.ehci_irq_at - now, this.wlan_ready_at - now);
    }

    set_wlan_reset(released)
    {
        this.wlan_reset_asserted = !released;
        if(released)
        {
            this.wlan_ready_at = this.gpio.clock.now() + 1;
            return;
        }
        this.wlan_ready_at = Infinity;
        this.controller.attach(2, null);
        this.wlan.power_cycle();
        if(this.wlan_ready)
        {
            this.wlan_ready = false;
            this.gpio.pulse(WLAN_DEVICE_READY);
        }
    }

    baseband_timer(now)
    {
        if(!this.baseband) return Infinity;
        // RESET_BB_PMU_L is open drain. The guest drives low in output
        // mode and selects input mode to release the line.
        if((this.gpio.pins[BASEBAND_PMU_RESET] & 3) === 2)
        {
            if(!this.baseband_reset_asserted)
            {
                this.baseband_reset_asserted = true;
                // A PMU reset can interrupt a live link or the handover
                // from the download ROM. Let the AP finish powering it off.
                if(this.baseband.cdc_qmux && this.controller.devices[BASEBAND_PORT])
                    this.baseband_wait_host_off = !!(this.gpio.pins[BASEBAND_HOST_READY] & 1);
                this.baseband_boot_at = this.baseband_ready_at = Infinity;
                this.controller.attach(BASEBAND_PORT, null);
                this.baseband.power_cycle();
                this.set_baseband_booted(false);
                this.set_baseband_ready(false);
            }
            return 10;
        }
        if(this.baseband_reset_asserted)
        {
            this.baseband_reset_asserted = false;
            this.baseband_boot_at = now + BASEBAND_BOOT_MS;
        }
        if(this.baseband.finish_download())
        {
            this.controller.attach(BASEBAND_PORT, null);
            this.set_baseband_ready(false);
            this.baseband_ready_at = Infinity;
            // The AP drops HOST_READY when it has powered off the ROM's
            // HSIC port. A wake before this edge can be lost to that power-off.
            this.baseband_wait_host_off = !!(this.gpio.pins[BASEBAND_HOST_READY] & 1);
            this.baseband_boot_at = now + BASEBAND_BOOT_MS;
        }
        if(this.baseband_wait_host_off) return Infinity;
        if(Number.isFinite(this.baseband_boot_at))
        {
            if(now < this.baseband_boot_at) return this.baseband_boot_at - now;
            this.baseband_boot_at = this.baseband_ready_at = Infinity;
            this.set_baseband_booted(true);
            // The modem can wake the AP when it finishes booting. USB
            // attaches once the AP has also signalled HOST_READY.
            this.set_baseband_ready(true);
        }
        else if(this.baseband.configuration) this.set_baseband_booted(true);

        if(now >= this.baseband_ready_at)
        {
            this.baseband_ready_at = Infinity;
            this.set_baseband_ready(!!(this.gpio.pins[BASEBAND_HOST_READY] & 1));
        }
        return this.baseband_ready_at - now;
    }

    set_baseband_booted(booted)
    {
        if(booted === this.baseband_booted) return;
        this.baseband_booted = booted;
        this.gpio.pulse(BASEBAND_RESET_DETECT);
    }

    set_baseband_ready(ready)
    {
        const host_ready = this.gpio.pins[BASEBAND_HOST_READY] & 1;
        const connect = ready && host_ready && !this.controller.devices[BASEBAND_PORT];
        if(connect) this.controller.attach(BASEBAND_PORT, this.baseband);
        if(ready === this.baseband_ready && !connect) return;
        this.baseband_ready = ready;
        this.gpio.pulse(BASEBAND_DEVICE_READY);
    }

    reset()
    {
        this.phy.reset();
        this.complex.reset();
        this.hsic.reset();
        this.baseband_booted = false;
        this.baseband_reset_asserted = false;
        this.baseband_wait_host_off = false;
        this.baseband_boot_at = this.baseband ? this.gpio.clock.now() + BASEBAND_BOOT_MS : Infinity;
        this.baseband_ready = true;
        this.baseband_ready_at = Infinity;
        this.wlan_ready = true;
        this.wlan_ready_at = Infinity;
        this.wlan_reset_asserted = false;
        this.controller.attach(BASEBAND_PORT, null);
        this.controller.attach(2, null);
        this.baseband?.power_cycle();
        this.wlan.power_cycle();
        this.controller.reset();
        this.ehci_irq_at = Infinity;
    }

    get_state()
    {
        const now = this.gpio.clock.now();
        return [this.phy.get_state(), this.complex.get_state(), this.hsic.get_state(), this.controller.get_state(),
            this.wlan.get_state(), this.baseband?.get_state() ?? null, !!this.controller.devices[BASEBAND_PORT],
            this.baseband_ready, Number.isFinite(this.baseband_ready_at) ? this.baseband_ready_at - now : null,
            this.baseband_booted, this.baseband_reset_asserted,
            Number.isFinite(this.baseband_boot_at) ? this.baseband_boot_at - now : null,
            Number.isFinite(this.ehci_irq_at) ? this.ehci_irq_at - now : null,
            this.wlan_ready, Number.isFinite(this.wlan_ready_at) ? this.wlan_ready_at - now : null,
            !!this.controller.devices[2], this.wlan_reset_asserted, this.baseband_wait_host_off];
    }

    set_state(state)
    {
        this.phy.set_state(state[0]);
        this.complex.set_state(state[1]);
        this.hsic.set_state(state[2]);
        this.controller.attach(BASEBAND_PORT, state[6] ? this.baseband : null);
        this.controller.attach(2, (state[15] ?? !!state[4]) ? this.wlan : null);
        this.controller.set_state(state[3]);
        // Older 3G-only snapshots did not have a WLAN device on port 3.
        if(state[4]) this.wlan.set_state(state[4]);
        else this.wlan.power_cycle();
        this.controller.route(2);
        if(state[5] && this.baseband) this.baseband.set_state(state[5]);
        this.baseband_booted = state[9] ?? !!this.baseband?.configuration;
        this.baseband_reset_asserted = state[10] ?? false;
        this.baseband_wait_host_off = state[17] ?? false;
        this.baseband_boot_at = (state[11] === null || state[11] === undefined) ? Infinity : this.gpio.clock.now() + state[11];
        this.baseband_ready = state[7] ?? true;
        this.baseband_ready_at = (state[8] === null || state[8] === undefined) ? Infinity : this.gpio.clock.now() + state[8];
        this.ehci_irq_at = (state[12] === null || state[12] === undefined) ? Infinity : this.gpio.clock.now() + state[12];
        this.wlan_ready = state[13] ?? true;
        this.wlan_ready_at = (state[14] === null || state[14] === undefined) ? Infinity : this.gpio.clock.now() + state[14];
        this.wlan_reset_asserted = state[16] ?? false;
        this.interrupt.set_line(EHCI_IRQ, this.controller.irq_level && (state[12] === null || state[12] === undefined));
    }
}
