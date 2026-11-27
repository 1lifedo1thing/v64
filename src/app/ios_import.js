// The VM manager keeps IPSW files and keys out of its saved configuration.
import { delete_disk, finish_disk, make_room, replace_disk_record, reserve_disk } from "./browser_disks.js";
import { query_append } from "./emulator_bridge.js";
import { N90_RESTORE, N94_IOS6_RESTORE } from "../ios/catalog.js";
import { N94_PPN, n94_ppn_geometry } from "../apple/ppn_geometry.js";
import { ios_media_size } from "../ios/boot_media.js";

export { N90_RESTORE };

function worker_request(message, options)
{
    const worker = new Worker("build/ios-import-worker.js" + query_append(), { type: "module" });
    return new Promise((resolve, reject) => {
        const close = () => { worker.terminate(); options.signal?.removeEventListener("abort", abort); };
        const abort = () => { close(); reject(new Error("Cancelled")); };
        if(options.signal?.aborted) { abort(); return; }
        options.signal?.addEventListener("abort", abort);
        worker.onmessage = ({ data }) => {
            if(data.progress) { options.progress?.(...data.progress); return; }
            if(data.check) { options.check?.(...data.check); return; }
            close();
            if(data.error) reject(new Error(data.error));
            else resolve(data.result);
        };
        worker.onerror = error => {
            close();
            reject(new Error("The iPhone import worker could not start: " + (error.message || "build/ios-import-worker.js")));
        };
        worker.postMessage(message);
    });
}

export function inspect_ios_package(file, options = {})
{
    return worker_request({ op: "inspect", file, model: options.profile?.model, build: options.profile?.build }, options);
}

export function verify_ios_keys(file, keys, options = {})
{
    return worker_request({ op: "keys", file, keys, model: options.profile?.model, build: options.profile?.build }, options);
}

async function discard_import(id)
{
    let directory = await navigator.storage.getDirectory();
    for(const name of ["v86", "disks"]) directory = await directory.getDirectoryHandle(name);
    const remove_scratch = () => directory.removeEntry(id + ".ios-system").catch(error => {
        if(error.name !== "NotFoundError") throw error;
    });
    for(let attempt = 0; attempt < 20; attempt++)
    {
        try { await remove_scratch(); await delete_disk(id); return; }
        catch(error)
        {
            if(attempt === 19) throw error;
            await new Promise(resolve => setTimeout(resolve, 100));
        }
    }
}

export async function reset_ios_data(id, progress, cellular = false)
{
    await make_room(2 * 1024 ** 3);
    await worker_request({ op: "reset", id, cellular }, { progress });
    await replace_disk_record(id, N90_RESTORE.nand_bytes);
}

export async function import_ios_package(file, keys, label, options)
{
    // Only written NAND chunks and the original system volume count.
    const profile = options.profile || N90_RESTORE;
    const size = ios_media_size(profile);
    const full_n94 = profile === N94_IOS6_RESTORE;
    const { id } = await reserve_disk(full_n94 ? 6 * 1024 ** 3 : profile === N90_RESTORE ? 4 * 1024 ** 3 : size, options.prefs);
    let nand_id;
    try
    {
        if(full_n94) nand_id = (await reserve_disk(0, options.prefs)).id;
        await worker_request({ op: "import", id, file, keys,
            nand_id,
            model: profile.model, build: profile.build,
            acceleration: options.acceleration, library: options.library || null, cellular: options.cellular === true }, options);
        if(options.signal?.aborted) throw new Error("Cancelled");
        const disk = await finish_disk(id, label, { source: file.name, size, ios: { model: profile.model, build: profile.build } });
        if(nand_id)
        {
            const target = await finish_disk(nand_id, label + " NAND", { source: file.name, size: N94_PPN.bytes,
                ios: { model: profile.model, build: profile.build } });
            return { ...disk, nand: { kind: "browser", path: target.path, size: N94_PPN.bytes } };
        }
        return { ...disk, nand: null };
    }
    catch(error)
    {
        const cleanup = await Promise.allSettled([id, nand_id].filter(Boolean).map(discard_import));
        const failed = cleanup.find(result => result.status === "rejected");
        if(failed) throw new Error(error.message + "; failed to remove incomplete media: " + failed.reason.message);
        throw error;
    }
}

export async function import_n94_nand(file, label, options)
{
    const profile = options.profile;
    if(profile?.machine !== "s5l8940") throw new Error("Choose a raw or packed N94 PPN NAND image");
    const reservation = n94_ppn_geometry(file.size) ? profile.system_bytes : file.size;
    return import_n94_image("import-n94-nand", file, label, reservation, options);
}

export async function import_n94_boot_media(file, label, options)
{
    const profile = options.profile;
    if(profile?.machine !== "s5l8940" || file.size !== ios_media_size(profile))
        throw new Error("Choose prepared N94 boot media for this firmware build");
    return import_n94_image("import-n94-boot-media", file, label, file.size, options);
}

async function import_n94_image(op, file, label, reservation, options)
{
    const { model, build } = options.profile;
    const { id } = await reserve_disk(reservation, options.prefs);
    try
    {
        const size = await worker_request({ op, id, file, model, build }, options);
        if(options.signal?.aborted) throw new Error("Cancelled");
        const { path } = await finish_disk(id, label, { source: file.name, size, ios: { model, build } });
        return { kind: "browser", path, size };
    }
    catch(error)
    {
        await discard_import(id);
        throw error;
    }
}
