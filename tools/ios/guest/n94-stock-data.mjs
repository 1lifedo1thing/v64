// Generate a local recovery fixture from the owner's prepared system volume.
import fs from "node:fs";
import { HFSPlus } from "../../../src/ios/hfsplus.js";
import { read_ios_media } from "../../../src/ios/boot_media.js";
import { N94_IOS9_RESTORE } from "../../../src/ios/catalog.js";
import { offline_radio_file, offline_setup_file } from "../../../src/ios/provision.js";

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
    for(const [name, file] of [["radio_plist", offline_radio_file()], ["setup_plist", offline_setup_file()]])
        console.log(`static const unsigned char ${name}[] = { ${file.bytes.join(", ")} };`);
}
finally { fs.closeSync(media); }
