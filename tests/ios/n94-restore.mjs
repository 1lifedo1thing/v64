// Local test-only source for the N94 recovery guest. The guest sends all
// writes through IOStorageFamily, the original PPN FTL, and the original IOP.
import fs from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { SYSTEM_OFFSET } from "../../src/ios/boot_media.js";
import { HFSPlus } from "../../src/ios/hfsplus.js";
import { write_hfsx_data } from "../../src/ios/hfsx_data.js";
import { lwvm_header } from "../../src/ios/nand_volumes.js";
import { PPN_DATA } from "../../src/apple/ppn_geometry.js";
import { install_system_file, prepare_system_mounts, rewrite_daemon } from "../../src/ios/system_volume.js";
import { DISPLAY_DAEMONS, SYSTEM_GL_LIBRARY, link_guest_gles } from "../../src/ios/guest_load.js";
import { cellular_apn_file, cellular_roaming_file, offline_radio_file, offline_setup_file, systembag } from "../../src/ios/provision.js";

const SECTOR = 4096;

export function n94_restore_source(media, profile, mode, diagnostics = [], graphics_directory)
{
    let fd = fs.openSync(media, "r"), frames, error, pending;
    const systemSize = profile.system_bytes, patches = new Map();
    const read_system = (at, length) => {
        const bytes = Buffer.alloc(length);
        const stock = Math.max(0, Math.min(length, systemSize - at));
        if(stock && fs.readSync(fd, bytes, 0, stock, SYSTEM_OFFSET + at) !== stock)
            throw new Error("Short read of the prepared N94 system volume");
        for(const [start, patch] of patches)
        {
            const lo = Math.max(at, start), hi = Math.min(at + length, start + patch.length);
            if(lo < hi) bytes.set(patch.subarray(lo - start, hi - start), lo - at);
        }
        return bytes;
    };

    function frame(offset, bytes)
    {
        const payload = Math.ceil(bytes.length / SECTOR) * SECTOR;
        const record = new Uint8Array(12 + payload);
        const view = new DataView(record.buffer);
        view.setBigUint64(0, BigInt(offset), true);
        view.setUint32(8, payload, true);
        record.set(bytes, 12);
        return record;
    }

    function* records(header, systemStart, dataStart, data)
    {
        if((mode === "data" || mode === "system") && patches.size)
        {
            const sectors = new Set();
            for(const [at, bytes] of patches)
                for(let start = Math.floor(at / SECTOR) * SECTOR; start < at + bytes.length; start += SECTOR)
                    sectors.add(start);
            for(const at of sectors) yield frame(systemStart + at, read_system(at, SECTOR));
        }
        const systemEnd = Math.max(systemSize, ...Array.from(patches, ([at, bytes]) => at + bytes.length));
        for(let at = 0; mode === "volumes" && at < systemEnd; at += PPN_DATA)
        {
            const bytes = read_system(at, Math.min(PPN_DATA, systemEnd - at));
            // The native FTL must map zero-filled system blocks too. In
            // particular, the dyld cache signs and reads its zero pages.
            yield frame(systemStart + at, bytes);
            if(at % (64 << 20) === 0) console.log("N94 restored system bytes", at, "/", systemSize);
        }
        if(data) for(const [at, bytes] of data) yield frame(dataStart + at, bytes);
        if(mode !== "system") yield frame(0, header);
        if(mode === "probe") yield frame(systemStart, read_system(0, SECTOR));
        yield new Uint8Array(12);
    }

    async function prepare(block, count)
    {
        if(block !== SECTOR || !Number.isSafeInteger(count) || count <= 0)
            throw new Error("Invalid N94 logical disk geometry");
        const size = block * count;
        const chunk = 2 ** Math.ceil(Math.log2(size / 1024));
        const dataChunk = 1 + Math.ceil(systemSize / chunk);
        const dataEnd = Math.floor(size / chunk) - 8;
        if(dataChunk >= dataEnd) throw new Error("The system and data volumes do not fit the N94 disk");
        console.log("N94 logical disk", size, "bytes");
        let data;
        if(mode === "volumes" || mode === "data" || mode === "system")
        {
            const system = await new HFSPlus(read_system).open();
            if(profile.build === "13G37")
            {
                const write = (at, bytes) => {
                    if(at + bytes.length > (dataChunk - 1) * chunk) throw new Error("HFS write exceeds the N94 system partition");
                    patches.set(at, bytes.slice());
                };
                await prepare_system_mounts(system, write, undefined, mode === "system");
                if(graphics_directory)
                {
                    const library = fs.readFileSync(join(graphics_directory, "libv86gles.dylib"));
                    await install_system_file(system, write, SYSTEM_GL_LIBRARY, library, 0o755);
                    for(const path of DISPLAY_DAEMONS)
                    {
                        const executable = await rewrite_daemon(system, write, path, deflateSync,
                            bytes => link_guest_gles(bytes, SYSTEM_GL_LIBRARY));
                        fs.writeFileSync(join(graphics_directory, path.split("/").at(-1)), executable);
                    }
                }
            }
            if(mode === "system")
            {
                frames = records(null, chunk, 0, null);
                return;
            }
            const ios9 = profile.build === "13G37";
            const missing_effaceable = Boolean(process.env.N94_NO_EFFACEABLE);
            const files = [];
            if(ios9 || missing_effaceable)
                files.push({ path: "/keybags/systembag.kb", bytes: systembag("N94", !missing_effaceable), dir_mode: 0o700, mode: 0o600 });
            const cellular = process.env.N94_CELLULAR_PROBE === "1";
            if(ios9 || cellular) files.push(offline_radio_file(!cellular));
            if(cellular)
                for(const file of [cellular_roaming_file(), cellular_apn_file()])
                    if(!(await system.lookup("/private/var" + file.path))) files.push(file);
            if(ios9)
            {
                if(!cellular) files.push(offline_setup_file());
                files.push(...diagnostics);
            }
            data = new Map();
            await write_hfsx_data(system, (dataEnd - dataChunk) * chunk, (at, bytes) => {
                for(let done = 0; done < bytes.length;)
                {
                    const offset = (at + done) % SECTOR, start = at + done - offset;
                    const count = Math.min(bytes.length - done, SECTOR - offset);
                    if(!data.has(start)) data.set(start, new Uint8Array(SECTOR));
                    data.get(start).set(bytes.subarray(done, done + count), offset);
                    done += count;
                }
            }, files);
        }
        frames = records(lwvm_header(dataChunk, size, "N94"), chunk, dataChunk * chunk, data);
    }

    return {
        available() { if(error) throw error; return !!frames; },
        write(bytes) {
            const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
            if(bytes.length === 4) throw new Error("N94 native disk write returned " + view.getInt32(0, true));
            if(bytes.length !== 12 || frames) throw new Error("Expected N94 logical disk geometry");
            prepare(view.getUint32(0, true), Number(view.getBigUint64(4, true))).catch(e => { error = e; });
        },
        read(length) {
            pending ||= frames.next().value;
            if(!pending) return null;
            const bytes = pending.subarray(0, length);
            pending = bytes.length < pending.length ? pending.subarray(bytes.length) : null;
            return bytes;
        },
        close() {
            if(fd !== -1) fs.closeSync(fd);
            fd = -1;
        },
    };
}
