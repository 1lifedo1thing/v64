// Check the actual import URLs and bytes, locally and after Pages deploys.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { IOS_RESTORES, ios_restore_label } from "../../src/ios/catalog.js";
import { ios_import_assets } from "../../src/ios/import_assets.js";
import { read_install_assets } from "./install-assets.mjs";
import { read_graphics_asset } from "./graphics-assets.mjs";

const root = path.resolve(import.meta.dirname, "../..");
export const IOS_PAGES_RUNTIME = [
    "index.html", "build/v86_app.js", "build/ios-import-worker.js", "build/ios-install-worker.js",
    "build/libv86.mjs", "build/cpu-worker.js", "build/vcpu-worker.js",
    "build/v86-arm64.wasm", "build/v86-arm64-fallback.wasm", "build/v86-arm64-parallel.wasm",
    "build/v86-gles.js", "build/glslang.wasm", "build/glbridge/manifest.json",
];
const hash = bytes => createHash("sha256").update(bytes).digest("hex");

export function ios_pages_release_assets()
{
    const assets = new Map([...read_install_assets(root)].map(([name, bytes]) =>
        ["build/ios-install-fixtures/" + name, bytes]));
    assets.set("build/ios-guest/libv86gles.dylib", read_graphics_asset(root));
    assets.set("build/ios-guest/13G37/libv86gles.dylib", read_graphics_asset(root, "13G37"));
    // Use the same profile selection as the importer, including acceleration.
    for(const profile of IOS_RESTORES)
        for(const asset of Object.values(ios_import_assets(profile)))
            if(!assets.has("build/" + asset)) throw Error(ios_restore_label(profile) + ": unshipped import asset " + asset);
    return assets;
}

export async function check_ios_pages(target, expected_directory = path.join(root, "build/pages"))
{
    if(!target) throw Error("Missing Pages directory or deployment URL");
    const base = /^https?:\/\//.test(target) ? new URL(target.replace(/\/?$/, "/")) : null;
    const assets = ios_pages_release_assets();
    const graphics = JSON.parse(await fs.readFile(path.join(expected_directory, "build/glbridge/manifest.json"), "utf8"));
    const runtime = [...IOS_PAGES_RUNTIME, ...graphics.files.map(name => "build/glbridge/" + name)];
    for(const name of runtime) assets.set(name, await fs.readFile(path.join(expected_directory, name)));
    for(const [name, expected] of assets)
    {
        let bytes;
        if(base)
        {
            const response = await fetch(new URL(name, base), { signal: AbortSignal.timeout(30000) });
            if(!response.ok) throw Error(name + ": HTTP " + response.status);
            if(name === "index.html" && (response.headers.get("cross-origin-opener-policy") !== "same-origin" ||
                response.headers.get("cross-origin-embedder-policy") !== "require-corp"))
                throw Error("Pages must enable cross-origin isolation for the iPhone CPU workers");
            bytes = new Uint8Array(await response.arrayBuffer());
        }
        else bytes = await fs.readFile(path.join(target, name));
        if(hash(bytes) !== hash(expected)) throw Error(name + ": content differs from the verified build/release");
    }
    return IOS_RESTORES.map(profile => ios_restore_label(profile) + ": import assets verified");
}

if(process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
{
    if(process.argv.length > 4) throw Error("usage: check-pages.mjs <directory|deployment URL> [expected Pages directory]");
    for(const result of await check_ios_pages(process.argv[2], process.argv[3])) console.log(result);
}
