// A ScreenPlay register write and the ordered DMA accesses it made. Retain
// the input bytes so replay can rebuild host resources without reading live RAM.
const REGISTER = 20;
const ACCESS = 12;
const VIRTUAL = 1, WRITE = 2, SUCCESS = 4;
const MAX_DMA = 64 * 1024 * 1024;
const PAGE_SIZE = 1024 * 1024;
const MAX_COMMAND = 128 * 1024 * 1024;
const RAW = 0, GZIP = 1;
export const SCREENPLAY_RESET = 0x1000;

function invalid_journal()
{
    return new Error("Invalid Belle ScreenPlay snapshot journal");
}

function byte_stream(bytes)
{
    return new globalThis.ReadableStream({ "start": controller => {
        controller.enqueue(bytes);
        controller.close();
    } });
}

export function valid_screenplay_pages(pages)
{
    return Array.isArray(pages) && pages.every(page => Array.isArray(page) && page.length === 3 &&
        Number.isInteger(page[1]) && page[1] >= REGISTER && page[1] <= MAX_COMMAND &&
        page[2] instanceof Uint8Array && (page[0] === RAW ? page[2].length === page[1] :
            page[0] === GZIP && page[2].length > 0 && page[2].length < page[1]));
}

export async function screenplay_page_data([encoding, length, bytes], scratch)
{
    if(encoding === RAW) return bytes;
    if(typeof DecompressionStream !== "function") throw new Error("This browser cannot decompress a Belle ScreenPlay snapshot");
    const out = scratch?.length >= length ? scratch.subarray(0, length) : new Uint8Array(length);
    const reader = byte_stream(bytes).pipeThrough(new DecompressionStream("gzip")).getReader();
    let at = 0;
    try
    {
        while(true)
        {
            const { done, value } = await reader.read();
            if(done) break;
            if(at + value.length > length) throw invalid_journal();
            out.set(value, at);
            at += value.length;
        }
        if(at !== length) throw invalid_journal();
        return out;
    }
    catch(error)
    {
        await reader.cancel().catch(() => {});
        throw error;
    }
    finally { reader.releaseLock(); }
}

export function screenplay_journal(initial = [], page_size = PAGE_SIZE, command_limit = MAX_COMMAND)
{
    const pages = initial.slice();
    let recorded = pages.reduce((total, page) => total + page[1], 0);
    let stored = pages.reduce((total, page) => total + page[2].length, 0);
    let page = null, used = 0;
    let command = new Uint8Array(Math.min(1024, command_limit));
    let view = new DataView(command.buffer), size = 0;
    let fault = null, closed = false;
    let background = Promise.resolve();

    function seal(bytes)
    {
        const index = pages.length;
        pages.push([RAW, bytes.length, bytes]);
        stored += bytes.length;
        if(bytes.length < 4096 || typeof CompressionStream !== "function") return;
        // Pages are immutable once sealed. A save can write either the raw
        // page or its compressed replacement while capture continues later.
        background = background.then(async () => {
            if(closed) return;
            const packed = byte_stream(bytes).pipeThrough(new CompressionStream("gzip"));
            const compressed = new Uint8Array(await new Response(packed).arrayBuffer());
            if(closed || compressed.length >= bytes.length) return;
            pages[index] = [GZIP, bytes.length, compressed];
            stored += compressed.length - bytes.length;
        }).catch(() => {});
    }

    function fail_command()
    {
        fault = new Error("A Belle ScreenPlay command exceeded the snapshot journal's per-command limit");
        command = view = null;
        return -1;
    }

    function reserve(length)
    {
        if(fault) return -1;
        const end = size + length;
        if(end > command_limit) return fail_command();
        if(end > command.length)
        {
            const capacity = Math.min(command_limit, Math.max(end, command.length * 2));
            const next = new Uint8Array(capacity);
            next.set(command.subarray(0, size));
            command = next;
            view = new DataView(next.buffer);
        }
        const offset = size;
        size = end;
        return offset;
    }

    return {
        begin(register, value, user, ttbr)
        {
            size = 0;
            if(reserve(REGISTER) < 0) return false;
            view.setUint32(4, register | Number(user), true);
            view.setUint32(8, value, true);
            view.setBigUint64(12, ttbr, true);
            return true;
        },
        access(address, data, virtual, write, success)
        {
            if(data.length > MAX_DMA) { fail_command(); return; }
            const payload = success && !write ? data.length : 0;
            const offset = reserve(ACCESS + payload);
            if(offset < 0) return;
            view.setUint32(offset, address, true);
            view.setUint32(offset + 4, data.length, true);
            view.setUint32(offset + 8, (virtual ? VIRTUAL : 0) | (write ? WRITE : 0) | (success ? SUCCESS : 0), true);
            if(payload) command.set(data, offset + ACCESS);
        },
        end()
        {
            if(fault) return;
            view.setUint32(0, size, true);
            if(used && used + size > page_size)
            {
                seal(page.subarray(0, used));
                page = null;
                used = 0;
            }
            if(size > page_size)
            {
                seal(command.slice(0, size));
                command = new Uint8Array(Math.min(1024, command_limit));
                view = new DataView(command.buffer);
            }
            else
            {
                if(!page) page = new Uint8Array(page_size);
                page.set(command.subarray(0, size), used);
                used += size;
            }
            recorded += size;
        },
        get_state()
        {
            if(fault) throw fault;
            return used ? [...pages, [RAW, used, page.subarray(0, used)]] : pages.slice();
        },
        size: () => fault ? null : recorded,
        stored_size: () => stored + used,
        close()
        {
            closed = true;
            fault = new Error("Belle ScreenPlay snapshot history is closed");
            page = command = view = null;
            pages.length = 0;
            used = stored = 0;
        },
    };
}

export function screenplay_replay(bytes)
{
    if(!(bytes instanceof Uint8Array) || bytes.length > MAX_COMMAND) throw invalid_journal();
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let at = 0, end = 0, command = 0, diverged = false;
    const word = offset => view.getUint32(offset, true);
    return {
        next()
        {
            if(diverged || at !== end)
                throw new Error("Belle ScreenPlay snapshot replay did not match its DMA history at register write " + command);
            if(at === bytes.length) return null;
            if(at + REGISTER > bytes.length) throw invalid_journal();
            const length = word(at), flags = word(at + 4);
            if(length < REGISTER || at + length > bytes.length ||
                (flags === SCREENPLAY_RESET ? length !== REGISTER : flags > 41 || !!(flags & 2)))
                throw invalid_journal();
            end = at + length;
            const args = [flags & ~1, word(at + 8), !!(flags & 1), view.getBigUint64(at + 12, true)];
            if(flags === SCREENPLAY_RESET && (args[1] || args[3])) throw invalid_journal();
            at += REGISTER;
            command++;
            return args;
        },
        access(address, data, virtual, write)
        {
            // Catch divergence after returning from WASM, so the current GL
            // command can unwind through its normal failure path.
            if(diverged) return false;
            if(at + ACCESS > end || word(at) !== address || word(at + 4) !== data.length || data.length > MAX_DMA)
            {
                diverged = true;
                return false;
            }
            const flags = word(at + 8);
            const direction = (virtual ? VIRTUAL : 0) | (write ? WRITE : 0);
            const success = !!(flags & SUCCESS);
            const payload = success && !write ? data.length : 0;
            if((flags & ~SUCCESS) !== direction || at + ACCESS + payload > end)
            {
                diverged = true;
                return false;
            }
            if(payload) data.set(bytes.subarray(at + ACCESS, at + ACCESS + payload));
            at += ACCESS + payload;
            return success;
        },
    };
}
