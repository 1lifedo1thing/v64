// Generate metadata from a local IPSW. The report contains no keys or payloads.
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { dt_name, dt_walk } from "../../src/apple/devicetree.js";
import { CPU_TYPE_ARM, macho_parse } from "../../src/apple/macho.js";
import { zip_stream } from "../../src/android/zip.js";
import { HFSPlus } from "../../src/ios/hfsplus.js";
import { check_payload, extract_system_partition, ipsw_image, ipsw_restore_key, ipsw_sha1, keys_parse,
    read_restore_tree, select_ipsw_restore } from "../../src/ios/ipsw.js";
import { complzss_decompress } from "../../src/ios/lzss.js";

const OPEN_GLES = "/System/Library/Frameworks/OpenGLES.framework/OpenGLES";
const ARMV7_CACHE = "/System/Library/Caches/com.apple.dyld/dyld_shared_cache_armv7";

function cached_opengles(cache)
{
    if(!/^dyld_v1\s+armv7s?\0?$/.test(cache.toString("ascii", 0, 16))) throw new Error("Expected an ARMv7 dyld shared cache");
    const mappings = cache.readUInt32LE(16), mapping_count = cache.readUInt32LE(20);
    const images = cache.readUInt32LE(24), image_count = cache.readUInt32LE(28);
    for(let i = 0; i < image_count; i++)
    {
        const entry = images + i * 32;
        const name = cache.readUInt32LE(entry + 24);
        if(cache.toString("ascii", name, cache.indexOf(0, name)) !== OPEN_GLES) continue;
        const address = cache.readBigUInt64LE(entry);
        for(let j = 0; j < mapping_count; j++)
        {
            const mapping = mappings + j * 32;
            const base = cache.readBigUInt64LE(mapping), size = cache.readBigUInt64LE(mapping + 8);
            if(address >= base && address - base < size)
            {
                const start = Number(cache.readBigUInt64LE(mapping + 16) + address - base);
                return macho_parse(cache.subarray(start));
            }
        }
        throw new Error("OpenGLES has no mapped address in the dyld shared cache");
    }
    throw new Error("OpenGLES is missing from the dyld shared cache");
}

export async function restore_manifest(ipsw, source)
{
    const { profile, identity, components } = select_ipsw_restore(ipsw);
    const manifest = {
        model: profile.model, board: profile.board, version: profile.version, build: profile.build,
        archive: { name: profile.file, bytes: ipsw.size, sha1: await ipsw_sha1(ipsw.read, ipsw.size) },
        identity: { variant: identity.Info.Variant, board_id: identity.ApBoardID, chip_id: identity.ApChipID },
        inputs: { ipsw: profile.file, keys_json: profile.wiki_keys_title },
        components: {}, issues: [],
    };
    const issue = (component, phase, error) => manifest.issues.push({ component, phase, message: error.message });
    if(manifest.archive.sha1 !== profile.sha1) issue("IPSW", "checksum", new Error("The archive does not match the original IPSW's SHA-1"));
    for(const [name, member] of Object.entries(components))
    {
        if(name === "AppleLogo" && !member) continue;
        const component = manifest.components[name] = { path: member };
        try
        {
            const entry = member && ipsw.entries.find(candidate => candidate.name === member);
            if(!entry) throw new Error("BuildIdentity member is missing from the archive");
            const digest = createHash("sha256");
            await zip_stream(ipsw.read, entry, bytes => { digest.update(bytes); });
            Object.assign(component, { bytes: entry.size, sha256: digest.digest("hex") });
        }
        catch(error) { issue(name, "archive member", error); }
    }

    let keys;
    try
    {
        if(!source) throw new Error("Supply the build's local keys JSON with --keys to inspect its payloads");
        keys = keys_parse(source, profile);
    }
    catch(error)
    {
        issue("Keys", "local input", error);
        return manifest;
    }

    for(const [name, component] of Object.entries(manifest.components))
    {
        if(name === "RootFileSystem" || name === "AppleLogo" && !keys.images.AppleLogo) continue;
        try
        {
            const image = ipsw_restore_key(ipsw, components, keys, name);
            const { type, data } = await ipsw_image(ipsw, image);
            component.payload = check_payload(type, data);
            if(name === "DeviceTree")
            {
                const { root, board, compatible } = read_restore_tree(data, profile);
                let nodes = 0;
                dt_walk(root, () => { nodes++; });
                Object.assign(component, { board, compatible, nodes, root: dt_name(root) });
            }
            if(name === "Kernelcache")
            {
                const bytes = complzss_decompress(data);
                const kernel = macho_parse(bytes);
                if(kernel.cputype !== CPU_TYPE_ARM || kernel.is64) throw new Error("Expected a 32-bit ARM kernel");
                Object.assign(component, { architecture: "ARM32", subtype: kernel.cpusubtype,
                    uuid: kernel.uuid, payload_sha256: createHash("sha256").update(bytes).digest("hex") });
            }
        }
        catch(error) { issue(name, "decrypted payload", error); }
    }

    try
    {
        const image = ipsw_restore_key(ipsw, components, keys, "RootFileSystem");
        await read_graphics(ipsw, image, manifest.components.RootFileSystem, manifest);
    }
    catch(error) { issue("RootFileSystem", "system volume / OpenGLES", error); }
    return manifest;
}

async function read_graphics(ipsw, image, component, manifest)
{
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), "v64-restore-"));
    let volume;
    try
    {
        volume = fs.openSync(path.join(temp, "system.hfs"), "w+");
        const partition = await extract_system_partition(ipsw, image, (offset, bytes) => {
            fs.writeSync(volume, bytes, 0, bytes.length, offset);
        });
        fs.ftruncateSync(volume, partition.size);
        component.partition = partition;
        const hfs = await new HFSPlus((offset, length) => {
            const bytes = Buffer.allocUnsafe(length);
            return bytes.subarray(0, fs.readSync(volume, bytes, 0, length, offset));
        }).open();
        const library = await hfs.lookup(OPEN_GLES);
        let macho, member;
        if(library && library.data?.size)
        {
            macho = macho_parse(await hfs.contents(library));
            member = OPEN_GLES;
        }
        else
        {
            const cache = await hfs.lookup(ARMV7_CACHE);
            if(!cache) throw new Error("OpenGLES and the ARMv7 dyld shared cache are missing");
            const contents = await hfs.contents(cache);
            macho = cached_opengles(Buffer.from(contents.buffer, contents.byteOffset, contents.byteLength));
            member = ARMV7_CACHE;
        }
        if(!macho.uuid) throw new Error("OpenGLES has no Mach-O UUID");
        manifest.graphics = { library: OPEN_GLES, member, uuid: macho.uuid };
    }
    finally
    {
        if(volume !== undefined) fs.closeSync(volume);
        fs.rmSync(temp, { force: true, recursive: true });
    }
}
