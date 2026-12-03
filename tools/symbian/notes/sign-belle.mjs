// Re-sign the open Notes fixture with a test certificate valid at Belle's
// factory clock. Keep the original registration resources and package UID.
import { createHash, createPrivateKey, sign, X509Certificate } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { inflateSync, deflateSync } from "node:zlib";
import { inspect_sis } from "../../../src/symbian/sis.js";

const [input, executable_path, certificate_path, key_path, output] = process.argv.slice(2);
if(!output)
    throw new Error("Usage: node sign-belle.mjs <notes.sisx> <Belle.exe> <test-cert.pem> <test-key.pem> <out.sisx>");

const UID = 0xE0860505;
const ALIGN = 4;
const aligned = length => Math.ceil(length / ALIGN) * ALIGN;
function u32(number)
{
    const bytes = Buffer.alloc(4);
    bytes.writeUInt32LE(number);
    return bytes;
}
function field(type, data)
{
    return Buffer.concat([u32(type), u32(data.length), data, Buffer.alloc(aligned(data.length) - data.length)]);
}
function find(bytes, type)
{
    for(let index = 0; index < bytes.length;)
    {
        const length = bytes.readUInt32LE(index + 4), end = index + 8 + length;
        const next = aligned(end);
        if(next > bytes.length) break;
        if(bytes.readUInt32LE(index) === type) return { at: index, next, data: bytes.subarray(index + 8, end) };
        index = next;
    }
    throw new Error("Cannot find SIS field " + type);
}
function replace(bytes, type, data)
{
    const old = find(bytes, type);
    return Buffer.concat([bytes.subarray(0, old.at), field(type, data), bytes.subarray(old.next)]);
}
function replace_first_item(array, type, transform)
{
    if(array.readUInt32LE(0) !== type) throw new Error("Unexpected SIS array type");
    const end = 8 + array.readUInt32LE(4);
    if(end > array.length) throw new Error("Truncated SIS array");
    const data = transform(array.subarray(8, end));
    return Buffer.concat([u32(type), u32(data.length), data,
        Buffer.alloc(aligned(data.length) - data.length), array.subarray(aligned(end))]);
}
function compress(bytes, packed = deflateSync(bytes))
{
    const dimensions = Buffer.alloc(12);
    dimensions.writeUInt32LE(1);
    dimensions.writeBigUInt64LE(BigInt(bytes.length), 4);
    return Buffer.concat([dimensions, packed]);
}
function checksum(bytes)
{
    let crc = 0;
    for(const byte of bytes)
    {
        crc ^= byte << 8;
        for(let bit = 0; bit < 8; bit++)
            crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xFFFF;
    }
    const value = Buffer.alloc(2);
    value.writeUInt16LE(crc);
    return value;
}

const [source, executable, certificate_pem, key_pem] = await Promise.all(
    [input, executable_path, certificate_path, key_path].map(path => readFile(path)));
if((await inspect_sis(new File([source], "notes.sisx"))).uid !== UID)
    throw new Error("Expected the v86 Notes test package");
if(executable.toString("ascii", 16, 20) !== "EPOC" ||
    executable.readUInt32LE(8) !== UID || executable.readUInt32LE(128) !== UID || executable.readBigUInt64LE(136) !== 0n)
    throw new Error("Expected the v86 Notes test executable without capabilities");
const certificate = new X509Certificate(certificate_pem);
const key = createPrivateKey(key_pem);
if(key.asymmetricKeyType !== "rsa" || !certificate.checkPrivateKey(key) || !certificate.verify(certificate.publicKey))
    throw new Error("Expected a matching self-signed RSA test certificate and key");
if(Date.parse(certificate.validFrom) > Date.UTC(2012, 6, 28) || Date.parse(certificate.validTo) <= Date.now())
    throw new Error("The test certificate must cover both the factory clock and today");

const contents = find(source.subarray(16), 12).data;
const packed = find(contents, 3).data;
const original = packed.readUInt32LE(0) ? inflateSync(packed.subarray(12)) : packed.subarray(12);
const controller = find(original, 13).data;
const old_chain = find(controller, 39);
const install = find(controller, 28).data;
const packed_executable = deflateSync(executable);
const descriptions = replace_first_item(find(install, 2).data, 24, description => {
    if(find(description, 1).data.toString("utf16le") !== "!:\\sys\\bin\\v86_notes.exe")
        throw new Error("Expected the Notes executable first in the install block");
    const hash = find(description, 25);
    const attributes = Buffer.from(description.subarray(hash.next));
    if(attributes.length !== 28 || attributes.readUInt32LE(24) !== 0) throw new Error("Unexpected executable SIS attributes");
    attributes.writeBigUInt64LE(BigInt(packed_executable.length), 8);
    attributes.writeBigUInt64LE(BigInt(executable.length), 16);
    const sha1 = createHash("sha1").update(executable).digest();
    return Buffer.concat([description.subarray(0, hash.at), field(25, Buffer.concat([u32(1), field(37, sha1)])), attributes]);
});
const signed = replace(controller.subarray(0, old_chain.at), 28, replace(install, 2, descriptions));
const oid = field(38, field(1, Buffer.from("1.2.840.113549.1.1.5", "utf16le")));
const signature = Buffer.concat([oid, field(37, sign("sha1", signed, key))]);
const signatures = field(2, Buffer.concat([u32(36), u32(signature.length), signature]));
const chain = field(39, Buffer.concat([signatures, field(22, field(37, certificate.raw))]));
const new_controller = field(13, Buffer.concat([signed, chain, controller.subarray(old_chain.next)]));
const data = find(contents, 30).data;
const new_data = replace_first_item(find(data, 2).data, 31, unit => replace(unit, 2,
    replace_first_item(find(unit, 2).data, 32, entry => replace(entry, 3, compress(executable, packed_executable)))));
const new_packed = field(3, compress(new_controller));
const new_files = field(30, replace(data, 2, new_data));
const new_contents = field(12, Buffer.concat([
    field(34, checksum(new_packed)), field(35, checksum(new_files)), new_packed, new_files,
]));
const result = Buffer.concat([source.subarray(0, 16), new_contents]);
await inspect_sis(new File([result], "notes.sisx"));
await writeFile(output, result);
