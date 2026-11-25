import { createHash } from "node:crypto";
import { cdhashes } from "../../src/ios/guest_load.js";
import { macho_offset, macho_parse } from "../../src/apple/macho.js";

// Add verified local guest helpers to the firmware's native trust list.
// Keep signature verification enabled for every other binary.
export function trust_n94_diagnostic(kernel, ...executables)
{
    if(createHash("sha256").update(kernel).digest("hex") !== "26418340b40613777a60cf2c12ddae2d148d9fe19c22bab475e450bdb4bf4c28")
        throw new Error("Expected the original N94 13G37 kernel");
    const unique = new Map(executables.flatMap(cdhashes).map(hash => [Buffer.from(hash).toString("hex"), hash]));
    const hashes = [...unique.keys()].sort().map(key => unique.get(key));
    const binary = new Uint8Array(kernel), macho = macho_parse(binary);
    const view = new DataView(binary.buffer), node = 0x807801E0;
    const offset = macho_offset(macho, node), bytes = 24 + hashes.length * 20;
    if(node + bytes > 0x80781000 || binary.subarray(offset, offset + bytes).some(byte => byte !== 0))
        throw new Error("The local guest trust list does not fit AMFI data padding");
    view.setUint32(macho_offset(macho, 0x8077FC08), node, true);
    // Leave the preloaded head in place when initializing the AMFI mutexes.
    view.setUint32(macho_offset(macho, 0x80764D9E), 0x8000F3AF, true); // nop.w
    view.setUint32(offset + 20, hashes.length, true);
    for(const [i, hash] of hashes.entries()) binary.set(hash, offset + 24 + 20 * i);
    binary.set(createHash("sha256").update(binary.subarray(offset + 24, offset + bytes)).digest().subarray(0, 16), offset + 4);
    return binary;
}
