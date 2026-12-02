import { bytes_of, c_string, latin1, put32, u32 } from "../android/bytes.js";
import { find_rofs_file } from "./firmware_partitions.js";
import { read_eka2_rom_directory } from "./rom.js";
import { SYBORG_N8_PROFILE } from "./syborg_profile.js";

// qembian's Belle overlay appends the replacements in this order, then
// changes their ROFS1 directory entries and iImageSize.
const BELLE_ROFS_DLLS = [
    "libEGL.dll", "libOpenVG.dll", "libOpenVGU.dll", "libGLES_CM.dll", "libGLESv1_CM.dll", "libGLESv2.dll",
];
export const BELLE_DLL_COUNT = BELLE_ROFS_DLLS.length;

const BLUETOOTH_CONFIG_PATH = "private/101f7988/esock_bt.cmi";
const BLUETOOTH_CONFIG_OFFSET = 0x2362368;
const BLUETOOTH_CONFIG_SIZE = 2290;

/** Remove the relocated stock configuration from the component pack. */
export function clear_belle_stock_config(suffix, core_size)
{
    const offset = BLUETOOTH_CONFIG_OFFSET - core_size;
    suffix.fill(0, offset, offset + BLUETOOTH_CONFIG_SIZE);
}

/** Reproduce the one-line qembian Bluetooth configuration edit on local stock data. */
export function restore_belle_stock_config(rom, core)
{
    const directory = read_eka2_rom_directory(core.bytes, core.header);
    const file = directory.files.get(BLUETOOTH_CONFIG_PATH);
    if(!file) throw new Error("The Belle CORE is missing the Bluetooth configuration");
    const offset = file.address - SYBORG_N8_PROFILE.rom_base;
    const body = latin1(core.bytes, offset, offset + file.size);
    const newline = body.includes("\r\n") ? "\r\n" : "\n";
    const lines = body.split(newline);
    const match = lines.findIndex(line => line.trim() === "IsSticky=0");
    if(match < 0 || lines.some((line, index) => index !== match && line.trim() === "IsSticky=0"))
        throw new Error("Unexpected Belle Bluetooth configuration");
    lines.splice(match + 1, 0, "OnDemand=1");
    const edited = bytes_of(lines.join(newline));
    if(edited.length !== BLUETOOTH_CONFIG_SIZE) throw new Error("Wrong Belle Bluetooth configuration size");
    rom.set(edited, BLUETOOTH_CONFIG_OFFSET);
}

/** Extract the six stand-ins from the verified S0 ROFS image. */
export function belle_rofs_replacements(rofs1)
{
    return BELLE_ROFS_DLLS.map(name => {
        const file = find_rofs_file(rofs1, "sys/bin/" + name);
        if(!file) throw new Error("The reference Belle ROFS image is missing " + name);
        return rofs1.subarray(file.offset, file.offset + file.size);
    });
}

export function compose_belle_rofs(stock, replacements)
{
    const aligned = size => Math.ceil(size / 4) * 4;
    const length = replacements.reduce((size, dll) => aligned(size) + dll.length, stock.length);
    if(length > u32(stock, 44)) throw new Error("Belle ROFS1 replacements exceed the partition window");
    const rofs = new Uint8Array(length);
    rofs.set(stock);
    let offset = stock.length;
    for(const [index, name] of BELLE_ROFS_DLLS.entries())
    {
        const file = find_rofs_file(stock, "sys/bin/" + name);
        const dll = replacements[index];
        if(!file || dll.length < 20 || c_string(dll, 16, 4) !== "EPOC")
            throw new Error("Invalid Belle ROFS1 replacement for " + name);
        offset = aligned(offset);
        rofs.set(dll, offset);
        rofs.set(dll.subarray(0, 16), file.entry + 2);
        put32(rofs, file.entry + 20, dll.length);
        put32(rofs, file.entry + 24, offset);
        offset += dll.length;
    }
    put32(rofs, 36, length);
    return rofs;
}
