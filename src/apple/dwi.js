import { AppleRegisterWindow } from "./s5l8930.js";

export class AppleDWI extends AppleRegisterWindow
{
    constructor(cpu, backlight = null)
    {
        super(cpu, "dwi", 0x3F700000, 0x1000);
        this.backlight = backlight;
    }

    write(offset, value)
    {
        // The voltage and backlight commands complete synchronously.
        // Each command's control register reports busy in its low bit.
        super.write(offset, offset === 0x10 || offset === 0x20 || offset === 0x40 ? value & ~1 : value);
        if(!(value & 1) || (offset !== 0x10 && offset !== 0x40)) return;
        const command = this.regs[(offset + 4) >>> 2];
        // N94's AAB backlight command carries an 11-bit current setting.
        // The driver can issue it on either command path.
        if(command >>> 11 === 0x140000) this.backlight?.(command & 0x7FF);
    }
}
