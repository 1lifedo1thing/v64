import fs from "node:fs/promises";
import path from "node:path";

export async function check_pages_assets(target, assets)
{
    if(!target) throw Error("Missing Pages directory or deployment URL");
    const base = /^https?:\/\//.test(target) ? new URL(target.replace(/\/?$/, "/")) : null;
    for(const [name, expected] of assets)
    {
        let bytes;
        if(base)
        {
            const response = await fetch(new URL(name, base), { signal: AbortSignal.timeout(30000) });
            if(!response.ok) throw Error(name + ": HTTP " + response.status);
            if(name === "index.html" && (response.headers.get("cross-origin-opener-policy") !== "same-origin" ||
                response.headers.get("cross-origin-embedder-policy") !== "require-corp"))
                throw Error("Pages must enable cross-origin isolation for the CPU workers");
            bytes = Buffer.from(await response.arrayBuffer());
        }
        else bytes = await fs.readFile(path.join(target, name));
        if(!bytes.equals(expected)) throw Error(name + ": content differs from the verified build/release");
    }
}
