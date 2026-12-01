// Prepare a local kernel that trusts the locally linked executables and
// the guest graphics library.
import fs from "node:fs";
import { join, resolve } from "node:path";
import { open_volume } from "./hfs_edit.mjs";
import { read_graphics_asset } from "./graphics-assets.mjs";
import { trust_n94_diagnostic } from "./n94-diagnostic-trust.mjs";
import { macho_parse } from "../../src/apple/macho.js";
import { ios_media_size, read_ios_media, write_ios_media_header } from "../../src/ios/boot_media.js";
import { N94_IOS9_RESTORE } from "../../src/ios/catalog.js";
import { HFSPlus } from "../../src/ios/hfsplus.js";
import { DISPLAY_DAEMONS, LOCKDOWN_DAEMON, SYSTEM_GL_APPLICATIONS, SYSTEM_GL_LIBRARY, graphics_kernel,
    link_guest_gles } from "../../src/ios/guest_load.js";

const [kernelPath, systemPath, libPath, output, mode, ...extra] = process.argv.slice(2);
if(kernelPath === "--n94-media")
{
    if(!output || mode) throw new Error("usage: graphics-kernel.mjs --n94-media stock-boot.img restored-graphics-directory new-boot.img");
    await n94_media(systemPath, libPath, output);
    process.exit(0);
}
if(!output || extra.length || mode && mode !== "--offline")
    throw new Error("usage: graphics-kernel.mjs stock-kernel linked-system.hfs libv86gles.dylib new-kernel [--offline]");
const fd = fs.openSync(systemPath, "r");
try
{
    const volume = await open_volume(fd), daemons = [];
    for(const path of DISPLAY_DAEMONS) daemons.push(await volume.contents(await volume.lookup(path)));
    const library = fs.readFileSync(libPath), systemLibrary = await volume.lookup(SYSTEM_GL_LIBRARY);
    if(systemLibrary)
    {
        if(!library.equals(await volume.contents(systemLibrary))) throw new Error("System and data graphics libraries differ");
        for(const path of SYSTEM_GL_APPLICATIONS)
        {
            const executable = await volume.contents(await volume.lookup(path));
            if(macho_parse(executable).dylibs.includes(SYSTEM_GL_LIBRARY)) daemons.push(executable);
        }
    }
    const lockdown = mode === "--offline" ? await volume.contents(await volume.lookup(LOCKDOWN_DAEMON)) : null;
    fs.writeFileSync(output, graphics_kernel(fs.readFileSync(kernelPath), daemons, library, lockdown), { flag: "wx" });
}
finally { fs.closeSync(fd); }
console.log("Prepared local N90 kernel with graphics CodeDirectory trust entries");

async function n94_media(input, graphics, target)
{
    const profile = N94_IOS9_RESTORE;
    const source = fs.openSync(input, "r");
    let copied = false;
    try
    {
        if(fs.fstatSync(source).size !== ios_media_size(profile)) throw new Error("Incorrect N94 boot media size");
        const read = (offset, length) => {
            const bytes = Buffer.alloc(length);
            if(fs.readSync(source, bytes, 0, length, offset) !== length) throw new Error("Short N94 boot media read");
            return bytes;
        };
        const { kernel, tree, logo, system } = await read_ios_media(read, profile);
        const volume = await new HFSPlus((at, length) => read(system.offset + at, length)).open();
        const library = read_graphics_asset(resolve(import.meta.dirname, "../.."), profile.build);
        if(!library.equals(fs.readFileSync(join(graphics, "libv86gles.dylib"))))
            throw new Error("The restored NAND must use the release 13G37 graphics library");
        const daemons = [];
        for(const path of DISPLAY_DAEMONS)
        {
            const expected = link_guest_gles(await volume.contents(await volume.lookup(path)), SYSTEM_GL_LIBRARY);
            const restored = fs.readFileSync(join(graphics, path.split("/").at(-1)));
            if(!restored.equals(expected)) throw new Error("The restored graphics executable does not match the 13G37 system volume: " + path);
            daemons.push(restored);
        }
        const parts = { kernel: trust_n94_diagnostic(kernel, library, ...daemons), tree, ...(logo ? { logo } : {}) };
        fs.copyFileSync(input, target, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE);
        copied = true;
        const fd = fs.openSync(target, "r+");
        try
        {
            write_ios_media_header({ write(at, bytes) {
                if(fs.writeSync(fd, bytes, 0, bytes.length, at) !== bytes.length) throw new Error("Short N94 boot media write");
            } }, profile, parts);
            fs.fsyncSync(fd);
        }
        finally { fs.closeSync(fd); }
    }
    catch(error)
    {
        if(copied) fs.unlinkSync(target);
        throw error;
    }
    finally { fs.closeSync(source); }
    console.log("Prepared 13G37 boot media for the matching restored graphics NAND");
}
