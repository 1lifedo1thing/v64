// Local test-only source for the N94 recovery guest. The guest sends all
// writes through IOStorageFamily, the original PPN FTL, and the original IOP.
import fs from "node:fs";
import { SYSTEM_OFFSET } from "../../src/ios/boot_media.js";
import { HFSPlus } from "../../src/ios/hfsplus.js";
import { write_hfsx_data } from "../../src/ios/hfsx_data.js";
import { lwvm_header } from "../../src/ios/nand_volumes.js";
import { PPN_DATA } from "../../src/apple/ppn_geometry.js";
import { prepare_system_mounts } from "../../src/ios/system_volume.js";
import { offline_radio_file, offline_setup_file, systembag } from "../../src/ios/provision.js";

const SECTOR = 4096;

export function n94_restore_source(media, profile, mode)
{
    let fd = fs.openSync(media, "r"), frames, error, pending;
    const systemSize = profile.system_bytes, patches = new Map();
    const read_system = (at, length) => {
        const bytes = Buffer.alloc(length);
        if(fs.readSync(fd, bytes, 0, length, SYSTEM_OFFSET + at) !== length)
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
        if(mode === "data" && patches.size)
        {
            const sectors = new Set();
            for(const [at, bytes] of patches)
                for(let start = Math.floor(at / SECTOR) * SECTOR; start < at + bytes.length; start += SECTOR)
                    sectors.add(start);
            for(const at of sectors) yield frame(systemStart + at, read_system(at, SECTOR));
        }
        for(let at = 0; mode === "volumes" && at < systemSize; at += PPN_DATA)
        {
            const bytes = read_system(at, Math.min(PPN_DATA, systemSize - at));
            if(bytes.some(byte => byte)) yield frame(systemStart + at, bytes);
            if(at % (64 << 20) === 0) console.log("N94 restored system bytes", at, "/", systemSize);
        }
        if(data) for(const [at, bytes] of data) yield frame(dataStart + at, bytes);
        yield frame(0, header);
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
        if(mode === "volumes" || mode === "data")
        {
            const system = await new HFSPlus(read_system).open();
            if(profile.build === "13G37")
                await prepare_system_mounts(system, (at, bytes) => patches.set(at, bytes.slice()), undefined, false);
            const files = profile.build === "13G37" ? [
                { path: "/keybags/systembag.kb", bytes: systembag("N94", !process.env.N94_NO_EFFACEABLE), dir_mode: 0o700, mode: 0o600 },
                offline_radio_file(), offline_setup_file(),
            ] : [];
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
