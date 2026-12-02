import { a32_user_ranges } from "../arm/backdoor_a32.js";
import { STATE_OFFSETS } from "../arm/state_layout.js";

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
    const renderer = await create({
        "read": (address, bytes, virtual) => screenplay_memory(cpu, profile, address, bytes, virtual, false),
        "write": (address, bytes, virtual) => screenplay_memory(cpu, profile, address, bytes, virtual, true),
        "frame": (width, height, rgba) => {
            if(!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
                width > 2048 || height > 2048 || rgba.length !== width * height * 4) throw new Error("Invalid ScreenPlay frame");
            if(!pixels || pixels.width !== width || pixels.height !== height)
                pixels = { width, height, data: new Uint8ClampedArray(rgba.length) };
            pixels.data.set(rgba);
            dirty = true;
            frames++;
        },
        "lost": lost,
    });
    if(!renderer["available"]()) throw new Error("Nokia Belle ScreenPlay requires WebGL 2 in the CPU thread");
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
                    return renderer["read"](offset, user(regs), ttbr(regs)) >>> 0;
                },
                write(offset, width, value) {
                    if(width !== 4 || (offset & 3)) return;
                    const regs = registers();
                    renderer["write"](offset, value >>> 0, user(regs), ttbr(regs));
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
        reset() { renderer["reset"](); presented = pixels = null; dirty = false; frames = 0; },
        destroy() { renderer["destroy"](); presented = pixels = null; },
        summary() { return { "backend": "screenplay", "available": renderer["available"](), "frames": frames }; },
    };
}
