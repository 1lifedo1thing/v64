// SPDX-License-Identifier: BSD-2-Clause
// Reuse the Notes test package's SIS encoding and Series60 dependency.
// Supply the separately built executable, resources and test signer.
import { createHash, createPrivateKey, sign, X509Certificate } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { deflateSync, inflateSync } from "node:zlib";
import { inspect_sis } from "../../../src/symbian/sis.js";

const [template, artifacts, cert_path, key_path, output, stem = "v86_scene", app_name = "v86 3D Lab",
    uid_text = "0xE0860606"] = process.argv.slice(2);
if(!output || !/^[a-z][a-z0-9_]*$/.test(stem) || !/^0x[0-9a-f]{8}$/i.test(uid_text) || !app_name)
    throw new Error("Usage: node package.mjs <notes.sisx> <app-build-dir> <test-cert.pem> <test-key.pem> <out.sisx> [stem name uid]");

const UID = Number(uid_text);
const align = n => Math.ceil(n / 4) * 4;
const words = (...values) => {
    const bytes = Buffer.alloc(values.length * 4);
    values.forEach((value, index) => bytes.writeUInt32LE(value, index * 4));
    return bytes;
};
const string = value => Buffer.from(value, "utf16le");
const concat = Buffer.concat;
const field = (type, bytes) => concat([words(type, bytes.length), bytes, Buffer.alloc(align(bytes.length) - bytes.length)]);

function find(bytes, type)
{
    for(let at = 0; at + 8 <= bytes.length;)
    {
        const end = at + 8 + bytes.readUInt32LE(at + 4), next = align(end);
        if(next > bytes.length) break;
        if(bytes.readUInt32LE(at) === type) return { at, next, data: bytes.subarray(at + 8, end) };
        at = next;
    }
    throw new Error("Missing SIS field " + type);
}

function replace(bytes, type, data)
{
    const old = find(bytes, type);
    return concat([bytes.subarray(0, old.at), field(type, data), bytes.subarray(old.next)]);
}

function map_array(bytes, type, transform)
{
    if(bytes.readUInt32LE(0) !== type) throw new Error("Unexpected SIS array type");
    const items = [words(type)];
    for(let at = 4, index = 0; at < bytes.length; index++)
    {
        const end = at + 4 + bytes.readUInt32LE(at);
        if(end > bytes.length) throw new Error("Truncated SIS array");
        const item = transform(bytes.subarray(at + 4, end), index);
        items.push(words(item.length), item, Buffer.alloc(align(item.length) - item.length));
        at = align(end);
    }
    return concat(items);
}

function compressed(bytes, packed = deflateSync(bytes))
{
    const size = Buffer.alloc(12);
    size.writeUInt32LE(1);
    size.writeBigUInt64LE(BigInt(bytes.length), 4);
    return concat([size, packed]);
}

function crc(bytes)
{
    let value = 0;
    for(const byte of bytes)
    {
        value ^= byte << 8;
        for(let bit = 0; bit < 8; bit++) value = ((value << 1) ^ (value & 0x8000 ? 0x1021 : 0)) & 0xFFFF;
    }
    return value;
}

function checksum(bytes)
{
    const result = Buffer.alloc(2);
    result.writeUInt16LE(crc(bytes));
    return result;
}

const [source, cert_buffer, key_buffer, ...files] = await Promise.all([
    template, cert_path, key_path, ...[".exe", "_reg.rsc", "_loc.rsc"].map(suffix => join(artifacts, stem + suffix)),
].map(path => readFile(path)));
const executable = files[0];
if((await inspect_sis(new File([source], "notes.sisx"))).uid !== 0xE0860505 || executable.toString("ascii", 16, 20) !== "EPOC" ||
    executable.readUInt32LE(8) !== UID || executable.readUInt32LE(128) !== UID || executable.readBigUInt64LE(136) !== 0n)
    throw new Error("Expected the v86 Notes template and an executable with the matching UID and no capabilities");
if(files[1].readUInt32LE(8) !== UID) throw new Error("The app registration resource UID differs");
const certificate = new X509Certificate(cert_buffer), key = createPrivateKey(key_buffer);
if(key.asymmetricKeyType !== "rsa" || !certificate.checkPrivateKey(key) || !certificate.verify(certificate.publicKey) ||
    Date.parse(certificate.validFrom) > Date.UTC(2012, 6, 28) || Date.parse(certificate.validTo) <= Date.now())
    throw new Error("Expected a matching self-signed RSA test certificate valid at Belle's factory clock and today");

const header = Buffer.from(source.subarray(0, 16));
header.writeUInt32LE(UID, 8);
const checked = [...header.subarray(0, 12)];
header.writeUInt16LE(crc(checked.filter((_, i) => !(i & 1))), 12);
header.writeUInt16LE(crc(checked.filter((_, i) => i & 1)), 14);
const content = find(source.subarray(16), 12).data;
const packed_control = find(content, 3).data;
const controller = find(inflateSync(packed_control.subarray(12)), 13).data;
const old_signature = find(controller, 39);
const info = find(controller, 14).data;
const names = map_array(find(info, 2).data, 1, () => string(app_name));
const scene_info = replace(replace(info, 9, words(UID)), 2, names);
const install = find(controller, 28).data;
const packed_files = files.map(bytes => deflateSync(bytes));
const descriptions = map_array(find(install, 2).data, 24, (bytes, index) => {
    const target = find(bytes, 1).data.toString("utf16le");
    const hash = find(bytes, 25);
    const attributes = Buffer.from(bytes.subarray(hash.next));
    if(!target.includes("v86_notes") || attributes.length !== 28 || attributes.readUInt32LE(24) !== index || !files[index])
        throw new Error("Unexpected Notes template installation layout");
    attributes.writeBigUInt64LE(BigInt(packed_files[index].length), 8);
    attributes.writeBigUInt64LE(BigInt(files[index].length), 16);
    const digest = createHash("sha1").update(files[index]).digest();
    const description = concat([bytes.subarray(0, hash.at), field(25, concat([words(1), field(37, digest)])), attributes]);
    return replace(description, 1, string(target.replace("v86_notes", stem)));
});
const signed = replace(replace(controller.subarray(0, old_signature.at), 14, scene_info), 28, replace(install, 2, descriptions));
const oid = field(38, field(1, string("1.2.840.113549.1.1.5")));
const signature = concat([oid, field(37, sign("sha1", signed, key))]);
const signatures = field(2, concat([words(36, signature.length), signature]));
const chain = field(39, concat([signatures, field(22, field(37, certificate.raw))]));
const scene_controller = field(13, concat([signed, chain, controller.subarray(old_signature.next)]));
const data = find(content, 30).data;
const data_units = map_array(find(data, 2).data, 31, unit => replace(unit, 2,
    map_array(find(unit, 2).data, 32, (entry, index) => replace(entry, 3, compressed(files[index], packed_files[index])))));
const new_data = field(30, replace(data, 2, data_units));
const new_controller = field(3, compressed(scene_controller));
const result = concat([header, field(12, concat([field(34, checksum(new_controller)), field(35, checksum(new_data)), new_controller, new_data]))]);
if((await inspect_sis(new File([result], "scene.sisx"))).uid !== UID) throw new Error("Invalid scene package UID");
await writeFile(output, result);
