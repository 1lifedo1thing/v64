// Packed iPhone NAND for browser storage. Only written ranges grow the file.
import { NAND_BYTES, NAND_SLOT } from "../apple/nand_geometry.js";
import { N94_PPN, N94_PPN_LEGACY } from "../apple/ppn_geometry.js";
import { open_sparse_blocks } from "../image/sparse_blocks.js";

const geometry = {
    magic: new TextEncoder().encode("V86N90S1"), chunk: NAND_SLOT * 16,
    length: NAND_BYTES, label: "iPhone NAND",
};
const ppn_geometry = {
    magic: new TextEncoder().encode("V86N94S2"), chunk: N94_PPN.slot * 16,
    length: N94_PPN.bytes, label: "iPhone 4s NAND",
};
const legacy_ppn_geometry = { ...ppn_geometry,
    magic: new TextEncoder().encode("V86N94S1"), length: N94_PPN_LEGACY.bytes,
};

export function open_sparse_nand(access, create = false)
{
    return open_sparse_blocks(access, geometry, create);
}

export function open_sparse_ppn(access, create = false)
{
    return open_sparse_blocks(access, ppn_geometry, create) ||
        open_sparse_blocks(access, legacy_ppn_geometry);
}

export function is_sparse_ppn_header(bytes)
{
    return Boolean(sparse_ppn_size(bytes));
}

export function sparse_ppn_size(bytes)
{
    const format = [ppn_geometry, legacy_ppn_geometry].find(({ magic }) => magic.every((byte, index) => bytes[index] === byte));
    return format?.length;
}
