// Generate a local recovery fixture from the owner's prepared system volume.
import fs from "node:fs";
import { HFSPlus } from "../../../src/ios/hfsplus.js";
import { read_ios_media } from "../../../src/ios/boot_media.js";
import { N94_IOS9_RESTORE } from "../../../src/ios/catalog.js";
import { cellular_apn_file, cellular_roaming_file, offline_radio_file, offline_setup_file } from "../../../src/ios/provision.js";
import { zip_data_offset, zip_entries } from "../../../src/android/zip.js";

const media = fs.openSync(process.argv[2], "r");
try
{
    function read(offset, size)
    {
        const bytes = Buffer.alloc(size);
        return bytes.subarray(0, fs.readSync(media, bytes, 0, size, offset));
    }
    const { system } = await read_ios_media(read, N94_IOS9_RESTORE);
    const volume = await new HFSPlus((offset, size) => read(system.offset + offset, size)).open();
    const root = "/private/var/", entries = [];
    await volume.walk_tree(root.slice(0, -1), path => {
        const name = path.slice(root.length);
        if(name && !name.includes("/")) entries.push(name);
    });
    if(!entries.includes("mobile") || !entries.includes("root")) throw new Error("Incomplete 13G37 Data seed");
    console.log("static const char *const stock_entries[] = {");
    for(const name of entries) console.log("    " + JSON.stringify(name) + ",");
    console.log("    0\n};");
    const cellular = process.env.N94_CELLULAR_PROBE === "1";
    const radio = offline_radio_file(!cellular);
    const setup = cellular ? null : offline_setup_file();
    console.log(`static const unsigned char radio_plist[] = { ${radio.bytes.join(", ")} };`);
    console.log(`static const unsigned char setup_plist[] = { ${setup?.bytes.join(", ") ?? "0"} };`);
    console.log(`static const unsigned setup_plist_length = ${setup?.bytes.length ?? 0};`);
    for(const [name, file] of [["roaming_plist", cellular_roaming_file()], ["managed_apn_plist", cellular_apn_file()]])
    {
        const bytes = cellular && !(await volume.lookup("/private/var" + file.path)) ? file.bytes : null;
        console.log(`static const unsigned char ${name}[] = { ${bytes?.join(", ") ?? "0"} };`);
        console.log(`static const unsigned ${name}_length = ${bytes?.length ?? 0};`);
    }
    let trekArchiveSize = 0;
    console.log("static const struct { const char *name; unsigned offset, size; } trek_components[] = {");
    if(cellular)
    {
        const archive = await volume.lookup("/usr/standalone/update/Trek.Release.bbfw");
        if(archive?.type !== "file") throw new Error("13G37 is missing the original Trek archive");
        const bytes = await volume.contents(archive);
        trekArchiveSize = bytes.length;
        const readTrek = (at, count) => bytes.subarray(at, at + count);
        const members = await zip_entries(readTrek, bytes.length);
        for(const name of ["amss.mbn", "osbl.mbn", "dbl.mbn", "restoredbl.mbn", "Info.plist", "Options.plist"])
        {
            const member = members.find(item => item.name === name);
            if(!member || member.method !== 0 || (member.flags & 1) || member.compressed_size !== member.size)
                throw new Error("13G37 has an unsupported Trek member " + name);
            const offset = await zip_data_offset(readTrek, member);
            if(offset + member.size > bytes.length) throw new Error("Truncated 13G37 Trek member " + name);
            console.log(`    { ${JSON.stringify(name)}, ${offset}, ${member.size} },`);
        }
    }
    console.log("    { 0, 0, 0 }\n};");
    console.log(`static const unsigned trek_archive_size = ${trekArchiveSize};`);
}
finally { fs.closeSync(media); }
