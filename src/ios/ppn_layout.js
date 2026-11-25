import { PPN_CAUS, PPN_BLOCKS_PER_CAU, PPN_MLC_PAGES, PPN_META, PPN_PAGE,
    PPN_NVRAM_FIRST_BLOCK, PPN_NVRAM_BLOCKS, PPN_NVRAM_FLAGS } from "../apple/ppn_geometry.js";
import { physical_partitions } from "./nand_layout.js";
import { NAND_PARTITION_BLOCK_MAPPED } from "../apple/nand_geometry.js";

// The stock partition scheme uses these Grdn copies to format a new device.
// Put the writable NVRAM banks in the raw reserve beyond the FTL geometry.
export function ppn_partition_table()
{
    const page = new Uint8Array(PPN_PAGE).fill(255), table = new DataView(page.buffer);
    page.set(physical_partitions().subarray(0, 1536));
    const blocks = PPN_CAUS * PPN_BLOCKS_PER_CAU;
    const geometry = [1, 2, blocks, PPN_MLC_PAGES, 32, PPN_META, 6];
    geometry.forEach((value, index) => table.setUint32(0x208 + index * 4, value, true));
    const partitions = [
        ["boot", 0, 1, NAND_PARTITION_BLOCK_MAPPED], ["plog", 4, 4, NAND_PARTITION_BLOCK_MAPPED],
        ["nvrm", PPN_NVRAM_FIRST_BLOCK, PPN_NVRAM_BLOCKS, PPN_NVRAM_FLAGS], ["firm", 10, 1, 0x308],
        ["fsys", 16, blocks - 16, 6], ["scfg", 0, 1, 1],
        ["diag", 0, 1, 1], ["fbbt", 0, 1, 1],
    ];
    partitions.forEach(([name, start, count, flags], index) => {
        const at = 0x400 + index * 16;
        for(let i = 0; i < 4; i++) page[at + i] = name.charCodeAt(3 - i);
        table.setUint32(at + 4, start, true);
        table.setUint32(at + 8, count, true);
        table.setUint32(at + 12, flags, true);
    });
    return page;
}
