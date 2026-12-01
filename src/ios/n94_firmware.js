// Expose the owner's original Trek package where the stock flashless modem
// loader looks for it. These are generic firmware bytes, with no device ticket.
import { SHA256 } from "../image/sha256.js";
import { zip_entries, zip_stream } from "../android/zip.js";
import { install_system_directory, install_system_file } from "./system_volume.js";

export const N94_TREK_DIRECTORY = "/usr/local/standalone/firmware/Baseband/Trek";
const fingerprints = {
    "10B329": "c9e5f2bd91b9e8563eda2fd861788a1c24a6c41de23328cb52159e83a59504ed",
    "13G37": "1946a09e04d2e1baddc4475a31ba95a01574a5b6fa8a2b81e9d4cbd2846ba5bc",
};
const names = ["amss.mbn", "osbl.mbn", "dbl.mbn", "restoredbl.mbn", "Info.plist", "Options.plist"];

export async function prepare_n94_firmware(volume, write, build)
{
    if(!fingerprints[build]) throw Error("Unsupported N94 baseband firmware build");
    const archive = await volume.lookup("/usr/standalone/update/Trek.Release.bbfw");
    if(archive?.type !== "file") throw Error("Missing the original N94 Trek firmware archive");
    const bytes = await volume.contents(archive);
    if(new SHA256().update(bytes).hex() !== fingerprints[build]) throw Error("Unexpected original N94 Trek firmware");
    const read = (at, count) => bytes.subarray(at, at + count);
    const entries = await zip_entries(read, bytes.length, { max_entries: 16, max_directory_bytes: 65536 });
    const files = [];
    for(const name of names)
    {
        const matches = entries.filter(entry => entry.name === name);
        if(matches.length !== 1 || matches[0].size > 24 * 1024 * 1024) throw Error("Invalid N94 Trek member: " + name);
        const contents = new Uint8Array(matches[0].size);
        let at = 0;
        await zip_stream(read, matches[0], chunk => { contents.set(chunk, at); at += chunk.length; });
        files.push({ name, contents });
    }
    // Validate all inputs before touching the private system overlay.
    let path = "";
    for(const component of N94_TREK_DIRECTORY.slice(1).split("/"))
    {
        path += "/" + component;
        const existing = await volume.lookup(path);
        if(existing && existing.type !== "directory") throw Error("Unexpected N94 firmware directory: " + path);
        if(!existing) await install_system_directory(volume, write, path);
    }
    await install_system_file(volume, write, N94_TREK_DIRECTORY + "/Trek-personalized.zip", bytes);
    for(const { name, contents } of files)
        await install_system_file(volume, write, N94_TREK_DIRECTORY + "/" + name, contents);
    return { archive_sha256: fingerprints[build], members: files.map(({ name, contents }) => ({ name, bytes: contents.length })) };
}
