import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { syborg_components_name } from "../../src/symbian/syborg_compose.js";
import { SYBORG_PROFILE, SYBORG_N8_PROFILE } from "../../src/symbian/syborg_profile.js";
import { check_pages_assets } from "../check-pages-assets.mjs";

const root = path.resolve(import.meta.dirname, "../..");

export async function symbian_pages_assets(build = path.join(root, "build"))
{
    const assets = new Map();
    const components = [SYBORG_PROFILE, SYBORG_N8_PROFILE].map(syborg_components_name);
    for(const name of [...components, "syborg-screenplay-runtime.mjs", "syborg-screenplay-runtime.wasm"])
        assets.set("build/" + name, await readFile(path.join(root, "bios/symbian-syborg", name)));
    assets.set("build/syborg-screenplay.mjs", await readFile(path.join(root, "tools/symbian/screenplay/screenplay.mjs")));
    for(const name of ["symbian-import-worker.js", "symbian-archive.js", "symbian-archive.wasm"])
        assets.set("build/" + name, await readFile(path.join(build, name)));
    return assets;
}

export async function check_symbian_pages(target, assets)
{
    if(/^https?:\/\//.test(target))
    {
        const home = await fetch(target, { signal: AbortSignal.timeout(30000) });
        if(!home.ok) throw Error("Nokia import homepage: HTTP " + home.status);
        const version = (await home.text()).match(/<a id="version" href="[^"]*">([0-9a-f]{20})<\/a>/)?.[1];
        if(!version) throw Error("The published homepage has no Pages asset version");
        assets = new Map([...assets].map(([name, bytes]) => [name + "?" + version, bytes]));
    }
    await check_pages_assets(target, assets);
}

if(process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
{
    if(process.argv.length !== 3) throw Error("usage: check-pages.mjs <directory|deployment URL>");
    await check_symbian_pages(process.argv[2], await symbian_pages_assets());
    console.log("Nokia 5800 and N8 firmware import and ScreenPlay assets verified at " + process.argv[2]);
}
