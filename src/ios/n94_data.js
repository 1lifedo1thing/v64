// Commands for the original iOS 9 recovery environment. Native HFS creates
// file protection metadata and MobileKeyBag creates this VM's system keybag.
const encoder = new TextEncoder();
const valid_path = path => typeof path === "string" && path.startsWith("/") &&
    !path.includes("\0") && !path.split("/").some(part => part === "." || part === "..");

export function n94_data_source(entries, files, progress = () => {})
{
    const commands = [], directories = new Set();
    for(const name of entries)
    {
        if(!name || name.includes("/") || !valid_path("/" + name)) throw Error("Invalid N94 Data seed entry");
        commands.push({ op: 1, path: "/" + name });
    }
    function directory(path, uid = 0, gid = uid, mode = 0o755)
    {
        if(!valid_path(path)) throw Error("Invalid N94 Data directory");
        const parent = path.slice(0, path.lastIndexOf("/"));
        if(parent && !directories.has(parent)) directory(parent, uid, gid);
        if(!directories.has(path)) { commands.push({ op: 2, path, uid, gid, mode }); directories.add(path); }
    }
    directory("/root/Library/Logs");
    directory("/mobile/Library/Logs/MobileInstallation", 501);
    for(const file of files)
    {
        if(!valid_path(file.path) || !(file.bytes instanceof Uint8Array) || file.bytes.length > 16 << 20)
            throw Error("Invalid N94 Data file");
        const parent = file.path.slice(0, file.path.lastIndexOf("/"));
        if(parent) directory(parent, file.uid ?? 0, file.gid ?? file.uid ?? 0, file.dir_mode ?? 0o755);
        commands.push({ ...file, op: 3 });
    }
    let pending, terminated = false;
    const records = (function* () {
        for(const [index, command] of commands.entries())
        {
            const path = encoder.encode(command.path), data = command.bytes || new Uint8Array(0);
            if(path.length > 500) throw Error("N94 Data path is too long");
            const record = new Uint8Array(24 + path.length + data.length), v = new DataView(record.buffer);
            [command.op, path.length, data.length, command.uid ?? 0, command.gid ?? command.uid ?? 0, command.mode ?? 0o644].forEach((n, i) => v.setUint32(i * 4, n, true));
            record.set(path, 24); record.set(data, 24 + path.length);
            progress("Preparing protected iPhone 4s data", index, commands.length);
            yield record;
        }
        progress("Finishing protected iPhone 4s data", 0, 1);
        terminated = true;
        yield new Uint8Array(24);
    })();
    const source = {
        complete: false,
        available() { return true; },
        write() { throw Error("Unexpected protected Data response"); },
        read(length) {
            pending ||= records.next().value;
            if(!pending) return null;
            const bytes = pending.subarray(0, length);
            pending = bytes.length < pending.length ? pending.subarray(bytes.length) : null;
            return bytes;
        },
        close() { source.complete = terminated && !pending; },
    };
    return source;
}
