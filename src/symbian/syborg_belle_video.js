import { latin1 } from "../android/bytes.js";
import { sha256_hex } from "../image/sha256.js";
import { find_rofs_file } from "./firmware_partitions.js";

// qembian GCE backend in the reference RM-596 kernel. The inlined format
// lookup is assembled from tools/symbian/syborg-belle-video-format.S.
const GCE = 0x300000, GCE_SIZE = 12158, FORMAT_LOOKUP = 0x1594;
const FORMAT_CODE = [
    0xE59F103C, 0xE1500001, 0x03A01007, 0x0A00000E, 0xE59F1028, 0xE0400001,
    0xE3500008, 0x03A01003, 0x0A000009, 0xE3100001, 0x13E01000, 0x1A000006,
    0xE3500004, 0x91A010A0, 0x83E01000, 0xEA000002, 0x10275496, 0x10273769, 0,
];

export function enable_belle_video_surface(rom)
{
    if(sha256_hex(rom.subarray(GCE, GCE + GCE_SIZE)) !==
        "e4c99b51f526a37c6a548aac8da3460d516d782f0b14ce0617478382a005a376")
        throw new Error("Belle video requires the reference GCE backend");
    const code = new DataView(rom.buffer, rom.byteOffset + GCE + FORMAT_LOOKUP, FORMAT_CODE.length * 4);
    FORMAT_CODE.forEach((word, index) => code.setUint32(index * 4, word, true));
}

// Helix selects the ARM decoder for small MPEG-4 pictures and VideoCore for
// larger ones. Both paths use the stock NGA postprocessor and MMF audio clock.
export function configure_belle_helix(rofs1)
{
    const config = find_rofs_file(rofs1, "resource/R1_Mobile_4_0_Platform.cfg");
    const bytes = config && rofs1.subarray(config.offset, config.offset + config.size);
    if(!bytes || sha256_hex(bytes) !== "4c7d9df9f3ab099b38b6069fbec74329a57c6483feb2da0830b3e6885314623c")
        throw new Error("Unexpected Belle video codec rules");
    const rules = latin1(bytes);
    const arm_decoder = new TextEncoder().encode("0x10206674");
    for(const match of rules.matchAll(/0x10204C20/g)) bytes.set(arm_decoder, match.index);
}
