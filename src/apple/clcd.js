// The portrait N90 boot surface in reserved DRAM. Both XNU's boot console
// and the CLCD scanout use 32-bit 0x00RRGGBB pixels.
export const N90_VIDEO = { base: 0x5F700000, width: 640, height: 960, stride: 2560 };

export class AppleCLCD
{
    constructor(cpu, hub, vic, { base = 0x89000000, color = 0x89200000, dsi = 0x89500000, irq = 42,
        frame = N90_VIDEO.base, color_status_w1c = false, h4p_window = false, dma = null, command_port = 0 } = {})
    {
        this.cpu = cpu;
        this.vic = vic;
        this.irq = irq;
        this.frame = frame;
        this.h4p_window = h4p_window;
        this.hub = hub;
        this.backlight = 2047;
        this.rgba = new Uint8ClampedArray(N90_VIDEO.stride * N90_VIDEO.height);
        // Native panel pixels are 0x00RRGGBB; a full-brightness frame can
        // pack RGBA with one 32-bit store on little-endian hosts.
        this.rgba32 = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1 ?
            new Uint32Array(this.rgba.buffer) : null;
        this.scanout_bytes = null;
        /** @type {?Uint32Array} */
        this.composited_ui = null;
        this.overlay = false;
        this.translate = address => address;
        this.shown = new Uint32Array(N90_VIDEO.width * N90_VIDEO.height);
        this.blank = false;
        this.next_blank_scan = 0;
        this.regs = new Uint32Array(0x7000 / 4);
        this.color = new Uint32Array(0x2000 / 4);
        this.dsi = new Uint32Array(0x1000 / 4);
        this.ulps = 0;
        this.panel_on = true;
        this.performance = { scans: 0, scan_ms: 0, frames: 0, swaps: 0 };
        this.frame_times = new Float64Array(4096);
        this.command = null;
        this.commands = [];
        this.dirty = true;
        this.reset();
        this.read_dma_commands = null;
        this.dma_command_bytes = 0;
        if(dma && command_port)
        {
            const bytes = new Uint8Array(4096), words = new DataView(bytes.buffer);
            this.read_dma_commands = () => dma.transfer(command_port, bytes, false, used => {
                this.dma_command_bytes += used;
                for(let at = 0; at + 4 <= used; at += 4) this.command_word(words.getUint32(at, true));
            });
            dma.ports.set(command_port, this.read_dma_commands);
        }
        cpu.io.register_mmio(base, 0x7000, {
            name: "clcd",
            read: offset => this.regs[offset >>> 2],
            write: (offset, width, value) => this.write(offset, Number(value)),
        });
        // The second CLCD region in the N90 tree holds the color engine.
        cpu.io.register_mmio(color, 0x2000, {
            name: "clcd-color",
            read: offset => this.color[offset >>> 2],
            write: (offset, width, value) => {
                const slot = offset >>> 2, word = Number(value);
                // H4P color soft reset is a strobe. Wake polls until it clears.
                if(this.h4p_window && offset === 0) this.color[slot] = word & ~0x100;
                else if(offset === 0x50) this.color[slot] = (word & ~2) | (word & 1 ? 0 : 2);
                // N94's interrupt handler acknowledges color status by writing
                // each set bit back. The initialization write clears the bank.
                else if(color_status_w1c && offset === 0x68) this.color[slot] &= ~word;
                else this.color[slot] = word;
            },
        });
        cpu.io.register_mmio(dsi, 0x1000, {
            name: "mipi-dsim",
            read: offset => this.dsi[offset >>> 2],
            write: (offset, width, value) => this.write_dsi(offset, Number(value)),
        });
        hub.add_source(this);
        hub.set_mode(true);
        hub.set_size_graphical(640, 960, 640, 960, 32);
    }

    reset()
    {
        this.dsi.fill(0);
        this.color.fill(0);
        // iBoot leaves the panel timing and window active. AppleCLCD
        // checks both nonzero minus-one dimensions at 0x89200060.
        this.color[0x50 >>> 2] = 1;
        this.color[0x60 >>> 2] = (N90_VIDEO.width - 1) << 16 | (N90_VIDEO.height - 1);
        this.ulps = 0;
        this.panel_on = true;
        if(this.h4p_window) this.backlight = 2047;
        this.blank = false;
        this.next_blank_scan = 0;
        this.command = null;
        this.commands = [];
        // iBoot leaves the clock lane and all four N90 data lanes enabled.
        // Pinot sends short DCS packets before the first DSIM reconfiguration.
        this.dsi[0x10 >>> 2] = 0x7F;
        this.dsi[0] = 0x10010F;
        this.regs.fill(0);
        this.regs[0x4040 >>> 2] = 1;
        this.regs[0x4048 >>> 2] = N90_VIDEO.stride | 2;
        // AppleH4PCLCD reads the first window's size as the difference
        // between the corners at 0x4060 and 0x4070.
        this.regs[(this.h4p_window ? 0x4070 : 0x4060) >>> 2] = N90_VIDEO.width << 16 | N90_VIDEO.height;
        this.regs[0x4044 >>> 2] = this.frame;
        this.regs[0x1030 >>> 2] = N90_VIDEO.width << 16 | N90_VIDEO.height;
        this.regs[0x1038 >>> 2] = 0x100;
        this.update_irq();
        this.invalidate();
        this.notify_screen_state();
    }

    write(offset, value)
    {
        if(offset === 0x102C) this.regs[offset >>> 2] &= ~value;
        else if(offset === 0x103C) this.command_word(value >>> 0);
        else if(offset === 0x1050 && value & 1) { this.command = null; this.commands = []; }
        else this.regs[offset >>> 2] = value;
        if(offset === 0x1028 || offset === 0x102C) this.update_irq();
    }

    command_word(value)
    {
        if(!this.command)
        {
            if(!(value & 0x80000000)) return;
            // A tagged batch contains register runs. Each run supplies its
            // destination byte offset, word count and successive values.
            // Bit 29 interprets the tag as the target retrace counter.
            this.command = [value & 0xFFFF, value >>> 16 & 0x3FF, 0, 0, [], !!(value & 0x20000000)];
        }
        else
        {
            const command = this.command;
            command[1]--;
            if(command[2])
            {
                if(command[3] < this.regs.byteLength && !(command[3] & 3))
                    command[4].push([command[3], value]);
                command[3] += 4; command[2]--;
            }
            else { command[2] = value >>> 16 & 255; command[3] = value & 0xFFFF; }
        }
        if(this.command[1] === 0)
        {
            if(!this.command[2]) this.commands.push(this.command);
            this.command = null;
        }
    }

    write_dsi(offset, value)
    {
        if(offset === 0 || offset === 0x3C) return;
        const previous = this.dsi[offset >>> 2];
        if(offset === 0x2C) this.dsi[11] &= ~value;
        else this.dsi[offset >>> 2] = value;
        if(offset === 4 && value & 1)
        {
            // A DSIM reset releases the lanes even after a full power-down
            // left them in ULPS with the request bits cleared.
            this.ulps = 0;
            this.dsi[0x14 >>> 2] &= ~15;
            this.dsi[1] = 0;
        }
        // ULPS requests are triggered by rising edges. Apple's wake sequence
        // asserts exit while entry is still set, then drops exit first.
        if(offset === 0x14)
        {
            const request = value & ~previous;
            if(request & 2) this.ulps |= 0x200;
            if(request & 8) this.ulps |= (this.dsi[4] >>> 1 & 15) << 4;
            if(request & 1) this.ulps &= ~0x200;
            if(request & 4) this.ulps &= ~0xF0;
        }
        // Pinot sends Display Off/On as short DCS packets without arguments.
        const packet = value & 0xFF3F;
        if(offset === 0x34 && (packet === 0x2805 || packet === 0x2905))
        {
            this.panel_on = packet === 0x2905;
            this.invalidate();
            this.notify_screen_state();
        }
        const lanes = this.dsi[4] >>> 1 & 15;
        this.dsi[0] = 0x100000 | this.ulps | (this.ulps & 0x200 ? 0 : 0x100) |
            (lanes & ~(this.ulps >>> 4)) | (this.dsi[2] >>> 31) << 10 |
            (this.dsi[0x4C >>> 2] & 1 << 23 ? 0x80000000 : 0);
    }

    vblank_period() { return 1000 / 60; }
    update_irq()
    {
        this.vic.set_line(this.irq, !!(this.regs[0x1028 >>> 2] & this.regs[0x102C >>> 2]));
    }

    on_vblank()
    {
        this.read_dma_commands?.();
        if(this.color[0x50 >>> 2] & 1)
        {
            const frame = this.regs[0x1034 >>> 2] = (this.regs[0x1034 >>> 2] + 1) & 0xFFFF;
            while(this.commands.length)
            {
                const command = this.commands[0];
                if(command[5] && (frame - command[0] & 0x8000)) break;
                this.commands.shift();
                this.performance.swaps++;
                for(const [offset, value] of command[4]) this.regs[offset >>> 2] = value;
                this.regs[0x1048 >>> 2] = command[0];
                this.regs[0x102C >>> 2] |= 0x100;
                // The next scan compares the selected surface with shown.
                // A tag or buffer flip does not change the color transform;
                // reserve full recoloring for backlight/panel state changes.
            }
            this.regs[0x102C >>> 2] |= 1;
            this.update_irq();
        }
        // Retrace drives guest interrupts and command completion. The
        // presenter requests pixels separately; scanning here as well
        // reads the entire panel twice per displayed frame.
    }
    invalidate() { this.dirty = true; }

    set_backlight(level)
    {
        if(this.backlight !== level)
        {
            this.backlight = level;
            this.invalidate();
            this.notify_screen_state();
        }
    }

    notify_screen_state()
    {
        this.cpu.bus?.send("ios-screen-state", { "awake": this.panel_on && this.backlight > 0,
            "panel_on": this.panel_on, "backlight": this.backlight });
    }

    // Only a full-panel renderControl post is a scanout. Store its top-down
    // RGBA pixels in the current XRGB window so PMU brightness, VBL and
    // snapshots follow the same path as frames painted by the guest CPU.
    present(rgba, width, height)
    {
        if(width !== N90_VIDEO.width || height !== N90_VIDEO.height || rgba.length !== this.rgba.length) return;
        const base = this.regs[0x4044 >>> 2];
        const pages = this.surface_pages(base, rgba.length);
        if(!pages || (base & 3)) return;
        const bytes = this.scanout_bytes || (this.scanout_bytes = new Uint8Array(rgba.length));
        for(let i = 0; i < rgba.length; i += 4)
        {
            bytes[i] = rgba[i + 2];
            bytes[i + 1] = rgba[i + 1];
            bytes[i + 2] = rgba[i];
            bytes[i + 3] = 0;
        }
        let at = 0;
        for(const [physical, length] of pages)
        {
            this.cpu.write_blob_physical(bytes.subarray(at, at + length), physical);
            at += length;
        }
        this.next_blank_scan = 0;
    }

    translate_window(address, layer)
    {
        // H4P programs one window-local table for each 4 MiB of its
        // 64 MiB address space. The entries map 4 KiB pages directly to RAM.
        if(address < 0 || address >= 0x4000000) return -1;
        const table = this.regs[((0x4098 + layer * 0x1000) >>> 2) + (address >>> 22)];
        if(!table || (table & 4095)) return -1;
        const offset = this.cpu.ram_offset(table + (address >>> 12 & 1023) * 4, 4);
        if(offset < 0) return -1;
        const entry = new DataView(this.cpu.mem8.buffer, this.cpu.mem8.byteOffset + offset, 4).getUint32(0, true);
        return entry & 1 ? ((entry & 0xFFFFF000) + (address & 4095)) >>> 0 : -1;
    }

    surface_pages(base, length, layer = 0)
    {
        const pages = [];
        const window_table = this.h4p_window && (this.regs[(0x4090 + layer * 0x1000) >>> 2] & 1);
        if(!window_table && this.cpu.ram_offset(base, length) >= 0) return [[base, length]];
        for(let at = 0; at < length;)
        {
            const address = base + at, size = Math.min(4096 - (address & 4095), length - at);
            const physical = window_table ? this.translate_window(address, layer) : this.translate(address);
            if(physical < 0 || this.cpu.ram_offset(physical, size) < 0) return null;
            pages.push([physical, size]); at += size;
        }
        return pages;
    }

    surface_words(base, staging = null, count = this.shown.length, layer = 0)
    {
        if(base & 3) return null;
        const size = count * 4, pages = this.surface_pages(base, size, layer);
        if(!pages) return null;
        if(pages.length === 1)
        {
            const offset = this.cpu.ram_offset(pages[0][0], size);
            if(!(offset & 3)) return new Uint32Array(this.cpu.mem8.buffer, this.cpu.mem8.byteOffset + offset, count);
        }
        const bytes = staging || (this.scanout_bytes?.length >= size ? this.scanout_bytes :
            (this.scanout_bytes = new Uint8Array(Math.max(size, this.rgba.length))));
        let at = 0;
        for(const [physical, length] of pages)
        {
            const offset = this.cpu.ram_offset(physical, length);
            bytes.set(this.cpu.mem8.subarray(offset, offset + length), at); at += length;
        }
        return new Uint32Array(bytes.buffer, bytes.byteOffset, count);
    }

    draw_ui_layer(pixels, layer, blend)
    {
        const { width, height } = N90_VIDEO;
        const reg = offset => this.regs[(0x4000 + layer * 0x1000 + offset) >>> 2];
        const format = reg(0x40);
        if(format >>> 8 & 7) return;
        // The two UI windows fetch BGRA rows. The tiled stride spans 16 rows.
        const stride = (reg(0x48) & ~63) >>> (format & 1 ? 2 : 6);
        const src = reg(this.h4p_window ? 0x60 : 0x50);
        const src_end = reg(this.h4p_window ? 0x70 : 0x60);
        const sx = src >>> 16 & 0x7FF, sy = src & 0x7FF;
        const sw = src_end ? (src_end >>> 16 & 0x7FF) - sx : width;
        const sh = src_end ? (src_end & 0x7FF) - sy : height;
        if(sw <= 0 || sh <= 0 || stride < sx + sw || stride > 4096) return;
        const unscaled = reg(0x4C) & 1;
        const dst = unscaled ? 0 : reg(0x54);
        const dst_end = unscaled ? 0 : reg(this.h4p_window ? 0x58 : 0x64);
        const dx = dst >>> 16 & 0x7FF, dy = dst & 0x7FF;
        // H4P stores the destination extent, while N90 stores its end corner.
        const dw = dst_end ? (dst_end >>> 16 & 0x7FF) - (this.h4p_window ? 0 : dx) : sw;
        const dh = dst_end ? (dst_end & 0x7FF) - (this.h4p_window ? 0 : dy) : sh;
        const columns = Math.min(dw, width - dx), rows = Math.min(dh, height - dy);
        if(columns <= 0 || rows <= 0) return;
        const address = reg(0x44) + (sy * stride + sx) * 4;
        const count = (sh - 1) * stride + sw;
        if(address + count * 4 > 0x100000000) return;
        const source = this.surface_words(address, null, count, layer);
        if(!source) return;
        for(let y = 0; y < rows; y++)
        {
            const from = Math.floor(y * sh / dh) * stride;
            const to = (dy + y) * width + dx;
            if(!blend && dw === sw)
            {
                pixels.set(source.subarray(from, from + columns), to);
                continue;
            }
            for(let x = 0; x < columns; x++)
            {
                const pixel = source[from + Math.floor(x * sw / dw)];
                const alpha = pixel >>> 24;
                if(!blend || alpha === 255) pixels[to + x] = pixel;
                else if(alpha)
                {
                    // Core Animation supplies premultiplied source colors.
                    const background = pixels[to + x];
                    let color = 0;
                    for(let shift = 0; shift < 24; shift += 8)
                    {
                        const channel = (pixel >>> shift & 255) + Math.round((background >>> shift & 255) * (255 - alpha) / 255);
                        color |= Math.min(255, channel) << shift;
                    }
                    pixels[to + x] = color;
                }
            }
        }
    }

    compose_ui(layers)
    {
        const pixels = this.composited_ui || (this.composited_ui = new Uint32Array(this.shown.length));
        pixels.fill(0);
        if(layers & 0x100) this.draw_ui_layer(pixels, 0, false);
        if(layers & 0x200) this.draw_ui_layer(pixels, 1, !!(layers & 0x100));
        return pixels;
    }

    render(now = performance.now())
    {
        if(!this.panel_on || !this.backlight)
        {
            if(!this.dirty) return;
            this.rgba.fill(0);
            for(let i = 3; i < this.rgba.length; i += 4) this.rgba[i] = 255;
            this.dirty = false;
            this.update_display();
            return;
        }
        // A black boot surface has nothing to animate. Probe it at 10 Hz
        // until pixels appear; real VBL/interrupts stay at 60 Hz. Explicit
        // GPU posts and color changes request a scan immediately.
        const layers = this.regs[0x1038 >>> 2];
        // H4P also scales a lone UI window. Keep the ordinary full-panel
        // scan for the linear configuration with implicit stride used by iOS 9.
        const panel_size = N90_VIDEO.width << 16 | N90_VIDEO.height;
        const extent = this.h4p_window && this.regs[0x4070 >>> 2];
        const transformed = extent && (extent !== panel_size || this.regs[0x4060 >>> 2] ||
            this.regs[0x4054 >>> 2] || this.regs[0x4058 >>> 2] && this.regs[0x4058 >>> 2] !== panel_size);
        const overlay = !!(layers & 0x200) || !!(layers & 0x100) && !!transformed;
        if(this.overlay !== overlay) { this.overlay = overlay; this.invalidate(); }
        if(this.blank && !this.dirty && now < this.next_blank_scan) return;
        const started = performance.now();
        const base = this.regs[0x4044 >>> 2];
        // Prepare before taking any Wasm views: allocation can grow memory.
        // Other cores may keep writing guest RAM. Compare, remember and
        // convert one private copy, never a second view of the live surface.
        const exports = this.cpu.wm?.exports;
        const pointer = (exports?.["a64_video_rgb_changed"] &&
            exports["a64_video_prepare"]?.(this.shown.length)) >>> 0;
        const staging = pointer ? new Uint8Array(this.cpu.wasm_memory.buffer, pointer, this.rgba.length) : null;
        let words = overlay ? this.compose_ui(layers) : this.surface_words(base, staging);
        if(!words) return;
        if(staging)
        {
            // DART scatter pages were already gathered into staging. A
            // contiguous physical surface needs one native typed-array copy.
            if(words.buffer !== staging.buffer || words.byteOffset !== staging.byteOffset)
                staging.set(new Uint8Array(words.buffer, words.byteOffset, words.byteLength));
            words = new Uint32Array(staging.buffer, staging.byteOffset, this.shown.length);
            const changed = exports["a64_video_rgb_changed"]();
            if(!this.dirty && !changed)
            {
                this.performance.scans++;
                this.performance.scan_ms += performance.now() - started;
                return;
            }
        }
        let changed = this.dirty, any = 0;
        const packed = this.backlight === 2047 && this.rgba32;
        if(staging && packed && exports["a64_video_convert_bgra"])
        {
            // Keep the JS fallback's BGRA comparison state before staging is
            // recolored in place. Both native calls use preallocated memory.
            this.shown.set(words);
            this.blank = !exports["a64_video_convert_bgra"]();
            this.rgba.set(staging);
            this.next_blank_scan = now + 100;
            this.dirty = false;
            this.performance.scans++;
            this.performance.scan_ms += performance.now() - started;
            this.update_display();
            return;
        }
        for(let i = 0; i < words.length; i++)
        {
            const p = words[i];
            any |= p;
            if(!this.dirty && !((p ^ this.shown[i]) & 0xFFFFFF)) continue;
            changed = true;
            this.shown[i] = p;
            if(packed) packed[i] = 0xFF000000 | (p & 255) << 16 | p & 0xFF00 | p >>> 16 & 255;
            else
            {
                this.rgba[i * 4] = (p >>> 16 & 255) * this.backlight / 2047;
                this.rgba[i * 4 + 1] = (p >>> 8 & 255) * this.backlight / 2047;
                this.rgba[i * 4 + 2] = (p & 255) * this.backlight / 2047;
                this.rgba[i * 4 + 3] = 255;
            }
        }
        this.blank = !(any & 0xFFFFFF);
        this.next_blank_scan = now + 100;
        this.dirty = false;
        this.performance.scans++;
        this.performance.scan_ms += performance.now() - started;
        if(changed) this.update_display();
    }

    update_display()
    {
        this.frame_times[this.performance.frames % this.frame_times.length] = performance.now();
        this.performance.frames++;
        const { width, height } = N90_VIDEO;
        this.hub.update_buffer([{ pixels: { data: this.rgba, width, height }, screen_x: 0, screen_y: 0,
            buffer_x: 0, buffer_y: 0, buffer_width: width, buffer_height: height }]);
    }

    frame_timestamps()
    {
        const frames = this.performance.frames;
        return Array.from({ length: Math.min(frames, this.frame_times.length) }, (_, index) =>
            this.frame_times[(Math.max(0, frames - this.frame_times.length) + index) % this.frame_times.length]);
    }

    copy_command(command) { return command ? [...command.slice(0, 4), command[4].map(pair => pair.slice()), !!command[5]] : null; }
    get_state()
    {
        return [this.regs.slice(), this.dsi.slice(), this.ulps, this.color.slice(),
            this.copy_command(this.command), this.commands.map(command => this.copy_command(command)), this.panel_on, this.backlight];
    }
    set_state(state)
    {
        this.regs.set(state[0]); this.dsi.set(state[1]); this.ulps = state[2]; this.color.set(state[3]);
        if(this.h4p_window) this.color[0] &= ~0x100;
        this.command = this.copy_command(state[4]); this.commands = (state[5] || []).map(command => this.copy_command(command));
        this.panel_on = state[6] !== false;
        this.backlight = state[7] ?? (this.h4p_window ? 2047 : this.backlight);
        this.regs[0x1044 >>> 2] = 0;
        this.update_irq(); this.invalidate();
        this.notify_screen_state();
    }
}
