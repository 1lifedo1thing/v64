import { sha256_hex } from "../image/sha256.js";
import { u16, u32 } from "../android/bytes.js";
import { find_rofs_file, inspect_fat16_uda, read_sos_rofs, SOS_PREFIX_SIZE } from "./firmware_partitions.js";
import { fpsx_group_data, parse_fpsx, validate_fpsx_layout } from "./fpsx.js";
import { rebuild_eka2_rom } from "./rom.js";
import { SYBORG_N8_PROFILE, SYBORG_PROFILE } from "./syborg_profile.js";

function extract(container, label, profile)
{
    const groups = container.groups.filter(group => group.label === label && group.data.length);
    if(groups.length !== 1 || groups[0].space.join(",") !== "0,3,0")
    {
        throw new Error(`${profile.model} FPSX: expected one ${label || "UDA"} NAND group`);
    }
    return fpsx_group_data(container, groups[0]);
}

/** Match a stock package or produce a model-specific diagnostic for partial packages. */
export function identify_syborg_firmware(names, expected)
{
    const is_firmware = name => /\.(?:fpsx|c00|v[\da-z]{2})$/i.test(name);
    const has_5800 = names.some(name => is_firmware(name) && /^RM-?356[_-]/i.test(name));
    const has_n8 = names.some(name => is_firmware(name) && /^RM-?596[_-]/i.test(name));
    if(has_5800 && has_n8) throw new Error("Firmware package mixes RM-356 and RM-596 partitions");
    const detected = has_n8 ? SYBORG_N8_PROFILE : has_5800 ? SYBORG_PROFILE : undefined;
    if(expected && detected && detected !== expected)
        throw new Error(`This import expects ${expected.model} firmware, found ${detected.model}`);
    const profile = expected || detected;
    if(!profile) throw new Error("Could not identify Nokia 5800 or Nokia N8 firmware");
    for(const [role, file] of Object.entries(profile.firmware_files))
    {
        if(names.includes(file.name)) continue;
        const wrong = names.find(name => name.toLowerCase().includes("." + role + ".") && is_firmware(name));
        if(wrong)
        {
            const part = role === "rofs2" ? "ROFS2 language pack" : role + " version";
            throw new Error(`Wrong ${profile.model} ${part}: expected ${file.name}, got ${wrong}`);
        }
        if(role !== "uda") throw new Error(`Missing ${profile.model} ${role}: ${file.name}`);
    }
    return profile;
}

/** Verify the named firmware files, then identify and extract the expected partitions. */
export function verify_syborg_firmware(inputs, profile = SYBORG_PROFILE)
{
    identify_syborg_firmware(Object.values(inputs).filter(Boolean).map(input => input.name), profile);
    const containers = {};
    for(const [role, file] of Object.entries(profile.firmware_files))
    {
        const input = inputs[role];
        if(role === "uda" && input === undefined) continue;
        if(!input) throw new Error(`Missing ${profile.model} ${role}: ${file.name}`);
        if(input.name !== file.name) throw new Error(`Wrong ${profile.model} ${role} version: expected ${file.name}, got ${input.name}`);
        if(input.bytes.length !== file.bytes || sha256_hex(input.bytes) !== file.sha256)
        {
            throw new Error(`${profile.model} ${role} size or SHA-256 mismatch: ${file.name}`);
        }
        containers[role] = parse_fpsx(input.bytes);
    }
    validate_fpsx_layout(Object.values(containers));
    const core = rebuild_eka2_rom(extract(containers.core, "SOS+CORE", profile).subarray(SOS_PREFIX_SIZE));
    if(core.header.rom_base !== profile.rom_base || sha256_hex(core.bytes) !== profile.firmware_core_sha256)
    {
        throw new Error(`${profile.model} flat CORE address or SHA-256 mismatch`);
    }
    const rofs = profile.rofs_layers.map(({ role, source, sha256 }) => {
        const label = "SOS+" + role.toUpperCase();
        const data = read_sos_rofs(extract(containers[source], label, profile), `${profile.model} ${label}`).bytes;
        if(sha256_hex(data) !== sha256) throw new Error(`${profile.model} ${label} SHA-256 mismatch`);
        return data;
    });
    if(profile === SYBORG_N8_PROFILE)
    {
        const path = "Resource/versions/sw.txt";
        const file = find_rofs_file(rofs[0], path);
        const text = file && new TextDecoder("utf-16le", { fatal: true }).decode(rofs[0].subarray(file.offset, file.offset + file.size));
        const [version, date, model] = text?.split("\\n") || [];
        if(version !== profile.firmware_version || date !== profile.firmware_date || model !== profile.model)
            throw new Error(`Unexpected firmware model, date or version in ${path}`);
    }
    let uda;
    if(containers.uda)
    {
        const bytes = extract(containers.uda, null, profile);
        if(profile === SYBORG_N8_PROFILE)
        {
            // The N8 flashes a contiguous prefix of its FAT32 volume. The remaining sectors are zero.
            const logical_size = profile.c_seeds.factory.bytes;
            if(bytes.length > logical_size || u16(bytes, 510) !== 0xAA55 || u16(bytes, 11) !== 512 ||
                u32(bytes, 32) * 512 !== logical_size)
                throw new Error("Unexpected RM-596 factory C: volume geometry");
            const volume = new Uint8Array(logical_size);
            volume.set(bytes);
            uda = { bytes: volume, format: "FAT32", logical_size };
        }
        else uda = { bytes, ...inspect_fat16_uda(bytes, `${profile.model} UDA`) };
    }
    return { core, rofs, uda, profile };
}
