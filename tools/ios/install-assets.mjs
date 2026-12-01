// Ship only v86's own ARMv7 code; no SDK/framework/firmware bytes.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { check_install_components } from "../../src/ios/install_components.js";

const names = { agent: "v86-app-agent", bootstrap: "libv86appbootstrap.dylib", policy: "libv86install.dylib",
    restore: "v86-n94-restore", restore9: "v86-n94-restore-ios9", data9: "v86-n94-data-ios9",
    platform9: "v86-n94-platform-ios9", platform6: "v86-n94-platform-ios6",
    agent9: "v86-app-agent-ios9", policy9: "libv86install-ios9.dylib" };
const sources = ["ios-api.h", "app-native.h", "app-native-ios9.h", "app-code-hash.h", "app-agent.c",
    "app-agent.entitlements.plist", "app-service.c", "app-bootstrap.c", "install-policy.c", "build-apps.sh",
    "recovery-shell.c", "n94-storage.h", "n94-install-data.h", "build-shell.sh", "n94-platform.c"];
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const source_hashes = root => Object.fromEntries(sources.map(name =>
    ["tools/ios/guest/" + name, hash(fs.readFileSync(path.join(root, "tools/ios/guest", name)))]));

function read_components(directory)
{
    const components = Object.fromEntries(Object.entries(names).map(([key, name]) =>
        [key, new Uint8Array(fs.readFileSync(path.join(directory, name)))]));
    check_install_components(components);
    check_install_components({ agent: components.agent9, policy: components.policy9, bootstrap: components.bootstrap });
    return new Map(Object.entries(names).map(([key, name]) => [name, components[key]]));
}

export function read_install_assets(root)
{
    const directory = path.join(root, "bios/ios-install");
    const manifest = JSON.parse(fs.readFileSync(path.join(directory, "manifest.json"), "utf8"));
    if(manifest.format !== "v86-ios-install-assets" || manifest.version !== 1 || manifest.build !== "10B329" || manifest.protocol !== 1)
        throw Error("Unrecognized iPhone helper manifest");
    for(const [name, digest] of Object.entries(source_hashes(root)))
        if(manifest.sources[name] !== digest)
            throw Error("iPhone helper sources changed: rebuild with make ios-install-assets-refresh on macOS");
    const assets = read_components(directory);
    for(const [name, bytes] of assets)
        if(hash(bytes) !== manifest.files[name]) throw Error("Corrupt iPhone helper asset: " + name);
    return assets;
}

if(process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
{
    const release = process.argv[2] === "--refresh";
    if(process.argv.length > (release ? 3 : 2)) throw Error("usage: install-assets.mjs [--refresh]");
    const root = path.resolve(import.meta.dirname, "../..");
    const directory = path.join(root, "bios/ios-install"), build = path.join(root, "build/ios-install-fixtures");
    if(release)
    {
        const assets = read_components(build);
        fs.mkdirSync(directory, { recursive: true });
        for(const [name, bytes] of assets) fs.writeFileSync(path.join(directory, name), bytes);
        fs.writeFileSync(path.join(directory, "manifest.json"), JSON.stringify({
            format: "v86-ios-install-assets", version: 1, build: "10B329", protocol: 1,
            sources: source_hashes(root), files: Object.fromEntries([...assets].map(([name, bytes]) => [name, hash(bytes)])),
        }, null, 2) + "\n");
        console.log("Recorded original v86 installation helpers and source provenance");
    }
    else
    {
        const assets = read_install_assets(root);
        fs.mkdirSync(build, { recursive: true });
        for(const [name, bytes] of assets) fs.writeFileSync(path.join(build, name), bytes);
        console.log("Verified and copied iPhone installation helper assets");
    }
}
