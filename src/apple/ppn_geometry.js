// Two virtual PPN chips on N94, one CE per controller.
export const PPN_DATA = 16384, PPN_META = 64, PPN_PAGE = PPN_DATA + PPN_META;
export const PPN_CAUS = 2, PPN_BLOCKS_PER_CAU = 1064;
export const PPN_MLC_PAGES = 256, PPN_SLC_PAGES = 128;
export const PPN_SLOT = Math.ceil(PPN_PAGE / 512) * 512;
const PPN_CHIP_ROWS = PPN_CAUS * PPN_BLOCKS_PER_CAU * PPN_MLC_PAGES;

export function ppn_offset(bus, ce, row)
{
    if((bus !== 0 && bus !== 1) || ce !== 0 || !Number.isInteger(row) || row < 0 || row >= 2 ** 24) return -1;
    const cau = row >>> 19 & 15;
    const block = row >>> 8 & 2047;
    const page = row & 255;
    if(cau >= PPN_CAUS || block >= PPN_BLOCKS_PER_CAU || (row & 0x800000) && page >= PPN_SLC_PAGES) return -1;
    return (bus * PPN_CHIP_ROWS + (cau * PPN_BLOCKS_PER_CAU + block) * PPN_MLC_PAGES + page) * PPN_SLOT;
}

export const N94_PPN = { data: PPN_DATA, page: PPN_PAGE, slot: PPN_SLOT, block_pages: PPN_MLC_PAGES,
    buses: 2, chip_selects: 1, bytes: 2 * PPN_CHIP_ROWS * PPN_SLOT, offset: ppn_offset };
