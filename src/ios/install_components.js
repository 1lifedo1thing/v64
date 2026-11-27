import { SHA256 } from "../image/sha256.js";
import { link_guest_gles, patch_guest_code, cdhashes } from "./guest_load.js";
import { macho_parse } from "../apple/macho.js";

export const INSTALL_DAEMON = "/usr/libexec/installd";
export const INSTALL_POLICY = "/usr/lib/libv86install.dylib";
export const INSTALL_AGENT = "/usr/lib/v86-app-agent";
export const INSTALL_BOOTSTRAP = "/usr/lib/libv86appbootstrap.dylib";

function thumb_branch(pc, target, exchange = false)
{
    const delta = target - (exchange ? (pc + 4) & ~3 : pc + 4);
    if(delta % (exchange ? 4 : 2) || delta < -0x1000000 || delta >= 0x1000000)
        throw Error("Invalid installation policy branch");
    const u = delta & 0x1FFFFFF, s = u >>> 24 & 1;
    const bytes = new Uint8Array(4), v = new DataView(bytes.buffer);
    v.setUint16(0, 0xF000 | s << 10 | u >>> 12 & 1023, true);
    v.setUint16(2, (exchange ? 0xC000 : 0x9000) | (~(u >>> 23 ^ s) & 1) << 13 |
        (~(u >>> 22 ^ s) & 1) << 11 | u >>> 1 & 2047, true);
    return bytes;
}

function ios9_signer_description(original)
{
    // performValidationWithError: has already accepted libmis's result.
    // A valid local ad-hoc signature has no certificate data. Give only
    // that case an owned CFString description. Non-null certificates take
    // the unchanged parsing/summary path, including all failure returns.
    // Use verified zero padding in the executable __TEXT header page.
    const stub = new Uint8Array(60);
    stub.set([0,0x2c,1,0xd0]);                         // cmp r4,0; beq nil
    stub.set(thumb_branch(0x7004, 0x477f0), 4);        // native certificate
    stub.set([0xcd,0xf8,0x40,0xb0,0,0x20,6,0xa1,
        0x40,0xf2,0,0x12,0xc0,0xf6,0,2], 8);        // save r11; CFString args
    stub.set(thumb_branch(0x7018, 0xa3d04, true), 24); // CFStringCreateWithCString
    stub.set([0x80,0x46,0x4f,0xf0,1,0x0a], 28);       // r8=description; ad-hoc=1
    stub.set(thumb_branch(0x7022, 0x4784e), 34);
    stub.set([0,0xbf], 38);
    stub.set(new TextEncoder().encode("v86 local ad-hoc\0"), 40);
    let patched = patch_guest_code(original, 0x3000, new Uint8Array(stub.length), stub);
    patched = patch_guest_code(patched, 0x437ec, Uint8Array.of(0,0x2c,0x1f,0xd0),
        thumb_branch(0x477ec, 0x7000));
    return patched;
}

export function check_install_components(components)
{
    for(const [key, type, id] of [["agent", 2, null], ["policy", 6, INSTALL_POLICY], ["bootstrap", 6, INSTALL_BOOTSTRAP]])
    {
        const bytes = components?.[key];
        if(!(bytes instanceof Uint8Array) || bytes.length > (2 << 20)) throw new Error("Missing iPhone installation component: " + key);
        const image = macho_parse(bytes);
        if(image.is64 || image.cputype !== 12 || image.filetype !== type || id && image.id !== id)
            throw new Error("Incorrect iPhone installation component: " + key);
        cdhashes(bytes);
    }
    return components;
}

export function link_install_policy(original, build = "10B329")
{
    if(build === "13G37")
    {
        if(new SHA256().update(original).hex() !== "ec2af7e7daff3b56d06e0cf9b5a5da69fee3104afb93e9f7516e5dec2f89ddc7")
            throw new Error("Expected the stock N94 13G37 installation daemon");
        return link_guest_gles(ios9_signer_description(original), INSTALL_POLICY);
    }
    if(build !== "10B329") throw new Error("Unsupported iPhone installation daemon build");
    if(new SHA256().update(original).hex() !== "d8deaeabb4d7335c3facc77e7b692150e8e6878d2d6b2427365dc07e3d1720e9")
        throw new Error("Expected the stock N90 10B329 installation daemon");
    // Native libmis returns SigningID/Entitlements for valid ad-hoc code,
    // with no signer certificate. Preserve that dictionary. installd's
    // install map requires a non-null signer *description*. Supply an
    // explicit local ad-hoc label, without inventing a signing certificate.
    // Actual certificates keep the original parsing/subject-summary path.
    // Thumb VA 0x1157c: cbnz r1,0x115ac; else create a CFString through
    // the existing 0x6cd38 stub, store it in the owned summary output,
    // and continue at 0x1163a. Signature errors return before this block.
    const replacement=new Uint8Array(48);
    replacement.set([0xb1,0xb9,0x04,0xa1,0x28,0x46,0x5b,0xf0,0xda,0xeb,0x03,0x99,0x08,0x60,0x56,0xe0,0,0xbf,0,0xbf]);
    replacement.set(new TextEncoder().encode("v86 local ad-hoc\0"),20);
    const patched=patch_guest_code(original,0x1057c,original.subarray(0x1057c,0x105ac),replacement);
    return link_guest_gles(patched, INSTALL_POLICY);
}
