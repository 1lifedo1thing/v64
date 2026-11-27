// Per-build local trust nodes authorize only the supplied signed code.
import { SHA256 } from "../image/sha256.js";
import { macho_parse, macho_offset } from "../apple/macho.js";

export function n94_trust_kernel(original, hashes, build = "10B329")
{
    const ios9 = build === "13G37";
    const fingerprint = ios9 ? "26418340b40613777a60cf2c12ddae2d148d9fe19c22bab475e450bdb4bf4c28" :
        "f4013bc0d9483418f57114c12e70763203d1b2726f749663458a322079f96ec9";
    if(!["10B329", "13G37"].includes(build) || new SHA256().update(original).hex() !== fingerprint)
        throw new Error("Expected the original iPhone 4s " + build + " kernel");
    const unique = new Map();
    for(const hash of hashes)
    {
        if(!(hash instanceof Uint8Array) || hash.length !== 20) throw new Error("Invalid N94 code hash");
        unique.set([...hash].map(b => b.toString(16).padStart(2, "0")).join(""), hash);
    }
    const ordered = [...unique.keys()].sort().map(key => unique.get(key));
    const bytes = new Uint8Array(original), image = macho_parse(bytes), v = new DataView(bytes.buffer);
    const address = ios9 ? 0x807801E0 : 0x804F0120, at = macho_offset(image, address);
    const head = macho_offset(image, ios9 ? 0x8077FC08 : 0x804EFB3C);
    const clear = macho_offset(image, ios9 ? 0x80764D9E : 0x804DF142), size = 24 + 20 * ordered.length;
    if(at < 0 || head < 0 || clear < 0 || address + size > (ios9 ? 0x80781000 : 0x804F1000) ||
        v.getUint32(head, true) !== 0 || (ios9 ? v.getUint32(clear, true) !== 0x8000F8C0 : v.getUint16(clear, true) !== 0x60E5) || bytes.subarray(at, at + size).some(Boolean))
        throw new Error("Unexpected N94 local trust layout");
    v.setUint32(at + 20, ordered.length, true);
    for(const [i, hash] of ordered.entries()) bytes.set(hash, at + 24 + 20 * i);
    bytes.set(new SHA256().update(bytes.subarray(at + 24, at + size)).digest().subarray(0, 16), at + 4);
    v.setUint32(head, address, true);
    if(ios9) v.setUint32(clear, 0x8000F3AF, true);
    else v.setUint16(clear, 0xBF00, true);
    return bytes;
}
