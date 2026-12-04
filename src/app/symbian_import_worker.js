// Verify build artifacts and write them to OPFS without blocking the page.
import { equals } from "../android/bytes.js";
import { SHA256, sha256_hex } from "../image/sha256.js";
import { download_symbian_asset, open_symbian_archive, SymbianDownloadError } from "./symbian_archive.js";
import { compose_syborg_artifacts, syborg_components_limit, syborg_components_name } from "../symbian/syborg_compose.js";
import { identify_syborg_firmware, verify_syborg_firmware } from "../symbian/syborg_firmware.js";
import {
    parse_syborg_manifest, validate_syborg_artifacts, SYBORG_MANIFEST_MAX_BYTES, SYBORG_MANIFEST_NAME,
} from "../symbian/syborg_import.js";
import { find_syborg_profile, SYBORG_N8_PROFILE, SYBORG_PROFILE } from "../symbian/syborg_profile.js";
import { n8_mass_memory_extents } from "../symbian/n8_mass_memory.js";

const CHUNK = 1024 * 1024;

function progress(text)
{
    globalThis.postMessage({ progress: text });
}

function find_entry(entries, name, optional = false)
{
    const matches = entries.filter(entry => entry.name === name);
    if(matches.length > 1) throw new Error("The firmware archive contains more than one " + name);
    if(!optional && !matches.length) throw new Error("The firmware archive is missing " + name);
    return matches[0];
}

async function read_build(archive, manifest_entry, expected)
{
    if(manifest_entry.size > SYBORG_MANIFEST_MAX_BYTES) throw new Error("manifest.json exceeds the size limit");
    const [manifest] = archive.extract([manifest_entry]);
    const info = parse_syborg_manifest(manifest, expected);
    const profile = find_syborg_profile(info.profile);
    const siblings = archive.entries.filter(entry => entry.directory === manifest_entry.directory);
    const records = { ...info.files, composition: info.build.composition };
    const roles = ["rom", "rofs", "devicetree", "composition"];
    if(profile !== SYBORG_N8_PROFILE) roles.push("c_seed");
    const entries = roles.map(role => {
        const record = records[role];
        const entry = find_entry(siblings, record.name);
        if(entry.size !== record.bytes) throw new Error("Wrong size for " + entry.name);
        return entry;
    });
    const blank_belle = profile === SYBORG_N8_PROFILE && info.c_seed === "blank";
    const c_seed = profile === SYBORG_N8_PROFILE && find_entry(siblings, records.c_seed.name, blank_belle);
    if(c_seed && c_seed.size !== records.c_seed.bytes) throw new Error("Wrong size for " + c_seed.name);
    const files = archive.extract(entries);
    const inputs = Object.fromEntries(roles.map((role, index) => [role, files[index]]));
    // Either Belle seed needs its own extraction batch under the 256 MiB limit.
    if(c_seed) [inputs.c_seed] = archive.extract([c_seed]);
    progress("Verifying the firmware build…");
    await validate_syborg_artifacts(manifest, inputs, expected);
    // Represent the verified Belle blank image sparsely when writing it to OPFS.
    if(blank_belle) delete inputs.c_seed;
    return { ...inputs, manifest };
}

async function read_original_firmware(archive, expected)
{
    const profile = identify_syborg_firmware(archive.entries.map(entry => entry.name), expected);
    const roles = [];
    const entries = [];
    for(const [role, file] of Object.entries(profile.firmware_files))
    {
        const entry = find_entry(archive.entries, file.name, role === "uda");
        if(!entry) continue;
        if(entry.size !== file.bytes) throw new Error("Wrong size for " + entry.name);
        entries.push(entry);
        roles.push(role);
    }
    progress(`Extracting ${profile.name} firmware…`);
    // N8 system partitions fit in one extraction. Its factory user partition needs a separate batch.
    const uda_index = profile === SYBORG_N8_PROFILE ? roles.indexOf("uda") : -1;
    const files = archive.extract(entries.filter((entry, index) => index !== uda_index));
    if(uda_index >= 0) files.splice(uda_index, 0, ...archive.extract([entries[uda_index]]));
    const inputs = Object.fromEntries(roles.map((role, index) => [role, { name: entries[index].name, bytes: files[index] }]));
    progress("Verifying the original firmware…");
    const firmware = verify_syborg_firmware(inputs, profile);
    progress(`Downloading the ${profile.name} assembly components…`);
    const components = await download_symbian_asset(syborg_components_name(profile), syborg_components_limit(profile));
    progress(`Preparing the ${profile.name} system images…`);
    return compose_syborg_artifacts(components, firmware);
}

async function read_syborg_package(file, expected)
{
    progress("Opening the firmware archive…");
    const archive = await open_symbian_archive(file);
    const manifest_entry = find_entry(archive.entries, SYBORG_MANIFEST_NAME, true);
    const { manifest, rom, rofs, devicetree, c_seed } = manifest_entry ?
        await read_build(archive, manifest_entry, expected) : await read_original_firmware(archive, expected);
    const info = parse_syborg_manifest(manifest, expected);
    const images = { manifest: { name: SYBORG_MANIFEST_NAME, size: manifest.length, sha256: sha256_hex(manifest), bytes: manifest } };
    for(const [role, bytes] of Object.entries({ rom, rofs, devicetree, phone: c_seed }))
    {
        const record = info.files[role === "phone" ? "c_seed" : role];
        images[role] = { name: record.name, size: record.bytes, sha256: record.sha256, bytes };
    }
    if(info.profile === SYBORG_N8_PROFILE.id)
    {
        const formatted = info.c_seed === "factory";
        images.mass = { name: "Mass memory (E:)", size: SYBORG_N8_PROFILE.default_card_size,
            sha256: formatted ? SYBORG_N8_PROFILE.formatted_mass_sha256 : SYBORG_N8_PROFILE.blank_mass_sha256,
            extents: formatted ? n8_mass_memory_extents() : [] };
    }
    const media = Object.fromEntries(Object.entries(images).map(([role, { size, sha256 }]) => [role, { size, sha256 }]));
    return { images, result: { media, manifest: file.name, profile: info.profile, firmware_version: info.firmware_version, seed: info.c_seed } };
}

async function write_images(images, ids)
{
    let directory = await navigator.storage.getDirectory();
    for(const name of ["v86", "disks"]) directory = await directory.getDirectoryHandle(name, { create: true });
    const chunk = new Uint8Array(CHUNK);
    for(const [role, image] of Object.entries(images))
    {
        const id = ids[role];
        if(typeof id !== "string" || !/^[a-f0-9-]+-symbian-(?:manifest|rom|rofs|devicetree|phone|mass)$/.test(id) ||
            !id.endsWith("-" + role))
        {
            throw new Error("Invalid firmware import destination");
        }
        const file = await directory.getFileHandle(id + ".img", { create: true });
        const store = await file.createSyncAccessHandle();
        try
        {
            progress("Writing " + image.name + "…");
            store.truncate(0);
            for(let at = 0; at < (image.bytes?.length || 0); at += CHUNK)
            {
                const bytes = image.bytes.subarray(at, at + CHUNK);
                if(store.write(bytes, { at }) !== bytes.length) throw new Error("Short write to " + image.name);
            }
            store.truncate(image.size);
            for(const { at, bytes } of image.extents || [])
                if(store.write(bytes, { at }) !== bytes.length) throw new Error("Short write to " + image.name);
            store.flush();
            if(store.getSize() !== image.size) throw new Error("Unexpected stored size for " + image.name);
            // The rest of the new 8 GiB E: is a sparse, zero-filled extent.
            if(image.extents)
            {
                for(const { at, bytes } of image.extents)
                {
                    const stored = chunk.subarray(0, bytes.length);
                    if(store.read(stored, { at }) !== bytes.length || !equals(stored, bytes))
                        throw new Error("Stored FAT32 metadata mismatch for " + image.name);
                }
                continue;
            }
            progress("Verifying the stored " + image.name + "…");
            const hash = new SHA256();
            for(let at = 0; at < image.size; at += CHUNK)
            {
                const bytes = chunk.subarray(0, Math.min(CHUNK, image.size - at));
                if(store.read(bytes, { at }) !== bytes.length) throw new Error("Short read of " + image.name);
                hash.update(bytes);
            }
            if(hash.hex() !== image.sha256) throw new Error("Stored firmware checksum mismatch for " + image.name);
        }
        finally
        {
            store.close();
        }
    }
}

globalThis.onmessage = async ({ data }) =>
{
    try
    {
        if(data.op !== "check-syborg" && data.op !== "import-syborg") throw new Error("Unknown firmware import operation");
        const profile = data.profile === undefined ? SYBORG_PROFILE : find_syborg_profile(data.profile);
        if(!profile) throw new Error("Unknown Symbian firmware profile");
        const { images, result } = await read_syborg_package(data.file, profile);
        if(data.op === "import-syborg")
        {
            if((data.expected.profile ?? SYBORG_PROFILE.id) !== result.profile)
                throw new Error("The firmware profile changed since preflight");
            for(const [role, { size, sha256 }] of Object.entries(result.media))
                if(data.expected.media[role]?.sha256 !== sha256 || data.expected.media[role]?.size !== size)
                    throw new Error("The " + images[role].name + " image changed since preflight");
            await write_images(images, data.ids);
        }
        globalThis.postMessage({ result });
    }
    catch(error)
    {
        globalThis.postMessage({ error: String(error.message || error), retryable: error instanceof SymbianDownloadError });
    }
};
