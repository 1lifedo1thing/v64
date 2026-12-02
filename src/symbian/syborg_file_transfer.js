// The stock file server keeps E: mounted. Each UART packet is acknowledged
// before the next one is sent, bounding both host and guest working memory.
const PAYLOAD = 502;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

function command(op, value = 0, count = 0)
{
    const bytes = new Uint8Array(512);
    const view = new DataView(bytes.buffer);
    view.setUint16(0, 0xFFFF, true);
    bytes[2] = op;
    view.setUint32(4, value, true);
    view.setUint16(8, count, true);
    return bytes;
}

export async function send_belle_file(file, send, signal)
{
    const name = file?.name;
    const install = /\.sisx?$/i.test(name);
    const dir = install ? "E:\\INSTALL\\" : "E:\\Transfer\\";
    if(typeof name !== "string" || !name.length || name.length + dir.length > 256 ||
        /^ |[. ]$|[\x00-\x1F"*/:<>?\\|\uFFFE\uFFFF]/.test(name))
        throw new Error("Choose a filename that fits in " + dir);
    if(typeof file.slice !== "function" || !Number.isSafeInteger(file.size) || file.size < 0 || file.size > 0x7FFFFFFF)
        throw new Error("Expected a file within the Symbian RFile size limit");

    async function transmit(packet)
    {
        const start = Date.now();
        for(;;)
        {
            signal?.throwIfAborted();
            const status = await send(packet);
            if(status === 0) return;
            if(status === -11) throw new Error(dir + name + " already contains a different file");
            if(status !== -18) throw new Error("Symbian file transfer failed (" + status + ") for " + dir + name);
            if(Date.now() - start >= 20000) throw new Error("The phone’s file service is still starting. Retry from the Belle home screen.");
            await pause(25);
        }
    }
    const begin = command(1, file.size, name.length);
    begin[3] = Number(install);
    const view = new DataView(begin.buffer);
    for(let i = 0; i < name.length; i++) view.setUint16(10 + 2 * i, name.charCodeAt(i), true);
    await transmit(begin);
    try
    {
        for(let offset = 0; offset < file.size;)
        {
            const chunk = new Uint8Array(await file.slice(offset, offset + PAYLOAD * 128).arrayBuffer());
            for(let i = 0; i < chunk.length; i += PAYLOAD)
            {
                const bytes = chunk.subarray(i, i + PAYLOAD);
                const packet = command(2, offset, bytes.length);
                packet.set(bytes, 10);
                await transmit(packet);
                offset += bytes.length;
            }
        }
        await transmit(command(3));
        return dir + name;
    }
    catch(error)
    {
        // A fresh begin also discards an interrupted transfer after restart.
        try { await send(command(4)); } catch { /* Keep the original error. */ }
        throw error;
    }
}
