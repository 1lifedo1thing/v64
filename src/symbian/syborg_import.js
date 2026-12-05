import { c_string, u32, u32be } from "../android/bytes.js";
import { sha256_hex } from "../image/sha256.js";
import { read_sos_rofs } from "./firmware_partitions.js";
import {
    find_syborg_profile, syborg_c_seed, syborg_firmware_file, syborg_rofs_layers, SYBORG_FORMAT, SYBORG_FORMAT_VERSION, SYBORG_N8_PROFILE, SYBORG_N8_REFERENCE, SYBORG_PROFILE,
} from "./syborg_profile.js";
import { inspect_syborg_xip } from "./syborg_xip.js";

export const SYBORG_MANIFEST_NAME = "manifest.json";
export const SYBORG_COMPOSITION_NAME = "hybrid-manifest.txt";
export const SYBORG_MANIFEST_MAX_BYTES = 16 * 1024;
export const SYBORG_READ_ONLY_FILES = { rom: "ROM.img", rofs: "ROM.rofs", devicetree: "syborg.dtb" };

const ROFS_HEADER_SIZE = 4096;
const ROM_LIMIT = 128 * 1024 * 1024;
const DTB_LIMIT = 1024 * 1024;
const COMPOSITION_LIMIT = 1024 * 1024;
const SHA256 = /^[a-f0-9]{64}$/;

function invalid(message)
{
    throw new Error("Syborg import: " + message);
}

function describe(name, bytes)
{
    return { "name": name, "bytes": bytes.length, "sha256": sha256_hex(bytes) };
}

function matches_record(record, expected)
{
    return record?.["name"] === expected.name && record["bytes"] === expected.bytes && record["sha256"] === expected.sha256;
}

/** Validate manifest metadata before asking the caller to read large files. */
export function parse_syborg_manifest(bytes, expected = undefined)
{
    if(bytes.length > SYBORG_MANIFEST_MAX_BYTES) invalid("manifest.json exceeds the size limit");
    let manifest;
    try
    {
        manifest = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    }
    catch(e)
    {
        invalid("manifest.json is not valid UTF-8 JSON");
    }
    if(manifest?.["format"] !== SYBORG_FORMAT || manifest["format_version"] !== SYBORG_FORMAT_VERSION)
    {
        invalid("unsupported manifest format or version");
    }
    const profile = find_syborg_profile(manifest["profile"]);
    if(!profile || manifest["firmware_version"] !== profile.firmware_version)
    {
        invalid("unsupported firmware profile or version");
    }
    if(expected && profile !== expected) invalid(`expected the ${expected.name} profile, found ${profile.name}`);
    if(manifest["cpu"] !== profile.cpu || manifest["personality"] !== profile.personality ||
        manifest["ram_size"] !== profile.ram_size)
    {
        invalid("incorrect CPU, memory size or guest ABI for this profile");
    }
    const build = manifest["build"];
    if(build?.["qembian_revision"] !== profile.qembian_revision ||
        build["sources_lock_sha256"] !== profile.qembian_sources_lock_sha256)
    {
        invalid("unsupported qembian build revision or source lock");
    }
    check_file_record(build["composition"], "composition", SYBORG_COMPOSITION_NAME, COMPOSITION_LIMIT);
    const sources = {};
    for(const role of ["core", "rofs2", "rofs3", "uda"])
    {
        const record = build["firmware"]?.[role];
        if(role === "uda" && record === undefined) continue;
        const file = syborg_firmware_file(profile, role, record?.["name"]);
        if(!file || !matches_record(record, file))
            invalid("missing or unsupported source fingerprint for " + role);
        sources[role] = file;
    }

    const { Z, C, D, E } = profile.drives;
    const drives = manifest["drives"];
    if(drives?.["C"] !== C || drives["D"] !== D || drives["E"] !== E ||
        !Array.isArray(drives["Z"]) || drives["Z"].length !== Z.length || Z.some((id, i) => drives["Z"][i] !== id))
    {
        invalid("incorrect C:, D:, E: or Z: drive mapping");
    }
    const layers = manifest["rofs_layers"];
    if(!Array.isArray(layers) || layers.length !== Z.length)
    {
        invalid("expected three ordered ROFS layers");
    }
    syborg_rofs_layers(profile, sources).forEach(({ role, source, sha256, assembled_sha256 }, index) => {
        const layer = layers[index];
        if(layer?.["role"] !== role || layer["drive"] !== Z[index] || layer["source"] !== source || layer["sha256"] !== sha256 ||
            layer["assembled_sha256"] !== assembled_sha256)
        {
            invalid("unexpected ROFS layer, drive or source fingerprint at index " + index);
        }
    });

    const files = manifest["files"];
    check_file_record(files?.["rom"], "rom", SYBORG_READ_ONLY_FILES.rom, ROM_LIMIT);
    check_file_record(files?.["rofs"], "rofs", SYBORG_READ_ONLY_FILES.rofs, profile.rofs_window_size);
    check_file_record(files?.["devicetree"], "devicetree", SYBORG_READ_ONLY_FILES.devicetree, DTB_LIMIT);
    const seed = manifest["c_seed"];
    if((seed !== "blank" && seed !== "factory") || !profile.c_seeds[seed] || !matches_record(files?.["c_seed"], syborg_c_seed(profile, seed, sources)) ||
        seed === "factory" && !build["firmware"]["uda"])
    {
        invalid("invalid C: seed fingerprint or missing factory UDA");
    }
    if(profile === SYBORG_N8_PROFILE)
    {
        const records = { ...files, composition: build["composition"] };
        for(const [role, reference] of Object.entries(SYBORG_N8_REFERENCE))
        {
            // Regional system images are verified against the selected stock layer hashes below.
            if(role === "rofs" && (sources.rofs2 !== profile.firmware_files.rofs2 || sources.rofs3 !== profile.firmware_files.rofs3))
                continue;
            if(records[role]["bytes"] !== reference.bytes || records[role]["sha256"] !== reference.sha256)
                invalid("unexpected Nokia N8 reference fingerprint for " + role);
        }
    }
    return manifest;
}

function check_file_record(record, role, name, max)
{
    if(record?.["name"] !== name || !Number.isSafeInteger(record["bytes"]) || record["bytes"] <= 0 ||
        record["bytes"] > max || typeof record["sha256"] !== "string" || !SHA256.test(record["sha256"]))
    {
        invalid("missing or invalid file metadata for " + role);
    }
}

async function artifact_digest(bytes)
{
    const subtle = globalThis.crypto?.subtle;
    if(!subtle) return sha256_hex(bytes);
    const digest = new Uint8Array(await subtle.digest("SHA-256", bytes));
    return Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
}

async function check_artifact(bytes, record)
{
    if(!bytes) invalid("missing " + record["name"]);
    if(bytes.length !== record["bytes"]) invalid("wrong size for " + record["name"]);
    if(await artifact_digest(bytes) !== record["sha256"]) invalid("SHA-256 mismatch for " + record["name"]);
}

async function read_syborg_rofs(bytes, profile, expected_layers)
{
    if(bytes.length <= ROFS_HEADER_SIZE || c_string(bytes, 0, 8) !== "SYBROFS" || bytes[7] ||
        u32(bytes, 8) !== bytes.length - ROFS_HEADER_SIZE || u32(bytes, 12) !== 2 ||
        u32(bytes, 16) !== expected_layers.length ||
        profile === SYBORG_N8_PROFILE && bytes.subarray(20 + 12 * expected_layers.length, ROFS_HEADER_SIZE).some(byte => byte !== 0))
    {
        invalid("invalid SYBROFS v2 header");
    }
    let next = ROFS_HEADER_SIZE;
    const layers = [];
    for(const [index, layer] of expected_layers.entries())
    {
        const role = layer["role"];
        const record = 20 + index * 12;
        const offset = ROFS_HEADER_SIZE + u32(bytes, record + 4);
        const size = u32(bytes, record + 8);
        const end = offset + size;
        const drive = u32(bytes, record);
        if(drive !== profile.drives.Z[index] || offset !== next || !size || end > bytes.length)
        {
            invalid("invalid partition extent or order for " + role);
        }
        next = Math.ceil(end / ROFS_HEADER_SIZE) * ROFS_HEADER_SIZE;
        const part = read_sos_rofs(bytes.subarray(offset, end), role, 0).bytes;
        if(part.length !== size || await artifact_digest(part) !== (layer["assembled_sha256"] || layer["sha256"]) ||
            bytes.subarray(end, next).some(byte => byte !== 0xFF))
        {
            invalid("invalid size, padding or firmware SHA-256 for " + role);
        }
        layers.push({ role, drive, offset, size });
    }
    if(next !== bytes.length) invalid("unexpected data after the ROFS partitions");
    return layers;
}

/** Verify the boot set plus the immutable source seed and composition file when provided for folder import. */
export async function validate_syborg_artifacts(manifest_bytes, { rom, rofs, devicetree, c_seed, composition }, expected = undefined)
{
    const manifest = parse_syborg_manifest(manifest_bytes, expected);
    const profile = find_syborg_profile(manifest["profile"]);
    const files = manifest["files"];
    await check_artifact(rom, files["rom"]);
    await check_artifact(rofs, files["rofs"]);
    await check_artifact(devicetree, files["devicetree"]);
    if(c_seed !== undefined) await check_artifact(c_seed, files["c_seed"]);
    if(composition !== undefined) await check_artifact(composition, manifest["build"]["composition"]);
    if(files["devicetree"]["sha256"] !== profile.devicetree_sha256 ||
        u32be(devicetree, 0) !== 0xD00DFEED || u32be(devicetree, 4) !== devicetree.length)
    {
        invalid("unexpected " + profile.name + " Syborg device tree");
    }
    const xip = inspect_syborg_xip(rom, profile);
    const layers = await read_syborg_rofs(rofs, profile, manifest["rofs_layers"]);
    return { manifest, profile, xip, layers };
}

/** Serialize the sidecar for locally built files. The command validates it before writing. */
export function make_syborg_manifest({ rom, rofs, devicetree, c_seed, composition }, seed, has_uda, profile = SYBORG_PROFILE, sources = profile.firmware_files)
{
    const firmware = Object.fromEntries(Object.entries(sources).filter(([role]) => role !== "uda" || has_uda)
        .map(([role, file]) => [role, { "name": file.name, "bytes": file.bytes, "sha256": file.sha256 }]));
    const seed_record = syborg_c_seed(profile, seed, sources);
    const manifest = {
        "format": SYBORG_FORMAT,
        "format_version": SYBORG_FORMAT_VERSION,
        "profile": profile.id,
        "firmware_version": profile.firmware_version,
        "cpu": profile.cpu,
        "personality": profile.personality,
        "ram_size": profile.ram_size,
        "build": {
            "qembian_revision": profile.qembian_revision,
            "sources_lock_sha256": profile.qembian_sources_lock_sha256,
            "firmware": firmware,
            "composition": describe(SYBORG_COMPOSITION_NAME, composition),
        },
        "drives": profile.drives,
        "rofs_layers": syborg_rofs_layers(profile, sources).map(({ role, source, sha256, assembled_sha256 }, index) => ({
            "role": role, "source": source, "sha256": sha256, "drive": profile.drives.Z[index], "assembled_sha256": assembled_sha256,
        })),
        "c_seed": seed,
        "files": {
            "rom": describe(SYBORG_READ_ONLY_FILES.rom, rom),
            "rofs": describe(SYBORG_READ_ONLY_FILES.rofs, rofs),
            "devicetree": describe(SYBORG_READ_ONLY_FILES.devicetree, devicetree),
            "c_seed": profile === SYBORG_N8_PROFILE && seed === "blank" && !c_seed ?
                seed_record : describe(seed_record.name, c_seed),
        },
    };
    return new TextEncoder().encode(JSON.stringify(manifest, null, 2) + "\n");
}
