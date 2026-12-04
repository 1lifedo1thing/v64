import { sha256_hex } from "../image/sha256.js";

// ARM hook assembled from tools/symbian/syborg-belle-audio-clock.S.
const CLOCK_CODE = [
    0xE3510008, 0x0A000005, 0xE3510007, 0x0A000009, 0xE3510009, 0x0A000016,
    0xE1A0C00D, 0xE59FF0B4, 0xE59DC000, 0xE59C1004, 0xE59FC0A4, 0xE58C1004,
    0xE3A00000, 0xE12FFF1E, 0xE92D4070, 0xE24DD008, 0xE1A04000, 0xE1A05002,
    0xE59F6084, 0xE596C00C, 0xE35C0000, 0x1A000003, 0xE59FC080, 0xE12FFF3C,
    0xE5860004, 0xE596C008, 0xE1A00004, 0xE1A01005, 0xEA00000D, 0xE92D4070,
    0xE24DD008, 0xE1A04000, 0xE1A05003, 0xE1A01002, 0xE59F6044, 0xE596C000,
    0xE28FE000, 0xEA000008, 0xE3500000, 0x1A000004, 0xE1A00004, 0xE1A01005,
    0xE596C004, 0xE28FE000, 0xEA000001, 0xE28DD008, 0xE8BD8070, 0xE58DC004,
    0xE3A0C000, 0xE58DC000, 0xE28D2004, 0xE3A03004, 0xE59FF004, 0xC600E024,
    0x81FCF898, 0x81FD0EBC, 0x81E41DC4,
];
const DRIVER = 0x1FCE848, DRIVER_SIZE = 0x3FD0;
const DRIVER_HASH = "4e091a6690e0eb20a0d025feb28b92d7c1869fcd66f3307968be2703ed2ba9ec";
const ENTRY = 0x1FCF894, SHIM = 0x2379200;

export function enable_syborg_belle_audio_clock(rom, xip)
{
    const base = xip.header.rom_base;
    const view = new DataView(rom.buffer, rom.byteOffset, rom.byteLength);
    const kernel = xip.images.get(xip.directory.files.get("sys/bin/ekern.exe")?.address);
    const driver = xip.images.get(xip.directory.files.get("sys/bin/aamdaifdriver.ldd")?.address);
    const end = SHIM + CLOCK_CODE.length * 4;
    const overlaps = (start, limit) => start < base + end && limit > base + SHIM;
    if(!kernel || kernel.export_count < 452 || view.getUint32(kernel.exp + 451 * 4, true) !== 0x81E41DC4 ||
        driver?.code !== base + DRIVER || driver.code_size !== DRIVER_SIZE ||
        sha256_hex(rom.subarray(DRIVER, DRIVER + DRIVER_SIZE)) !== DRIVER_HASH ||
        end > rom.length || rom.subarray(SHIM, end).some(byte => byte !== 0) ||
        xip.directory.ranges.some(({ start, end }) => overlaps(start, end)) ||
        [...xip.directory.files.values()].some(({ address, size, attr }) =>
            overlaps(address, address + size + (attr & 0x80 ? 0x78 : 0))))
        throw new Error("Nokia Belle audio requires the reference MdaifDriver and ROM layout");

    view.setUint32(ENTRY, 0xEA000000 | ((SHIM - ENTRY - 8) >> 2 & 0xFFFFFF), true);
    CLOCK_CODE.forEach((word, index) => view.setUint32(SHIM + index * 4, word, true));
}
