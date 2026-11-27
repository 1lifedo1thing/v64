// The iPhone firmware never leaves this browser worker or its local disk.
import { assemble_n90, verify_restore_keys, write_prepared_n90 } from "../ios/assemble.js";
import { ios_restore, N90_RESTORE } from "../ios/catalog.js";
import { assemble_n94 } from "../ios/n94_assemble.js";
import { inspect_ipsw_restore, ipsw_open } from "../ios/ipsw.js";
import { ios_media_size, read_ios_media } from "../ios/boot_media.js";
import { read_nand_boot } from "../ios/nand_boot.js";
import { is_sparse_ppn_header, open_sparse_nand, open_sparse_ppn } from "../ios/sparse_nand.js";
import { reset_install_trust } from "../ios/install_trust.js";
import { n94_ppn_geometry, ppn_offset } from "../apple/ppn_geometry.js";

const reader = file => async (at, size) => new Uint8Array(await file.slice(at, at + size).arrayBuffer());

function disk_store(handle)
{
    return {
        read(at, size) {
            const bytes = new Uint8Array(size);
            return bytes.subarray(0, handle.read(bytes, { at }));
        },
        write(at, bytes) {
            if(handle.write(bytes, { at }) !== bytes.length) throw new Error("Incomplete write to browser storage");
        },
        resize(size) { handle.truncate(size); },
    };
}

function nand_store(handle)
{
    const disk = open_sparse_nand(handle, true);
    return { write: disk.write, resize(size) {
        if(size !== disk.size) throw new Error("Incorrect iPhone NAND size");
    } };
}

async function check_n94_partitions(read)
{
    const signatures = await Promise.all([0, 1].flatMap(bus => [0, 1].map(row => read(ppn_offset(bus, 0, row), 4))));
    const grdn = new TextEncoder().encode("ndrG");
    if(!signatures.some(bytes => grdn.every((byte, at) => bytes[at] === (byte ^ 255))))
        throw new Error("The NAND does not contain an N94 partition table");
}

globalThis.onmessage = async ({ data }) => {
    let previousStage = "", previous = 0, directory, scratch, nand, cleanup, ppn, ppn_cleanup;
    const progress = (stage, done, total) => {
        const percent = Math.min(100, Math.floor(done * 100 / total));
        if(stage !== previousStage || percent !== previous)
        {
            previousStage = stage;
            previous = percent;
            globalThis.postMessage({ progress: [stage, percent] });
        }
    };
    try
    {
        const read = reader(data.file);
        const profile = data.model === undefined && data.build === undefined ? undefined : ios_restore(data.model, data.build);
        if((data.model !== undefined || data.build !== undefined) && !profile) throw new Error("Unknown iPhone firmware profile");
        if(data.op === "inspect")
        {
            const ipsw = await inspect_ipsw_restore(read, data.file.size, profile, progress);
            globalThis.postMessage({ result: { model: ipsw.profile.model, build: ipsw.profile.build, components: ipsw.components } });
            return;
        }
        if(data.op === "keys")
        {
            const ipsw = await ipsw_open(read, data.file.size);
            const failures = await verify_restore_keys(ipsw, data.keys, profile, (name, ok, message) =>
                globalThis.postMessage({ check: [name, ok, message] }), progress);
            globalThis.postMessage({ result: failures });
            return;
        }
        const import_nand = data.op === "import-n94-nand";
        const boot_media = data.op === "import-n94-boot-media";
        if(!(import_nand || boot_media || data.op === "import" || data.op === "reset") || !/^[A-Za-z0-9_-]+$/.test(data.id))
            throw new Error("Invalid iPhone disk request");
        const selected = profile || N90_RESTORE;
        if(data.op === "reset" && selected !== N90_RESTORE) throw new Error("This iPhone does not yet support resetting its data");
        const ipsw = data.op === "import" ? await inspect_ipsw_restore(read, data.file.size, selected, progress) : null;
        directory = await navigator.storage.getDirectory();
        for(const name of ["v86", "disks"]) directory = await directory.getDirectoryHandle(name, { create: true });
        if(ipsw && selected.machine === "s5l8940")
        {
            if(!/^[A-Za-z0-9_-]+$/.test(data.nand_id) || data.nand_id === data.id)
                throw new Error("Missing separate iPhone 4s NAND destination");
            let library = null;
            if(data.acceleration)
            {
                const file = data.library;
                const path = selected.build === "13G37" ? "ios-guest/13G37/libv86gles.dylib" : "ios-guest/libv86gles.dylib";
                const response = file ? null : await fetch(new URL(path, globalThis.location.href));
                if(!file && !response.ok) throw new Error("The iPhone graphics adapter is missing");
                library = new Uint8Array(await (file || response).arrayBuffer());
            }
            const ios9 = selected.build === "13G37";
            const response = await fetch(new URL("ios-install-fixtures/v86-n94-restore" + (ios9 ? "-ios9" : ""), globalThis.location.href));
            if(!response.ok) throw new Error("The iPhone 4s restore helper is missing. Build with make ios-install-assets.");
            const helper = new Uint8Array(await response.arrayBuffer());
            let data_helper = null, platform_helper = null;
            if(ios9)
            {
                const response = await fetch(new URL("ios-install-fixtures/v86-n94-data-ios9", globalThis.location.href));
                if(!response.ok) throw Error("The iOS 9 protected Data helper is missing. Build with make ios-install-assets.");
                data_helper = new Uint8Array(await response.arrayBuffer());
            }
            const platform = await fetch(new URL("ios-install-fixtures/v86-n94-platform-ios" + (ios9 ? "9" : "6"), globalThis.location.href));
            if(!platform.ok) throw Error("The iPhone 4s virtual platform helper is missing. Build with make ios-install-assets.");
            platform_helper = new Uint8Array(await platform.arrayBuffer());
            const components = {};
            for(const [key, name] of [["agent", "v86-app-agent" + (ios9 ? "-ios9" : "")], ["bootstrap", "libv86appbootstrap.dylib"],
                ["policy", "libv86install" + (ios9 ? "-ios9" : "") + ".dylib"]])
            {
                const response = await fetch(new URL("ios-install-fixtures/" + name, globalThis.location.href));
                if(!response.ok) throw new Error("The iPhone installation helper is missing. Build with make ios-install-assets.");
                components[key] = new Uint8Array(await response.arrayBuffer());
            }
            const { V86 } = await import(new URL("libv86.mjs", globalThis.location.href).href);
            cleanup = data.id + ".img";
            ppn_cleanup = data.nand_id + ".img";
            nand = await (await directory.getFileHandle(cleanup, { create: true })).createSyncAccessHandle();
            ppn = await (await directory.getFileHandle(ppn_cleanup, { create: true })).createSyncAccessHandle();
            await assemble_n94(ipsw, data.keys, disk_store(nand), open_sparse_ppn(ppn, true), library, helper, V86,
                new URL("v86-arm64.wasm", globalThis.location.href).href, progress, data.cellular === true, selected, data_helper, platform_helper, components);
            nand.flush(); ppn.flush(); nand.close(); ppn.close();
            nand = ppn = null;
            cleanup = ppn_cleanup = null;
            globalThis.postMessage({ result: true });
            return;
        }
        if(import_nand || boot_media)
        {
            const raw_nand = import_nand && n94_ppn_geometry(data.file.size);
            if(import_nand)
            {
                if(selected.machine !== "s5l8940" || !raw_nand && !is_sparse_ppn_header(await read(0, 8)))
                    throw new Error("Choose a raw or packed N94 PPN NAND image");
                if(raw_nand) await check_n94_partitions(read);
            }
            else
            {
                if(selected.machine !== "s5l8940" || data.file.size !== ios_media_size(selected))
                    throw new Error("Choose prepared N94 boot media for this firmware build");
                await read_ios_media(read, selected);
            }
            cleanup = data.id + ".img";
            nand = await (await directory.getFileHandle(cleanup, { create: true })).createSyncAccessHandle();
            const target = raw_nand ? open_sparse_ppn(nand, true) : disk_store(nand);
            const stage = import_nand ? "Copying N94 NAND" : "Copying N94 boot media";
            for(let at = 0; at < data.file.size;)
            {
                const length = Math.min(4 * 1024 * 1024, data.file.size - at);
                const bytes = await read(at, length);
                if(bytes.length !== length) throw new Error("Short read from N94 image");
                if(!raw_nand || new Uint32Array(bytes.buffer).some(word => word !== 0)) target.write(at, bytes);
                at += length;
                progress(stage, at, data.file.size);
            }
            let size = raw_nand ? target.size : data.file.size;
            if(import_nand && !raw_nand)
            {
                const packed = open_sparse_ppn(nand);
                if(!packed) throw new Error("Invalid packed N94 NAND image");
                await check_n94_partitions(packed.read);
                size = packed.size;
            }
            nand.flush();
            nand.close();
            nand = null;
            cleanup = null;
            globalThis.postMessage({ result: size });
            return;
        }
        if(data.op === "reset")
        {
            const name = data.id + ".img";
            const current = await directory.getFileHandle(name);
            const access = await current.createSyncAccessHandle();
            let files;
            try { files = await read_nand_boot((open_sparse_nand(access) || disk_store(access)).read); }
            finally { access.close(); }
            const base = await directory.getFileHandle(data.id + ".ios-system").catch(() => {
                throw new Error("The original system volume is missing. Import the IPSW again to make a new iPhone disk.");
            });
            scratch = await base.createSyncAccessHandle();
            cleanup = data.id + ".ios-reset";
            const replacement = await directory.getFileHandle(cleanup, { create: true });
            if(typeof replacement.move !== "function") throw new Error("This browser cannot replace an iPhone disk safely");
            nand = await replacement.createSyncAccessHandle();
            await write_prepared_n90(disk_store(scratch).read, nand_store(nand), {
                kernel: new Uint8Array(files.kernel), tree: new Uint8Array(files.tree),
                logo: files.logo && new Uint8Array(files.logo), library: files.library && new Uint8Array(files.library),
                cellular: data.cellular === true,
                ...(files.install ? (() => { const cleared = reset_install_trust(files.kernel, files.install); return { kernel: cleared.kernel, install: cleared.state }; })() : {}),
            }, progress);
            nand.flush();
            nand.close();
            nand = null;
            scratch.close();
            scratch = null;
            // Only replace the writable disk after its replacement is complete.
            await replacement.move(name);
            cleanup = null;
            globalThis.postMessage({ result: true });
            return;
        }
        let library = null;
        if(data.acceleration)
        {
            if(data.library) library = new Uint8Array(await data.library.arrayBuffer());
            else
            {
                const response = await fetch(new URL("ios-guest/libv86gles.dylib", globalThis.location.href));
                if(!response.ok) throw new Error("The iPhone graphics adapter is missing. Choose a built libv86gles.dylib or turn off graphics acceleration for a diagnostic boot.");
                library = new Uint8Array(await response.arrayBuffer());
            }
        }
        // Keep the prepared, immutable system partition so Reset can
        // rebuild the data volume without asking for the firmware keys.
        cleanup = data.id + ".ios-system";
        scratch = await (await directory.getFileHandle(cleanup, { create: true })).createSyncAccessHandle();
        nand = await (await directory.getFileHandle(data.id + ".img", { create: true })).createSyncAccessHandle();
        const components = {};
        for(const [key, name] of [["agent", "v86-app-agent"], ["bootstrap", "libv86appbootstrap.dylib"], ["policy", "libv86install.dylib"]])
        {
            const response = await fetch(new URL("ios-install-fixtures/" + name, globalThis.location.href));
            if(!response.ok) throw new Error("The iPhone installation helper is missing. Build it with make ios-install-fixtures before importing this firmware.");
            components[key] = new Uint8Array(await response.arrayBuffer());
        }
        await assemble_n90(ipsw, data.keys, disk_store(scratch), nand_store(nand), library, progress, components, data.cellular === true);
        nand.flush();
        nand.close();
        nand = null;
        scratch.close();
        scratch = null;
        cleanup = null;
        globalThis.postMessage({ result: true });
    }
    catch(error)
    {
        console.error(error);
        globalThis.postMessage({ error: error?.message || String(error) });
    }
    finally
    {
        nand?.close();
        ppn?.close();
        scratch?.close();
        if(directory && cleanup) await directory.removeEntry(cleanup).catch(() => {});
        if(directory && ppn_cleanup) await directory.removeEntry(ppn_cleanup).catch(() => {});
    }
};
