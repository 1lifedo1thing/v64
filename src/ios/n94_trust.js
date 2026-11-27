// Per-build local trust nodes authorize only the supplied signed code.
import { SHA256 } from "../image/sha256.js";
import { macho_parse, macho_offset } from "../apple/macho.js";

export function n94_trust_layout(build)
{
    if(!["10B329", "13G37"].includes(build)) throw new Error("Unsupported iPhone 4s trust build");
    const ios9 = build === "13G37", address = ios9 ? 0x807801E0 : 0x804F0120, end = ios9 ? 0x80781000 : 0x804F1000;
    return { build, address, end, head: ios9 ? 0x8077FC08 : 0x804EFB3C, clear: ios9 ? 0x80764D9E : 0x804DF142,
        original_clear: ios9 ? 0x8000F8C0 : 0x60E5, patched_clear: ios9 ? 0x8000F3AF : 0xBF00,
        clear_bytes: ios9 ? 4 : 2, capacity: Math.floor((end - address - 24) / 20),
        fingerprint: ios9 ? "26418340b40613777a60cf2c12ddae2d148d9fe19c22bab475e450bdb4bf4c28" :
            "f4013bc0d9483418f57114c12e70763203d1b2726f749663458a322079f96ec9" };
}

function offsets(bytes, layout)
{
    let image;
    try { image = macho_parse(bytes); }
    catch { throw new Error("Expected the original iPhone 4s " + layout.build + " kernel baseline"); }
    const at = macho_offset(image, layout.address), head = macho_offset(image, layout.head), clear = macho_offset(image, layout.clear);
    if(at < 0 || head < 0 || clear < 0 || at + layout.end - layout.address > bytes.length)
        throw new Error("Unexpected N94 local trust addresses");
    return { at, head, clear };
}
const get_clear = (view, at, layout) => layout.clear_bytes === 4 ? view.getUint32(at, true) : view.getUint16(at, true);
const set_clear = (view, at, value, layout) => layout.clear_bytes === 4 ? view.setUint32(at, value, true) : view.setUint16(at, value, true);

// Restore only our bounded trust node and initialization instruction, then
// authenticate the entire original kernel before accepting an updated list.
export function n94_kernel_baseline(input, build = "10B329")
{
    const bytes = new Uint8Array(input instanceof Uint8Array ? input : new Uint8Array(input));
    const layout = n94_trust_layout(build);
    if(new SHA256().update(bytes).hex() === layout.fingerprint) return bytes;
    const { at, head, clear } = offsets(bytes, layout), view = new DataView(bytes.buffer), count = view.getUint32(at + 20, true);
    if(view.getUint32(head, true) !== layout.address || view.getUint32(at, true) !== 0 || count > layout.capacity ||
        get_clear(view, clear, layout) !== layout.patched_clear)
        throw new Error("Unrecognized N94 kernel trust modifications");
    bytes.fill(0, at, at + 24 + count * 20);
    view.setUint32(head, 0, true); set_clear(view, clear, layout.original_clear, layout);
    if(new SHA256().update(bytes).hex() !== layout.fingerprint)
        throw new Error("Expected the original iPhone 4s " + build + " kernel baseline");
    return bytes;
}

export function n94_kernel_hashes(input, build = "10B329")
{
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    n94_kernel_baseline(bytes, build);
    const { at, head } = offsets(bytes, n94_trust_layout(build)), view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return !view.getUint32(head, true) ? [] : Array.from({ length: view.getUint32(at + 20, true) },
        (_, i) => bytes.slice(at + 24 + 20 * i, at + 44 + 20 * i));
}

export function n94_trust_kernel(input, hashes, build = "10B329")
{
    const original = n94_kernel_baseline(input, build), layout = n94_trust_layout(build);
    const unique = new Map();
    for(const hash of hashes)
    {
        if(!(hash instanceof Uint8Array) || hash.length !== 20) throw new Error("Invalid N94 code hash");
        unique.set([...hash].map(b => b.toString(16).padStart(2, "0")).join(""), hash);
    }
    const ordered = [...unique.keys()].sort().map(key => unique.get(key));
    const bytes = new Uint8Array(original), v = new DataView(bytes.buffer), { at, head, clear } = offsets(bytes, layout);
    const { address } = layout, size = 24 + 20 * ordered.length;
    if(ordered.length > layout.capacity || v.getUint32(head, true) !== 0 ||
        get_clear(v, clear, layout) !== layout.original_clear || bytes.subarray(at, at + size).some(Boolean))
        throw new Error("Unexpected N94 local trust layout");
    v.setUint32(at + 20, ordered.length, true);
    for(const [i, hash] of ordered.entries()) bytes.set(hash, at + 24 + 20 * i);
    bytes.set(new SHA256().update(bytes.subarray(at + 24, at + size)).digest().subarray(0, 16), at + 4);
    v.setUint32(head, address, true);
    set_clear(v, clear, layout.patched_clear, layout);
    return bytes;
}
