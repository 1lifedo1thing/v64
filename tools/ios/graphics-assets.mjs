// Release v86's own signed ARMv7 bridge without shipping the owner's cache.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { macho_parse, macho_symbols } from "../../src/apple/macho.js";
import { check_guest_library, cdhashes } from "../../src/ios/guest_load.js";
import { OPEN_GLES_BUILDS } from "./gl-dispatch.mjs";

export const GRAPHICS_LIBRARY = "libv86gles.dylib";
export const GRAPHICS_SOURCES = [
    ...[
        "build-gles.sh", "eagl.c", "gli-context.c", "gli-context-ios6.h", "gli-context-ios9.h", "gli-photo.c", "gli-gates.s",
        "gles-transport.h", "gles-driver.h", "gli-surface.h", "gli-draw.h",
        "gli-texture.h", "gli-query.h", "gli-uniform.h", "gli-fixed.h", "gli-debug.h", "gles-opcodes.mjs",
        "gl-frame-wrappers.mjs", "gl-scalar.mjs",
    ].map(name => "tools/ios/guest/" + name),
    "tools/ios/gl-dispatch.mjs", "src/apple/macho.js",
    "src/gles/gles_protocol.js", "src/gles/gles_wire.js",
];
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const source_hashes = root => Object.fromEntries(GRAPHICS_SOURCES.map(name =>
    [name, hash(fs.readFileSync(path.join(root, name)))]));
function graphics_directory(root, base, build)
{
    if(build === "10B329") return path.join(root, base);
    if(build === "13G37") return path.join(root, base, build);
    throw Error("No iPhone graphics adapter for build " + build);
}

function check_library(bytes, build)
{
    if(bytes.length > (2 << 20)) throw Error("Oversized iPhone graphics adapter");
    check_guest_library(bytes);
    cdhashes(bytes);
    const firmware_matches = [...OPEN_GLES_BUILDS].filter(([uuid]) => bytes.includes(Buffer.from(uuid, "hex")));
    if(firmware_matches.length !== 1 || firmware_matches[0][1] !== build)
        throw Error("The iPhone graphics adapter does not match the OpenGLES UUID for " + build);
    if(macho_symbols(bytes, macho_parse(bytes)).some(symbol => symbol.name === "_n90_check_contexts"))
        throw Error("The iPhone release adapter contains guest diagnostic probes");
}

export function read_graphics_asset(root, build = "10B329")
{
    const directory = graphics_directory(root, "bios/ios-guest", build);
    const manifest = JSON.parse(fs.readFileSync(path.join(directory, "manifest.json"), "utf8"));
    if(manifest.format !== "v86-ios-graphics-assets" || manifest.version !== 1 ||
        manifest.build !== build || manifest.mode !== "host-contexts")
        throw Error("Unrecognized iPhone graphics manifest");
    const sources = source_hashes(root);
    if(Object.keys(manifest.sources || {}).length !== GRAPHICS_SOURCES.length)
        throw Error("Incomplete iPhone graphics source manifest");
    for(const [name, digest] of Object.entries(sources))
        if(manifest.sources[name] !== digest)
            throw Error("iPhone graphics sources changed: " + name + "; rebuild with make " +
                (build === "13G37" ? "ios-graphics-assets-n94-refresh" : "ios-graphics-assets-refresh") + " on macOS");
    const bytes = fs.readFileSync(path.join(directory, GRAPHICS_LIBRARY));
    if(hash(bytes) !== manifest.files?.[GRAPHICS_LIBRARY]) throw Error("Corrupt iPhone graphics asset");
    check_library(bytes, build);
    return bytes;
}

export function prepare_graphics_asset(root, build = "10B329")
{
    // Validate everything before touching an existing local adapter.
    const bytes = read_graphics_asset(root, build), directory = graphics_directory(root, "build/ios-guest", build);
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, GRAPHICS_LIBRARY), bytes);
    return bytes;
}

function refresh_graphics_asset(root, build)
{
    const output = graphics_directory(root, "build/ios-guest", build);
    const slots = fs.readFileSync(path.join(output, "gl-slots.h"), "utf8");
    if(!slots.split("\n").includes(`#define IOS_OPEN_GLES_${build} 1`))
        throw Error("The compiled OpenGLES dispatch table does not match " + build);
    const bytes = fs.readFileSync(path.join(output, GRAPHICS_LIBRARY));
    check_library(bytes, build);
    const manifest = { format: "v86-ios-graphics-assets", version: 1, build, mode: "host-contexts",
        sources: source_hashes(root), files: { [GRAPHICS_LIBRARY]: hash(bytes) } };
    const directory = graphics_directory(root, "bios/ios-guest", build);
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, GRAPHICS_LIBRARY), bytes);
    fs.writeFileSync(path.join(directory, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
}

if(process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
{
    const root = path.resolve(import.meta.dirname, "../.."), args = process.argv.slice(2);
    const refresh = args[0] === "--refresh";
    if(refresh) args.shift();
    if(args.length && (args.length !== 2 || args[0] !== "--build"))
        throw Error("usage: graphics-assets.mjs [--refresh] [--build 10B329|13G37]");
    const build = args[1] || "10B329";
    if(refresh) refresh_graphics_asset(root, build);
    else prepare_graphics_asset(root, build);
    console.log((refresh ? "Recorded graphics source provenance for " : "Verified and copied graphics adapter for ") + build);
}
