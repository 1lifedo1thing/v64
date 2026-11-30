// 13G37's optional display diagnostic region has no backing store on N94.
// AppleIOFSNANDConfigAccess reports two 8 KiB regions. Its diagnostic client
// nevertheless probes all three properties, allocates zero bytes for the
// absent display region and calls a reader with no backing provider, which
// returns kIOReturnError before performing any NAND I/O.
import { SHA256 } from "../image/sha256.js";
import { macho_offset } from "./macho.js";

function branch(pc, target)
{
    const u = target - pc - 4 & 0x1FFFFFF, s = u >>> 24 & 1;
    const bytes = new Uint8Array(4), view = new DataView(bytes.buffer);
    view.setUint16(0, 0xF000 | s << 10 | u >>> 12 & 1023, true);
    view.setUint16(2, 0x9000 | (~(u >>> 23 ^ s) & 1) << 13 | (~(u >>> 22 ^ s) & 1) << 11 | u >>> 1 & 2047, true);
    return bytes;
}

export const N94_DIAGNOSTIC_GUARD = {
    address: 0x811A5710, site: 0x811A5AFE, resume: 0x811A5B02, absent: 0x811A5B14,
    // Reproduce the original size load. Empty regions return the function's
    // existing null result; nonempty regions retain allocation/read/errors.
    bytes: Uint8Array.of(0xDA,0xF8,0x08,0x80, 0xB8,0xF1,0x00,0x0F, 0x01,0xD1,
        ...branch(0x811A571A, 0x811A5B14), ...branch(0x811A571E, 0x811A5B02)),
    redirect: branch(0x811A5AFE, 0x811A5710),
};

export function configure_n94_diagnostics(ram, kernelcache, image)
{
    if(image.uuid !== "955c1a97d83f37e0a8e677bc374baded") return;
    const at = macho_offset(image, 0x811A5000);
    if(at < 0 || new SHA256().update(kernelcache.subarray(at, at + 0x3000)).hex() !==
        "5c6837620be60c67a03c8750d2c1ea1e4851f5e9ca62fa7e40087dd8bb3ab716")
        throw new Error("Unexpected N94 diagnostic driver baseline");
    const guard = N94_DIAGNOSTIC_GUARD;
    ram.set(guard.bytes, guard.address - 0x80000000);
    ram.set(guard.redirect, guard.site - 0x80000000);
}
