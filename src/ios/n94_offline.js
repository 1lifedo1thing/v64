// Local UI preparation for the emulated 13G37 phone, matching the offline
// N90 flow. No activation record, certificate or device identity is created.
import { SHA256 } from "../image/sha256.js";
import { macho_parse, macho_offset } from "../apple/macho.js";
import { patch_guest_code } from "./guest_load.js";

// Thumb wrappers retain the stock .hactivateoff opt-out and original tails.
// BrickState returns kCFBooleanFalse; ActivationState returns the existing
// Activated CFString. All addresses are PC-relative and survive dyld ASLR.
export const N94_OFFLINE_ROUTES = [
    { address: 0x228E0, fallback: 0x2290E, bytes: new Uint8Array([
        0xb0, 0xb5, 0x02, 0xaf, 0xfd, 0xf7, 0x8e, 0xfd, 0x38, 0xb9,
        0x49, 0xf6, 0x66, 0x60, 0xc0, 0xf2, 0x05, 0x00, 0x78, 0x44,
        0x00, 0x68, 0x00, 0x68, 0xb0, 0xbd, 0x08, 0xe0,
    ]) },
    { address: 0x22934, fallback: 0x22962, bytes: new Uint8Array([
        0x80, 0xb5, 0x6f, 0x46, 0xfd, 0xf7, 0x64, 0xfd, 0x28, 0xb9,
        0x4d, 0xf2, 0x7e, 0x20, 0xc0, 0xf2, 0x05, 0x00, 0x78, 0x44,
        0x80, 0xbd, 0x0a, 0xe0,
    ]) },
];

export function n94_offline_lockdown(original)
{
    if(new SHA256().update(original).hex() !== "fded262b8856424f364c28d7db1085b5d3726dbf7dc64f42fade64e2d2799b24")
        throw Error("Expected the original iPhone 4s 13G37 lockdownd");
    const image = macho_parse(original), first = macho_offset(image, 0x228E0), end = macho_offset(image, 0x2294C);
    const expected = original.subarray(first, end), replacement = new Uint8Array(expected);
    for(const route of N94_OFFLINE_ROUTES) replacement.set(route.bytes, macho_offset(image, route.address) - first);
    return patch_guest_code(original, first, expected, replacement);
}
