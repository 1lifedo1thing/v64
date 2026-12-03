import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export async function read_pages_file(url, name)
{
    for(let attempt = 1; ; attempt++)
    {
        let response;
        try
        {
            response = await fetch(url, { signal: AbortSignal.timeout(30000) });
            if(response.ok)
                return { headers: response.headers, bytes: Buffer.from(await response.arrayBuffer()) };
            await response.body?.cancel();
            throw Error("HTTP " + response.status);
        }
        catch(error)
        {
            // A 5xx or a connection lost mid-download can clear after Pages publishes.
            if(attempt === 3 || (response && !response.ok && response.status < 500))
                throw Error(name + ": " + error.message, { cause: error });
            console.warn(`Retrying ${url} after attempt ${attempt}/3: ${error.message}`);
            await delay(2000 * attempt);
        }
    }
}

export async function check_pages_assets(target, assets)
{
    if(!target) throw Error("Missing Pages directory or deployment URL");
    const base = /^https?:\/\//.test(target) ? new URL(target.replace(/\/?$/, "/")) : null;
    for(const [name, expected] of assets)
    {
        let bytes;
        if(base)
        {
            const file = await read_pages_file(new URL(name, base), name);
            if(name === "index.html" && (file.headers.get("cross-origin-opener-policy") !== "same-origin" ||
                file.headers.get("cross-origin-embedder-policy") !== "require-corp"))
                throw Error("Pages must enable cross-origin isolation for the CPU workers");
            bytes = file.bytes;
        }
        else bytes = await fs.readFile(path.join(target, name));
        if(!bytes.equals(expected)) throw Error(name + ": content differs from the verified build/release");
    }
}
