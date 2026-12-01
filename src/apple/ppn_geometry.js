// Two virtual PPN chips on N94, one CE per controller.
export const PPN_DATA = 16384, PPN_META = 64, PPN_PAGE = PPN_DATA + PPN_META;
export const PPN_CAUS = 2, PPN_BLOCKS_PER_CAU = 1064;
export const PPN_MLC_PAGES = 256, PPN_SLC_PAGES = 128;
export const PPN_SLOT = Math.ceil(PPN_PAGE / 512) * 512;
const PPN_CHIP_ROWS = PPN_CAUS * PPN_BLOCKS_PER_CAU * PPN_MLC_PAGES;
const PPN_FTL_BYTES = 2 * PPN_CHIP_ROWS * PPN_SLOT;
const PPN_BLOCK_BYTES = PPN_MLC_PAGES * PPN_SLOT;
export const PPN_NVRAM_FIRST_BLOCK = PPN_BLOCKS_PER_CAU, PPN_NVRAM_BLOCKS = 2;
export const PPN_NVRAM_FLAGS = 0x40000002; // Block-mapped, outside the factory BBT.

function locate_ppn_page(bus, ce, row, with_nvram)
{
    if((bus !== 0 && bus !== 1) || ce !== 0 || !Number.isInteger(row) || row < 0 || row >= 2 ** 24) return -1;
    const cau = row >>> 19 & 15;
    const block = row >>> 8 & 2047;
    const page = row & 255;
    if(cau >= PPN_CAUS || (row & 0x800000) && page >= PPN_SLC_PAGES) return -1;
    // The virtual raw boot area is outside the CAU blocks reported to the
    // stock FTL. Keep the original CAU layout and append both NVRAM banks.
    if(block >= PPN_BLOCKS_PER_CAU)
    {
        const reserve = block - PPN_NVRAM_FIRST_BLOCK;
        if(!with_nvram || cau !== 0 || reserve >= PPN_NVRAM_BLOCKS) return -1;
        return PPN_FTL_BYTES + (bus * PPN_NVRAM_BLOCKS + reserve) * PPN_BLOCK_BYTES + page * PPN_SLOT;
    }
    return (bus * PPN_CHIP_ROWS + (cau * PPN_BLOCKS_PER_CAU + block) * PPN_MLC_PAGES + page) * PPN_SLOT;
}

function ppn_geometry(bytes, with_nvram)
{
    return { data: PPN_DATA, page: PPN_PAGE, slot: PPN_SLOT, block_pages: PPN_MLC_PAGES,
        buses: 2, chip_selects: 1, bytes, offset: (bus, ce, row) => locate_ppn_page(bus, ce, row, with_nvram) };
}

export const N94_PPN_LEGACY = ppn_geometry(PPN_FTL_BYTES, false);
export const N94_PPN = ppn_geometry(PPN_FTL_BYTES + 2 * PPN_NVRAM_BLOCKS * PPN_BLOCK_BYTES, true);
export const ppn_offset = N94_PPN.offset;

export function n94_ppn_geometry(size)
{
    if(size === N94_PPN.bytes) return N94_PPN;
    if(size === N94_PPN_LEGACY.bytes) return N94_PPN_LEGACY;
}

export function ppn_upgrade_nvram_partition(page)
{
    // Recognize the older v86-generated table before redirecting its NVRAM
    // partition. The original physical blocks can hold live FTL records.
    const table = new DataView(page.buffer, page.byteOffset, page.byteLength);
    if(table.getUint32(0, true) === 0x4772646E &&
        table.getUint32(12, true) === 9 &&
        table.getUint32(0x224, true) === 0xDEADCAFE &&
        table.getUint32(0x420, true) === 0x6E76726D &&
        table.getUint32(0x424, true) === 8 &&
        table.getUint32(0x428, true) === 2 &&
        table.getUint32(0x42C, true) === 2 &&
        table.getUint32(0x440, true) === 0x66737973 &&
        table.getUint32(0x444, true) === 16 &&
        table.getUint32(0x448, true) === PPN_CAUS * PPN_BLOCKS_PER_CAU - 16 &&
        table.getUint32(0x44C, true) === 6)
    {
        table.setUint32(0x424, PPN_NVRAM_FIRST_BLOCK, true);
        table.setUint32(0x42C, PPN_NVRAM_FLAGS, true);
    }
}
