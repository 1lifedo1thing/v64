import { EHCIController } from "../usb/ehci.js";
import { N94WLAN } from "./n94_wlan.js";
import { AppleRegisterWindow } from "./s5l8930.js";

// The N94 USB complex describes an on-chip EHCI host with WLAN on port 3.
const EHCI_BASE = 0x36400000;
const EHCI_IRQ = 0x0C;

export class N94USBHost
{
    constructor(cpu, interrupt, bus)
    {
        this.phy = new AppleRegisterWindow(cpu, "n94-usb-phy", 0x36000000, 0x1000);
        this.complex = new AppleRegisterWindow(cpu, "n94-usb-complex", 0x3F108000, 0x1000);
        this.hsic = new AppleRegisterWindow(cpu, "n94-usb-hsic", 0x36700000, 0x1000);
        const machine = {
            now: () => cpu.clock.now(),
            read_physical: (address, length) => cpu.read_blob_physical(address, length),
            read32_physical: address => cpu.read32_physical(address),
            write_physical: (bytes, address) => cpu.write_blob_physical(bytes, address),
            write32_physical: (address, value) => cpu.write32_physical(address, value),
            raise_irq: () => interrupt.set_line(EHCI_IRQ, true),
            lower_irq: () => interrupt.set_line(EHCI_IRQ, false),
        };
        this.controller = new EHCIController(machine, [], { port_count: 3, cap_length: 0x10 });
        this.wlan = new N94WLAN(bus);
        this.controller.attach(2, this.wlan);
        cpu.io.register_mmio(EHCI_BASE, 0x10000, {
            name: "n94-ehci",
            read: (offset, width) => this.controller.read(offset, width),
            write: (offset, width, value) => this.controller.write(offset, width, Number(value)),
        });
    }

    timer(now) { return this.controller.timer(now); }

    reset()
    {
        this.phy.reset();
        this.complex.reset();
        this.hsic.reset();
        this.wlan.power_cycle();
        this.controller.reset();
    }

    get_state()
    {
        return [this.phy.get_state(), this.complex.get_state(), this.hsic.get_state(), this.controller.get_state(), this.wlan.get_state()];
    }

    set_state(state)
    {
        this.phy.set_state(state[0]);
        this.complex.set_state(state[1]);
        this.hsic.set_state(state[2]);
        this.controller.set_state(state[3]);
        this.wlan.set_state(state[4]);
    }
}
