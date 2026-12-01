// Local ordinary-data policy for the emulated N94. These wrappers
// preserve the original predicates for activation, tethering and other uses.
// No device identity, activation ticket or Apple certificate is supplied.
import { SHA256 } from "../image/sha256.js";
import { patch_guest_code } from "./guest_load.js";
import { macho_parse, macho_offset } from "../apple/macho.js";

export const N94_COMMCENTER = "/System/Library/Frameworks/CoreTelephony.framework/Support/CommCenter";

function branch(pc, target, link = false)
{
    const delta = target - pc - 4;
    if(delta % 2 || delta < -0x1000000 || delta >= 0x1000000) throw Error("Invalid N94 policy branch");
    const u = delta & 0x1FFFFFF, s = u >>> 24 & 1;
    const j1 = ~(u >>> 23 ^ s) & 1, j2 = ~(u >>> 22 ^ s) & 1;
    const bytes = new Uint8Array(4), v = new DataView(bytes.buffer);
    v.setUint16(0, 0xF000 | s << 10 | u >>> 12 & 1023, true);
    v.setUint16(2, (link ? 0xD000 : 0x9000) | j1 << 13 | j2 << 11 | u >>> 1 & 2047, true);
    return bytes;
}

const type_stub = (address, target, result) => new Uint8Array([
    0xdd,0xf8,0x20,0xc0,0xbc,0xf1,0x01,0x0f,0x01,0xd1,result,0x20,0x70,0x47,
    ...branch(address + 14, target),
]);
const purpose_stub = new Uint8Array(58);
for(const [i, [reg, offset]] of [[6, 0x28], [7, 0x0C], [7, 0x10], [7, 0x14], [7, 0x18]].entries())
{
    purpose_stub.set([0xD0 | reg, 0xF8, offset, 0xC0, 0xBC, 0xF1, 0, 0x0F], i * 10);
    new DataView(purpose_stub.buffer).setUint16(i * 10 + 8, 0xD100 | (54 - (i * 10 + 12)) / 2, true);
}
purpose_stub.set([1, 0x20, 0x70, 0x47], 50);
purpose_stub.set(branch(0x2240 + 54, 0x29F4A0), 54);

export const N94_CELLULAR_ROUTES = [
    { address: 0x7FF24, stub: 0x2200, target: 0x29F4A0, expected: [0x1F,0xF2,0xBC,0xFA],
        bytes: type_stub(0x2200, 0x29F4A0, 1) },
    { address: 0x80170, stub: 0x2220, target: 0x29F660, expected: [0x1F,0xF2,0x76,0xFA],
        bytes: type_stub(0x2220, 0x29F660, 0) },
    { address: 0x7B9A0, stub: 0x2240, target: 0x29F4A0, expected: [0x23,0xF2,0x7E,0xFD], bytes: purpose_stub },
    { address: 0x7E18E, stub: 0x2280, target: 0x29F4A0, expected: [0x21,0xF2,0x87,0xF9],
        bytes: new Uint8Array([0xdd,0xf8,0x10,0xc0,0xbc,0xf1,0,0x0f,0x06,0xd1,
            0xdd,0xf8,0x0c,0xc0,0xbc,0xf1,1,0x0f,1,0xd1,1,0x20,0x70,0x47,
            ...branch(0x2280 + 24, 0x29F4A0)]) },
].map(route => ({ ...route, call: branch(route.address, route.stub, true) }));

// CSIPDPManager::setInterfaceAvailability(bool, source). Only the ordinary
// interface's activation source is local policy; data, roaming and other
// availability sources still run the original map aggregation.
export const N94_IOS9_CELLULAR_INTERFACE = {
    address: 0xE38E8, stub: 0x6000,
    expected: new Uint8Array([0xF0, 0xB5, 3, 0xAF]),
    bytes: new Uint8Array([
        0xD0,0xF8,0x14,0xC0, 0xBC,0xF1,0,0x0F, 2,0xD1,
        1,0x2A, 0,0xD1, 1,0x21,
        0xF0,0xB5,3,0xAF, ...branch(0x6014, 0xE38EC),
    ]),
    call: branch(0xE38E8, 0x6000),
};

// DataSettings::activateDataSettings checks its provisioning predicate after
// collecting the requested connection mask. Only a plain Internet request
// (bit 0 alone) uses local data policy. Replay the exception-state store and
// retain the original virtual call, arguments and stack for every other mask.
export const N94_IOS9_CELLULAR_INTERNET = {
    address: 0x9EBCC4, stub: 0x6040,
    expected: new Uint8Array([0xFC, 0x95, 0x88, 0x47]),
    bytes: new Uint8Array([
        0xFC,0x95, 0xDD,0xF8,0x2C,0xC0, 0xBC,0xF1,1,0x0F, 1,0xD1,
        1,0x20,0x70,0x47, 8,0xB5,0x88,0x47,0xBD,0xE8,8,0x40,0x70,0x47,
    ]),
    call: branch(0x9EBCC4, 0x6040, true),
};

// DataConnectionInternet's provisioning override otherwise selects context -2
// before the native PDP lookup. Decline that override for local Internet data;
// the caller still selects the real context and checks its availability.
// This virtual method belongs only to DataConnectionInternet in 13G37.
export const N94_IOS9_CELLULAR_CONTEXT = {
    address: 0x9CCF00, stub: 0x6080,
    expected: new Uint8Array([0xF0, 0xB5, 3, 0xAF]),
    bytes: new Uint8Array([0, 0x20, 0x70, 0x47]),
    call: branch(0x9CCF00, 0x6080),
};

export function n94_cellular_commcenter(original, build = "10B329")
{
    const expected = build === "10B329" ? "63241d3c4d044d248a1cfeab7dbd0e2665456e116c56788436881af5204efece" :
        build === "13G37" ? "d6cbb6804937bfebf87c4b5b748bb33d25dbd7faedd34789c3e04b0d16e59bdb" : null;
    if(!expected || new SHA256().update(original).hex() !== expected)
        throw Error("Expected the original iPhone 4s " + build + " CommCenter");
    const image = macho_parse(original);
    let result = original;
    const routes = build === "13G37" ? [N94_IOS9_CELLULAR_INTERFACE, N94_IOS9_CELLULAR_INTERNET,
        N94_IOS9_CELLULAR_CONTEXT] : N94_CELLULAR_ROUTES;
    for(const route of routes)
    {
        const at = macho_offset(image, route.stub), call = macho_offset(image, route.address);
        if(at < 28 + new DataView(original.buffer, original.byteOffset).getUint32(20, true))
            throw Error("N94 cellular policy overlaps Mach-O load commands");
        result = patch_guest_code(result, at, new Uint8Array(route.bytes.length), route.bytes);
        result = patch_guest_code(result, call, new Uint8Array(route.expected), route.call);
    }
    return result;
}
