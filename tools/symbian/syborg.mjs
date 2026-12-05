#!/usr/bin/env node

import { mkdir, mkdtemp, readFile, readdir, rename, rm, rmdir, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { resolve_syborg_firmware, verify_syborg_firmware } from "../../src/symbian/syborg_firmware.js";
import {
    compose_syborg_artifacts, pack_syborg_components, syborg_components_limit, syborg_components_name,
} from "../../src/symbian/syborg_compose.js";
import {
    make_syborg_manifest, parse_syborg_manifest, validate_syborg_artifacts, SYBORG_COMPOSITION_NAME,
    SYBORG_MANIFEST_MAX_BYTES, SYBORG_MANIFEST_NAME, SYBORG_READ_ONLY_FILES,
} from "../../src/symbian/syborg_import.js";
import { find_syborg_profile, SYBORG_N8_PROFILE } from "../../src/symbian/syborg_profile.js";
import { audit_syborg_xip } from "../../src/symbian/syborg_xip.js";

const usage = `Usage:
  node tools/symbian/syborg.mjs firmware FIRMWARE_DIR
  node tools/symbian/syborg.mjs manifest FIRMWARE_DIR ARTIFACT_DIR [--factory-seed]
  node tools/symbian/syborg.mjs verify ARTIFACT_DIR [FIRMWARE_DIR]
  node tools/symbian/syborg.mjs components FIRMWARE_DIR ARTIFACT_DIR [OUTPUT_FILE]
  node tools/symbian/syborg.mjs assemble FIRMWARE_DIR COMPONENTS_FILE NEW_ARTIFACT_DIR`;

async function read_sized(directory, name, limit, exact = false)
{
    const path = join(directory, name);
    const info = await stat(path).catch(error => {
        if(error.code === "ENOENT") throw new Error("Missing " + path);
        throw error;
    });
    if(!info.isFile()) throw new Error("Expected a file at " + path);
    if(info.size > limit || exact && info.size !== limit) throw new Error("Wrong size for " + path);
    return readFile(path);
}

async function read_firmware(directory, expected)
{
    const names = await readdir(directory);
    const { profile, files } = resolve_syborg_firmware(names, expected);
    const entries = await Promise.all(Object.entries(files).map(async ([role, file]) => {
        return [role, { name: file.name, bytes: await read_sized(directory, file.name, file.bytes, true) }];
    }));
    return verify_syborg_firmware(Object.fromEntries(entries), profile);
}

async function read_artifacts(directory, seed, profile, manifest)
{
    const files = manifest?.["files"];
    const specs = [
        ["rom", SYBORG_READ_ONLY_FILES.rom, files?.["rom"]?.["bytes"] ?? 128 * 1024 * 1024],
        ["rofs", SYBORG_READ_ONLY_FILES.rofs, files?.["rofs"]?.["bytes"] ?? profile.rofs_window_size],
        ["devicetree", SYBORG_READ_ONLY_FILES.devicetree, files?.["devicetree"]?.["bytes"] ?? 1024 * 1024],
        ["composition", SYBORG_COMPOSITION_NAME, manifest?.["build"]?.["composition"]?.["bytes"] ?? 1024 * 1024],
    ];
    const seed_record = profile.c_seeds[seed];
    if(profile !== SYBORG_N8_PROFILE || seed !== "blank" || (await readdir(directory)).includes(seed_record.name))
        specs.push(["c_seed", seed_record.name, seed_record.bytes]);
    return Object.fromEntries(await Promise.all(specs.map(async ([role, name, size]) => [
        role, await read_sized(directory, name, size, !!manifest || role === "c_seed"),
    ])));
}

async function write_artifact(destination, bytes)
{
    const directory = dirname(destination);
    await mkdir(directory, { recursive: true });
    const temp_dir = await mkdtemp(join(directory, ".syborg-"));
    try
    {
        const temporary = join(temp_dir, "output");
        await writeFile(temporary, bytes);
        await rename(temporary, destination);
    }
    finally
    {
        await rm(temp_dir, { recursive: true, force: true });
    }
}

function print_artifacts(info, audit)
{
    const { manifest, xip, layers, profile } = info;
    console.log(`Verified ${profile.name} ${profile.model} ${profile.firmware_version} Syborg import set`);
    console.log(`ROM: linked at 0x${xip.header.rom_base.toString(16)}, ${xip.directory.files.size} directory files, ${xip.images.size} images, ${xip.exception_entries} exception entries`);
    console.log("ROFS: " + layers.map(layer => `${layer.drive} (${layer.size} bytes)`).join(", "));
    console.log("C: " + manifest["files"]["c_seed"]["name"]);
    if(audit)
    {
        console.log(`CORE comparison: ${audit.user_files} original linked files, ${audit.replacement_files} replacement files`);
        console.log(`EUser: ${audit.euser_exports} exports, ${audit.euser_linked_thunks} linked ARM import thunks, ${audit.euser_imported_ordinals} matching ordinals`);
    }
}

async function main([command, first, second, flag, ...rest])
{
    if(!first || rest.length) throw new Error(usage);
    if(command === "firmware" && !second)
    {
        const { core, rofs, uda, profile } = await read_firmware(first);
        console.log(`Verified ${profile.name} ${profile.model} ${profile.firmware_version} CORE (${core.bytes.length} unpaged bytes), ROFS drives 9/10/11 (${rofs.map(layer => layer.length).join("/")} bytes)`);
        if(profile.firmware_files.uda)
            console.log(uda ? `Verified optional factory UDA (${uda.logical_size}-byte ${uda.format})` : "Optional factory UDA absent");
        return;
    }
    if(command === "manifest" && second && (!flag || flag === "--factory-seed"))
    {
        const firmware = await read_firmware(first);
        const { profile } = firmware;
        const seed = flag ? "factory" : "blank";
        if(!profile.c_seeds[seed]) throw new Error(`${profile.name} uses a blank C: seed`);
        if(seed === "factory" && !firmware.uda) throw new Error("Factory seed requires the matching UDA input");
        const artifacts = await read_artifacts(second, seed, profile);
        const manifest_bytes = make_syborg_manifest(artifacts, seed, !!firmware.uda, profile, firmware.files);
        const info = await validate_syborg_artifacts(manifest_bytes, artifacts);
        const audit = audit_syborg_xip(artifacts.rom, info.xip, firmware.core, artifacts.composition, profile);
        await write_artifact(join(second, SYBORG_MANIFEST_NAME), manifest_bytes);
        print_artifacts(info, audit);
        console.log("Wrote " + join(second, SYBORG_MANIFEST_NAME));
        return;
    }
    if(command === "verify" && !flag)
    {
        const manifest_bytes = await read_sized(first, SYBORG_MANIFEST_NAME, SYBORG_MANIFEST_MAX_BYTES);
        const manifest = parse_syborg_manifest(manifest_bytes);
        const profile = find_syborg_profile(manifest["profile"]);
        const artifacts = await read_artifacts(first, manifest["c_seed"], profile, manifest);
        const info = await validate_syborg_artifacts(manifest_bytes, artifacts);
        const firmware = second ? await read_firmware(second, profile) : undefined;
        if(firmware && manifest["build"]["firmware"]["uda"] && !firmware.uda)
        {
            throw new Error("Manifest requires the original UDA for full verification");
        }
        if(firmware && Object.entries(manifest["build"]["firmware"]).some(([role, file]) => firmware.files[role]?.name !== file["name"]))
            throw new Error("The source firmware variant differs from the manifest");
        const audit = firmware ? audit_syborg_xip(artifacts.rom, info.xip, firmware.core, artifacts.composition, profile) : undefined;
        print_artifacts(info, audit);
        return;
    }
    if(command === "components" && second)
    {
        const { core, profile } = await read_firmware(first);
        const artifacts = await read_artifacts(second, "blank", profile);
        const manifest = make_syborg_manifest(artifacts, "blank", false, profile);
        const { xip } = await validate_syborg_artifacts(manifest, artifacts);
        audit_syborg_xip(artifacts.rom, xip, core, artifacts.composition, profile);
        const output = flag || join("build", syborg_components_name(profile));
        await write_artifact(output, pack_syborg_components(artifacts, core, profile));
        console.log(`Wrote ${profile.name} assembly components to ${output}`);
        return;
    }
    if(command === "assemble" && second && flag)
    {
        const firmware = await read_firmware(first);
        const { profile } = firmware;
        const components = await read_sized(dirname(second), basename(second), syborg_components_limit(profile));
        const artifacts = await compose_syborg_artifacts(components, firmware);
        const files = {
            ...SYBORG_READ_ONLY_FILES, composition: SYBORG_COMPOSITION_NAME,
            c_seed: parse_syborg_manifest(artifacts.manifest, profile)["files"]["c_seed"]["name"], manifest: SYBORG_MANIFEST_NAME,
        };
        const temporary = await mkdtemp(join(dirname(flag), ".syborg-"));
        try
        {
            for(const [role, name] of Object.entries(files))
                if(artifacts[role]) await writeFile(join(temporary, name), artifacts[role]);
            await mkdir(flag);
            try { await rename(temporary, flag); }
            catch(error)
            {
                await rmdir(flag).catch(() => {});
                throw error;
            }
        }
        finally
        {
            await rm(temporary, { recursive: true, force: true });
        }
        console.log(`Wrote ${profile.name} assembly to ${flag}`);
        return;
    }
    throw new Error(usage);
}

main(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
