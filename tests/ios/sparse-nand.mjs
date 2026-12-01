import assert from "node:assert/strict";
import { NAND_BYTES, NAND_SLOT } from "../../src/apple/nand_geometry.js";
import { N94_PPN, N94_PPN_LEGACY, ppn_offset } from "../../src/apple/ppn_geometry.js";
import { is_sparse_ppn_header, open_sparse_nand, open_sparse_ppn } from "../../src/ios/sparse_nand.js";
import { open_sparse_blocks } from "../../src/image/sparse_blocks.js";

let file = new Uint8Array(0);
const access = {
    getSize: () => file.length,
    truncate(length) {
        const next = new Uint8Array(length);
        next.set(file.subarray(0, length));
        file = next;
    },
    read(bytes, { at }) {
        const part = file.subarray(at, at + bytes.length);
        bytes.set(part);
        return part.length;
    },
    write(bytes, { at }) { file.set(bytes, at); return bytes.length; },
};
const disk = open_sparse_nand(access, true), blank = new Uint8Array(NAND_SLOT);
const tail = NAND_BYTES - NAND_SLOT, split = 16 * NAND_SLOT - 512;
const headerSize = file.length;
disk.write(tail, blank);
assert.equal(file.length, headerSize, "erased ranges require no host allocation");
const bytes = new Uint8Array(1024).fill(0x5C);
disk.write(split, bytes); // spans two chunks
disk.write(tail, new Uint8Array(NAND_SLOT).fill(0x69));
assert.ok(file.length < 1024 ** 2, "multi-gigabyte gaps stay sparse on disk");
const reopened = open_sparse_nand(access);
assert.equal(reopened.size, NAND_BYTES);
assert.deepEqual(reopened.read(split, 1024), bytes);
assert.equal(reopened.read(tail, 1)[0], 0x69);
assert.deepEqual(reopened.read(tail - 2 * NAND_SLOT, NAND_SLOT), blank);
assert.deepEqual(reopened.read(0, NAND_SLOT), blank);
reopened.write(tail, blank);
assert.deepEqual(open_sparse_nand(access).read(tail, NAND_SLOT), blank, "erase persists across reopening");
assert.throws(() => disk.read(NAND_BYTES, 1), /Outside/);
console.log("PASS: sparse iPhone NAND persists data across chunks and chips without allocating logical gaps");

assert.equal(is_sparse_ppn_header(file.subarray(0, 8)), false, "the browser must keep packed N90 and N94 images distinct");
const ppn = open_sparse_ppn(access, true);
assert.equal(is_sparse_ppn_header(file.subarray(0, 8)), true);
assert.equal(is_sparse_ppn_header(file.subarray(0, 7)), false, "a truncated packed header cannot be imported");
const boundary = ppn_offset(1, 0, 0);
ppn.write(boundary - 512, bytes);
assert.equal(open_sparse_nand(access), null, "N94 data is distinct from the old N90 format");
const reopened_ppn = open_sparse_ppn(access);
assert.equal(reopened_ppn.size, N94_PPN.bytes);
assert.deepEqual(reopened_ppn.read(boundary - 512, bytes.length), bytes);
const last = N94_PPN.bytes - N94_PPN.slot;
assert.deepEqual(reopened_ppn.read(last, N94_PPN.slot), new Uint8Array(N94_PPN.slot));
reopened_ppn.write(last, bytes);
assert.deepEqual(open_sparse_ppn(access).read(last, bytes.length), bytes);
const legacy = open_sparse_blocks(access, { magic: new TextEncoder().encode("V86N94S1"), chunk: N94_PPN.slot * 16,
    length: N94_PPN_LEGACY.bytes, label: "legacy N94 fixture" }, true);
legacy.write(boundary, bytes);
assert.equal(is_sparse_ppn_header(file.subarray(0, 8)), true);
assert.equal(open_sparse_ppn(access).size, N94_PPN_LEGACY.bytes);
assert.deepEqual(open_sparse_ppn(access).read(boundary, bytes.length), bytes);
console.log("PASS: packed N94 NAND retains both chips and the raw reserve, and still opens earlier images");
