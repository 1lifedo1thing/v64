import { AppleRegisterWindow } from "./s5l8930.js";

export class AppleDWI extends AppleRegisterWindow
{
    constructor(cpu) { super(cpu, "dwi", 0x3F700000, 0x1000); }

    write(offset, value)
    {
        // The voltage and backlight commands complete synchronously.
        // Each command's control register reports busy in its low bit.
        super.write(offset, offset === 0x10 || offset === 0x20 || offset === 0x40 ? value & ~1 : value);
    }
}
