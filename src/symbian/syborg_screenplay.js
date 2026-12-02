import { a32_user_ranges } from "../arm/backdoor_a32.js";
import { STATE_OFFSETS } from "../arm/state_layout.js";
import { screenplay_journal, screenplay_page_data, screenplay_replay, SCREENPLAY_RESET, valid_screenplay_pages } from "./syborg_screenplay_journal.js";

const SCREENPLAY_STATE_VERSION = 1;

function valid_frame(width, height, rgba)
{
    return Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0 &&
        width <= 2048 && height <= 2048 && rgba.length === width * height * 4;
}

// Resolve the whole access before writing. Cross-page user buffers follow the
// issuing process's permissions. Neither register windows nor flash accept DMA writes.
export function screenplay_memory(cpu, profile, address, bytes, virtual, write)
{
    if(address !== (address >>> 0) || address + bytes.length > 0x100000000) return false;
    const ranges = virtual ? a32_user_ranges(address, bytes.length, write, cpu) : [[address, bytes.length]];
    if(!ranges) return false;
    for(const [pa, length] of ranges)
        if(cpu.ram_offset(pa, length) < 0 &&
            (write || pa < profile.rofs_address || pa + length > profile.rofs_address + profile.rofs_window_size)) return false;
    let offset = 0;
    for(const [pa, length] of ranges)
    {
        const part = bytes.subarray(offset, offset + length);
        const ram = cpu.ram_offset(pa, length);
        if(write) cpu.write_blob_physical(part, pa);
        else if(ram >= 0) part.set(cpu.mem8.subarray(ram, ram + length));
        else part.set(new Uint8Array(cpu.wasm_memory.buffer,
            cpu.mem8.byteOffset + cpu.memory_size[0] + pa - profile.rofs_address, length));
        offset += length;
    }
    return true;
}

export async function prepare_syborg_screenplay(cpu, profile, url, lost)
{
    const { default: create } = await import(url);
    let pixels = null, frames = 0, dirty = false;
    let presented = null;
    let instance, staging, closed = false;

    function dispose(next)
    {
        next.history.close();
        next.renderer["destroy"]();
    }

    async function open(history = [])
    {
        const next = { replay: null, history: screenplay_journal(history), capturing: false, renderer: null };
        function access(address, bytes, virtual, write)
        {
            if(next.replay) return next.replay.access(address, bytes, virtual, write);
            if(next !== instance) return false;
            const success = screenplay_memory(cpu, profile, address, bytes, virtual, write);
            if(next.capturing) next.history.access(address, bytes, virtual, write, success);
            return success;
        }
        next.renderer = await create({
            "read": (address, bytes, virtual) => access(address, bytes, virtual, false),
            "write": (address, bytes, virtual) => access(address, bytes, virtual, true),
            "frame": (width, height, rgba) => {
                if(next !== instance) return;
                if(!valid_frame(width, height, rgba)) throw new Error("Invalid ScreenPlay frame");
                if(!pixels || pixels.width !== width || pixels.height !== height)
                    pixels = { width, height, data: new Uint8ClampedArray(rgba.length) };
                pixels.data.set(rgba);
                dirty = true;
                frames++;
            },
            "lost": () => { if(next === instance) lost?.(); },
        });
        if(!next.renderer["available"]())
        {
            dispose(next);
            throw new Error("Nokia Belle ScreenPlay requires WebGL 2 in the CPU thread");
        }
        return next;
    }

    function check_state(state)
    {
        if(!Array.isArray(state) || state.length !== 4 || state[0] !== SCREENPLAY_STATE_VERSION ||
            !valid_screenplay_pages(state[1]) ||
            !Number.isSafeInteger(state[2]) || state[2] < 0)
            throw new Error("Unsupported Belle ScreenPlay snapshot state");
        const frame = state[3];
        if(frame === null ? state[2] !== 0 : !Array.isArray(frame) || frame.length !== 3 || !state[2] ||
            !(frame[2] instanceof Uint8Array) || !valid_frame(frame[0], frame[1], frame[2]))
            throw new Error("Invalid Belle ScreenPlay snapshot frame");
    }

    instance = await open();
    const registers = () => new DataView(cpu.wasm_memory.buffer, cpu.state_base);
    const user = regs => (regs.getUint32(STATE_OFFSETS.pstate, true) & 31) === 16;
    const ttbr = regs => regs.getBigUint64(STATE_OFFSETS.ttbr0_el1, true);
    return {
        attach()
        {
            cpu.io.register_mmio(0xC000F000, 0x1000, {
                name: "Belle ScreenPlay",
                read(offset, width) {
                    if(width !== 4 || (offset & 3)) return 0;
                    const regs = registers();
                    return instance.renderer["read"](offset, user(regs), ttbr(regs)) >>> 0;
                },
                write(offset, width, value) {
                    if(width !== 4 || (offset & 3) || offset < 8 || offset > 40) return;
                    const regs = registers();
                    const in_user_mode = user(regs), table = ttbr(regs);
                    instance.capturing = instance.history.begin(offset, value, in_user_mode, table);
                    try { instance.renderer["write"](offset, value >>> 0, in_user_mode, table); }
                    finally { instance.capturing = false; instance.history.end(); }
                },
            });
        },
        present(hub, full)
        {
            if(!pixels) return false;
            if(dirty || full)
            {
                const { width, height } = pixels;
                if(presented !== pixels || full)
                {
                    hub.set_size_graphical(width, height, width, height, 32);
                    presented = pixels;
                }
                hub.update_buffer([{ pixels, screen_x: 0, screen_y: 0, buffer_x: 0, buffer_y: 0, buffer_width: width, buffer_height: height }]);
                dirty = false;
            }
            return true;
        },
        reset()
        {
            instance.history.begin(SCREENPLAY_RESET, 0, false, 0n);
            instance.history.end();
            instance.renderer["reset"]();
            presented = pixels = null;
            dirty = false;
            frames = 0;
        },
        destroy()
        {
            closed = true;
            dispose(instance);
            if(staging) dispose(staging);
            staging = null;
            presented = pixels = null;
        },
        get_state()
        {
            if(!instance.renderer["available"]()) throw new Error("Belle ScreenPlay device was lost");
            const history = instance.history.get_state();
            const frame = pixels && [pixels.width, pixels.height, new Uint8Array(pixels.data)];
            return [SCREENPLAY_STATE_VERSION, history, frames, frame];
        },
        check_state,
        async prepare_state(state)
        {
            check_state(state);
            if(closed) throw new Error("Belle ScreenPlay is closed");
            // Keep the live renderer intact until replay and snapshot preflight finish.
            const next = await open(state[1]);
            try
            {
                let operation, scratch, commands = 0;
                for(const page of state[1])
                {
                    const bytes = await screenplay_page_data(page, scratch);
                    if(bytes !== page[2] && (!scratch || bytes.length > scratch.length)) scratch = bytes;
                    const replay = next.replay = screenplay_replay(bytes);
                    while((operation = replay.next()))
                    {
                        if(operation[0] === SCREENPLAY_RESET) next.renderer["reset"]();
                        else next.renderer["write"](...operation);
                        if(++commands % 512 === 0) await new Promise(resolve => setTimeout(resolve, 0));
                        if(closed || !next.renderer["available"]())
                            throw new Error("Belle ScreenPlay device was lost during snapshot replay");
                    }
                    next.replay = null;
                }
                if(closed) throw new Error("Belle ScreenPlay closed during snapshot replay");
            }
            catch(error)
            {
                dispose(next);
                throw error;
            }
            staging = next;
            return () => {
                if(staging !== next) return;
                staging = null;
                dispose(next);
            };
        },
        set_state(state)
        {
            if(!staging) throw new Error("The Belle ScreenPlay snapshot was not prepared");
            dispose(instance);
            instance = staging;
            staging = null;
            instance.replay = null;
            const frame = state[3];
            pixels = frame && { width: frame[0], height: frame[1], data: new Uint8ClampedArray(frame[2]) };
            presented = null;
            dirty = !!pixels;
            frames = state[2];
        },
        summary() { return { "backend": "screenplay", "available": instance.renderer["available"](), "frames": frames,
            "snapshot_history_bytes": instance.history.size(), "snapshot_history_stored_bytes": instance.history.stored_size() }; },
    };
}
