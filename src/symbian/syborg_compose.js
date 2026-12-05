import { sha256_hex } from "../image/sha256.js";
import { copy, u32 } from "../android/bytes.js";
import {
    BELLE_DLL_COUNT, belle_rofs_replacements, clear_belle_stock_config, compose_belle_rofs, restore_belle_stock_config,
} from "./syborg_belle.js";
import { make_syborg_manifest, validate_syborg_artifacts } from "./syborg_import.js";
import { SYBORG_N8_PROFILE, SYBORG_N8_REFERENCE, SYBORG_PROFILE } from "./syborg_profile.js";
import { audit_syborg_xip, restore_syborg_user_xip } from "./syborg_xip.js";

export const SYBORG_COMPONENTS_FILE = "syborg-5800-components.bin";
export const SYBORG_N8_COMPONENTS_FILE = "syborg-n8-belle-components.bin";
const RM356_REFERENCE_ROM = "977483ad88275c596570a74c4cc4b8ba1a0b387eee58460b401f8968d00bf90c";
export const BELLE_COMPONENTS_SHA256 = "82787f1244e4639d180db246ef489b48a065d67c972ce23e067d2450a0c52a0e";
const HEADER = 16;
const BELLE_HEADER = HEADER + BELLE_DLL_COUNT * 4;
const PAGE_SIZE = 4096;

export function syborg_components_name(profile)
{
    return profile === SYBORG_N8_PROFILE ? SYBORG_N8_COMPONENTS_FILE : SYBORG_COMPONENTS_FILE;
}

export function syborg_components_limit(profile)
{
    return (profile === SYBORG_N8_PROFILE ? 12 : 8) * 1024 * 1024;
}

/** Keep the Syborg code and layout information outside the original CORE window. */
export function pack_syborg_components({ rom, rofs, devicetree, composition }, core, profile = SYBORG_PROFILE)
{
    const belle = profile === SYBORG_N8_PROFILE;
    const expected = belle ? SYBORG_N8_REFERENCE["rom"].sha256 : RM356_REFERENCE_ROM;
    if(sha256_hex(rom) !== expected) throw new Error(`Use the reference ${profile.name} ROM to prepare assembly components`);
    const core_start = profile.firmware_user_base - profile.rom_base;
    const header_size = belle ? BELLE_HEADER : HEADER;
    const suffix = copy(rom, core.bytes.length);
    let replacements = [];
    if(belle)
    {
        if(sha256_hex(rofs) !== SYBORG_N8_REFERENCE["rofs"].sha256)
            throw new Error("Use the reference Nokia N8 ROFS image to prepare assembly components");
        const rofs1_at = PAGE_SIZE + u32(rofs, 24);
        replacements = belle_rofs_replacements(rofs.subarray(rofs1_at, rofs1_at + u32(rofs, 28)));
        clear_belle_stock_config(suffix, core.bytes.length);
    }
    const parts = [rom.subarray(0, core_start), suffix, devicetree, composition, ...replacements];
    const bytes = new Uint8Array(parts.reduce((size, part) => size + part.length, header_size));
    const header = new DataView(bytes.buffer);
    header.setUint32(0, belle ? 2 : 1, true);
    header.setUint32(4, rom.length, true);
    header.setUint32(8, devicetree.length, true);
    header.setUint32(12, composition.length, true);
    replacements.forEach((dll, index) => header.setUint32(HEADER + index * 4, dll.length, true));
    let offset = header_size;
    for(const data of parts)
    {
        bytes.set(data, offset);
        offset += data.length;
    }
    if(belle && sha256_hex(bytes) !== BELLE_COMPONENTS_SHA256)
        throw new Error("The Nokia N8 assembly components differ from the reference");
    return bytes;
}

function compose_rofs(layers, profile)
{
    const rounded = size => Math.ceil(size / PAGE_SIZE) * PAGE_SIZE;
    const payload = layers.reduce((size, layer) => size + rounded(layer.length), 0);
    const rofs = new Uint8Array(PAGE_SIZE + payload);
    rofs.set(new TextEncoder().encode("SYBROFS"));
    rofs.fill(0xFF, PAGE_SIZE);
    const header = new DataView(rofs.buffer);
    header.setUint32(8, payload, true);
    header.setUint32(12, 2, true);
    header.setUint32(16, layers.length, true);
    let offset = 0;
    for(const [index, layer] of layers.entries())
    {
        const record = 20 + index * 12;
        header.setUint32(record, profile.drives.Z[index], true);
        header.setUint32(record + 4, offset, true);
        header.setUint32(record + 8, layer.length, true);
        rofs.set(layer, PAGE_SIZE + offset);
        offset += rounded(layer.length);
    }
    return rofs;
}

/** Reuse the reference XIP layout and restore its user-side bytes from the verified local CORE. */
export async function compose_syborg_artifacts(components, firmware)
{
    const { core, profile = SYBORG_PROFILE } = firmware;
    const belle = profile === SYBORG_N8_PROFILE;
    const header_size = belle ? BELLE_HEADER : HEADER;
    if(components.length < header_size || components.length > syborg_components_limit(profile))
        throw new Error(`Invalid size for the ${profile.name} assembly components`);
    const header = new DataView(components.buffer, components.byteOffset, header_size);
    const rom_size = header.getUint32(4, true);
    const dtb_size = header.getUint32(8, true);
    const composition_size = header.getUint32(12, true);
    const core_start = profile.firmware_user_base - profile.rom_base;
    const dtb_at = header_size + core_start + rom_size - core.bytes.length;
    const composition_at = dtb_at + dtb_size;
    const dll_at = composition_at + composition_size;
    const dll_sizes = Array.from({ length: belle ? BELLE_DLL_COUNT : 0 }, (_, index) => header.getUint32(HEADER + index * 4, true));
    if(header.getUint32(0, true) !== (belle ? 2 : 1) || rom_size < core.bytes.length ||
        !dtb_size || !composition_size || dll_sizes.some(size => !size) ||
        dll_sizes.reduce((end, size) => end + size, dll_at) !== components.length ||
        belle && (rom_size !== SYBORG_N8_REFERENCE["rom"].bytes || dtb_size !== SYBORG_N8_REFERENCE["devicetree"].bytes ||
            composition_size !== SYBORG_N8_REFERENCE["composition"].bytes))
        throw new Error(`Invalid layout for the ${profile.name} assembly components`);
    if(belle && sha256_hex(components) !== BELLE_COMPONENTS_SHA256)
        throw new Error("The Nokia N8 assembly components differ from the reference");

    const rom = new Uint8Array(rom_size);
    rom.set(components.subarray(header_size, header_size + core_start));
    restore_syborg_user_xip(rom, core, profile);
    rom.set(components.subarray(header_size + core_start, dtb_at), core.bytes.length);
    if(belle) restore_belle_stock_config(rom, core);
    if(sha256_hex(rom) !== (belle ? SYBORG_N8_REFERENCE["rom"].sha256 : RM356_REFERENCE_ROM))
        throw new Error(`The assembled ${profile.name} ROM differs from the reference`);
    const devicetree = components.subarray(dtb_at, composition_at);
    const composition = components.subarray(composition_at, dll_at);
    const layers = firmware.rofs.slice();
    if(belle)
    {
        let offset = dll_at;
        const replacements = dll_sizes.map(size => {
            const dll = components.subarray(offset, offset + size);
            offset += size;
            return dll;
        });
        layers[0] = compose_belle_rofs(layers[0], replacements);
    }
    const rofs = compose_rofs(layers, profile);
    const factory = belle && !!firmware.uda;
    const c_seed = belle ? firmware.uda?.bytes : new Uint8Array(profile.c_seeds.blank.bytes);
    const artifacts = { rom, rofs, devicetree, composition, c_seed };
    const manifest = make_syborg_manifest(artifacts, factory ? "factory" : "blank", !!firmware.uda, profile, firmware.files);
    const { xip } = await validate_syborg_artifacts(manifest, artifacts);
    audit_syborg_xip(rom, xip, core, composition, profile);
    return { ...artifacts, manifest };
}
