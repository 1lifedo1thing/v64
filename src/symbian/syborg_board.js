// Physical Syborg board and the reset stub captured in S0.
// Register contracts follow the pinned qembian board and Symbian BSP.
// See docs/symbian-syborg-reference.md.
import { DisplayHub } from "../display.js";
import { sha256_hex } from "../image/sha256.js";
import { syborg_accelerometer, syborg_orientation } from "./syborg_accelerometer.js";
import { syborg_audio } from "./syborg_audio.js";
import { configure_belle_helix, enable_belle_video_surface } from "./syborg_belle_video.js";
import { enable_syborg_belle_audio_clock } from "./syborg_belle_audio_clock.js";
import { syborg_irq_controller, syborg_rtc, syborg_timer, syborg_uart } from "./syborg_devices.js";
import { syborg_framebuffer } from "./syborg_framebuffer.js";
import { syborg_graphics } from "./syborg_graphics.js";
import { validate_syborg_artifacts } from "./syborg_import.js";
import { syborg_keyboard, syborg_pointer } from "./syborg_input.js";
import { enable_syborg_isc_data } from "./syborg_isc_data.js";
import { syborg_install_channel } from "./syborg_install_channel.js";
import { BELLE_TRANSFER_WINDOW } from "./syborg_file_transfer.js";
import { syborg_install_rom } from "./syborg_install_rom.js";
import { syborg_modem } from "./syborg_modem.js";
import { blank_syborg_card, syborg_nvmemory } from "./syborg_nvmemory.js";
import { find_syborg_cpu_profile, SYBORG_DIAGNOSTIC, SYBORG_N8_PROFILE, SYBORG_PROFILE, SYBORG_MIB } from "./syborg_profile.js";

export const SYBORG_LAYOUT_VERSION = 2;
const DTB_OFFSET = 0x1000, CONFIG_OFFSET = 0x400, DEVICE_ID_OFFSET = 0x800;
const STUB = Uint8Array.from([
    0x00, 0x00, 0xA0, 0xE3, // mov r0, #0
    0x04, 0x10, 0x9F, 0xE5, // ldr r1, [pc, #4]
    0x04, 0x20, 0x9F, 0xE5, // ldr r2, [pc, #4]
    0x04, 0xF0, 0x9F, 0xE5, // ldr pc, [pc, #4]
    0x00, 0x00, 0x00, 0x00, // Board ID
    0x00, 0x00, 0x00, 0x00, // r2, boot information address
    0x00, 0x00, 0x00, 0x00, // XIP physical entry
]);

// ARM's boot loader passes a tree adjusted for the installed RAM. Only the
// pinned, hash-checked tree shared by both profiles uses this layout. The platform window
// exposes the original bytes, as it does in QEMU.
function syborg_boot_dtb(source, memory_size)
{
    const view = new DataView(source.buffer, source.byteOffset, source.byteLength);
    const struct_end = view.getUint32(8) + view.getUint32(36);
    const root_end = struct_end - 8;
    const chosen = Uint8Array.of(0, 0, 0, 1, 0x63, 0x68, 0x6F, 0x73, 0x65, 0x6E, 0, 0, 0, 0, 0, 2);
    const tree = new Uint8Array(source.length + chosen.length);
    tree.set(source.subarray(0, root_end));
    tree.set(chosen, root_end);
    tree.set(source.subarray(root_end), root_end + chosen.length);
    const output = new DataView(tree.buffer);
    output.setUint32(4, tree.length);
    output.setUint32(12, view.getUint32(12) + chosen.length);
    output.setUint32(36, view.getUint32(36) + chosen.length);
    // Second cell of /memory@0's reg property in the pinned input tree.
    output.setUint32(0x10C, memory_size);
    return tree;
}

export async function syborg_boot_files(settings)
{
    const media = settings.syborg_media;
    const rom = new Uint8Array(media["rom"]);
    const rofs = new Uint8Array(media["rofs"]);
    const devicetree = new Uint8Array(media["devicetree"]);
    const manifest_bytes = new Uint8Array(media["manifest"]);
    const diagnostic = settings.symbian[SYBORG_DIAGNOSTIC] === true;
    const identity = diagnostic ? "diagnostic:" + [rom, rofs, devicetree].map(bytes => sha256_hex(bytes)).join(":") : sha256_hex(manifest_bytes);
    if(settings.symbian["manifest_sha256"] !== undefined && settings.symbian["manifest_sha256"] !== identity)
        throw new Error("Syborg manifest differs from the imported firmware");
    const validation = diagnostic ? null : await validate_syborg_artifacts(manifest_bytes, { rom, rofs, devicetree });
    const profile = validation?.profile || find_syborg_cpu_profile(settings["cpu_profile"]) || SYBORG_PROFILE;
    if(settings["cpu_profile"] !== undefined && settings["cpu_profile"] !== profile.cpu ||
        settings.memory_size !== undefined && settings.memory_size !== profile.ram_size)
        throw new Error(`Syborg ${profile.name} firmware requires ${profile.cpu} and ${profile.ram_size / SYBORG_MIB} MiB RAM`);
    const rom_window = profile.boot_dtb_address - profile.rom_address;
    const platform_dtb = devicetree.slice();
    const boot_dtb = validation ? syborg_boot_dtb(devicetree, profile.ram_size) : platform_dtb;
    if(rom.length < 4 || rom.length > rom_window || rofs.length > profile.rofs_window_size ||
        devicetree.length > 0x7000 || profile.boot_dtb_address + boot_dtb.length > profile.ram_size)
        throw new Error("Syborg boot artifacts exceed their physical windows");
    const disks = [media["nvmemory"] || null, media["nvmemory2"] || blank_syborg_card(profile.default_card_size)];
    for(const disk of disks)
        if(disk && (!disk.byteLength || disk.byteLength % 512 || disk.byteLength / 512 > 0xFFFFFFFF))
            throw new Error("Syborg NVMemory image size must be a positive multiple of 512 bytes, within 2 TiB");
    const network = settings.symbian["network"] === true;
    const s60v5 = validation && profile === SYBORG_PROFILE;
    const belle = validation && profile === SYBORG_N8_PROFILE;
    const install_requested = settings.symbian["install_bridge"] === true;
    const install_rom = install_requested && (belle || s60v5 && media["nvmemory2"]) ?
        syborg_install_rom(rom, validation.xip, rom_window, profile) : null;
    if(belle && install_requested && !install_rom)
        throw new Error("The Belle installer bridge requires the pinned RM-596 EStart image and ROM directory");
    const boot_rom = install_rom || rom.slice();
    if(network && s60v5) enable_syborg_isc_data(boot_rom, validation.xip);
    if(belle)
    {
        enable_syborg_belle_audio_clock(boot_rom, validation.xip);
        enable_belle_video_surface(boot_rom);
    }
    return { profile, rom: boot_rom, rofs, belle_rofs1: belle ? validation.layers[0] : null,
        devicetree: platform_dtb, boot_dtb, disks, identity, network, install_bridge: !!install_rom };
}

export function load_syborg_rom(cpu, boot)
{
    const stub = STUB.slice();
    const literals = new DataView(stub.buffer);
    literals.setUint32(20, boot.profile.boot_dtb_address, true);
    literals.setUint32(24, boot.profile.rom_address, true);
    cpu.write_blob_physical(stub, 0);
    cpu.write_blob_physical(boot.rom, boot.profile.rom_address);
    if(boot.boot_dtb.length) cpu.write_blob_physical(boot.boot_dtb, boot.profile.boot_dtb_address);
    cpu.wm.exports["a32_boot_with_registers"](0, 0, 0, 0, 0);
}

function create_platform(cpu, boot)
{
    const data = new Uint8Array(0x8000);
    new DataView(data.buffer).setUint32(0, 0xC51D1000, true);
    new DataView(data.buffer).setUint32(4, DTB_OFFSET, true);
    new DataView(data.buffer).setUint32(12, boot.profile.ram_size / SYBORG_MIB, true);
    const encoder = new TextEncoder();
    data.set(encoder.encode(boot.profile.platform_config), CONFIG_OFFSET);
    data.set(encoder.encode(boot.profile.id), DEVICE_ID_OFFSET);
    data.set(boot.devicetree, DTB_OFFSET);
    cpu.io.register_mmio(boot.profile.devicetree_address - DTB_OFFSET, data.length, {
        name: "Syborg platform",
        read(offset, width)
        {
            let value = 0n;
            for(let i = 0; i < width; i++) value |= BigInt(data[offset + i] || 0) << BigInt(8 * i);
            return value;
        },
        write(offset, width, value)
        {
            if(offset !== 8 || width > 4) return;
            if(value === 1) cpu.wm.exports["a64_request_power_off"]();
            if(value === 2) cpu.wm.exports["a64_request_reset"]();
        },
    });
}

// Other board drivers see down or absent hardware in this offline profile.
function map_offline_slots(cpu, accelerated)
{
    for(const [address, length, name, id] of [
        [0xC000A000, 0x2000, "Syborg hostfs and snapshot slots", 0],
        [0xC000C000, 0x1000, "Syborg offline Ethernet", 0xC51D0040],
        ...(accelerated ? [] : [[0xC000F000, 0x1000, "Syborg optional graphics slot", 0]]),
    ])
    {
        cpu.io.register_mmio(address, length, {
            name,
            read(offset) { return offset < 4 ? id >>> (offset * 8) : 0; },
            write() {},
        });
    }
}

export function create_syborg_board(cpu, boot, bus, screen, graphics = null, privileged = () => false)
{
    const backing = cpu.memory_size[0];
    const flash = boot.profile.rofs_address;
    const length = boot.profile.rofs_window_size;
    const wasm = cpu.wm.exports;
    if(!wasm["a64_bus_map_rom"](flash, 0, length, 0, backing))
        throw new Error("Syborg could not map its read-only ROFS window");
    const mapped_rofs = new Uint8Array(cpu.wasm_memory.buffer, cpu.mem8.byteOffset + backing, length);
    mapped_rofs.set(boot.rofs);
    if(boot.belle_rofs1)
    {
        const { offset, size } = boot.belle_rofs1;
        configure_belle_helix(mapped_rofs.subarray(offset, offset + size));
    }
    wasm["a64_bus_written"](backing, boot.rofs.length);
    boot.rofs = null;

    create_platform(cpu, boot);
    const belle = boot.profile === SYBORG_N8_PROFILE;
    const screenplay = boot.screenplay;
    map_offline_slots(cpu, !!graphics || !!screenplay);
    screenplay?.attach();
    const accelerometer = syborg_accelerometer(cpu, bus);
    const gpu = graphics ? syborg_graphics(cpu, graphics, privileged) : null;
    const hub = new DisplayHub(bus, screen);
    const irq = syborg_irq_controller(cpu);
    const timer = syborg_timer(cpu, irq.source(1));
    const audio = syborg_audio(cpu, bus);
    const modem = syborg_modem(cpu, irq, boot.network, bus, audio, belle);
    const install = syborg_install_channel(bus, bytes => ports[1].queue_packet(bytes), boot.install_bridge, belle,
        bytes => cpu.write_blob_physical(bytes, boot.profile.rom_address + boot.rom.length - BELLE_TRANSFER_WINDOW));
    const ports = [0, 1, 2, 3].map(port => syborg_uart(cpu, bus, port, irq.source(5 + port),
        port === 1 && boot.install_bridge ? install.receive : null));
    const [nvmemory, nvmemory2] = boot.disks;
    const disks = [
        syborg_nvmemory(cpu, 0xC0010000, "NVMemory C:", nvmemory, irq.source(12)),
        syborg_nvmemory(cpu, 0xC000D000, "NVMemory E:", nvmemory2, irq.source(14)),
    ];
    const rtc = syborg_rtc(cpu);
    const keyboard = syborg_keyboard(cpu, bus, irq.source(2));
    const pointer = syborg_pointer(cpu, bus, irq.source(3), () => framebuffer.rotation());
    const framebuffer = syborg_framebuffer(cpu, hub, irq.source(4), screenplay);
    const devices = [
        irq, timer, rtc, keyboard, pointer, framebuffer, ...ports, modem, ...disks,
    ];
    return {
        nvmemory, nvmemory2,
        timer(now)
        {
            const was_asserted = irq.asserted();
            const next = Math.min(timer.poll(now), hub.timer(now), audio.poll(now), modem.poll(now));
            return !was_asserted && irq.asserted() ? 0 : next;
        },
        reset() { for(const device of devices) device.reset?.(); gpu?.reset(); screenplay?.reset(); audio.reset(); install.reset(); },
        destroy() { screenplay?.destroy(); },
        get_state()
        {
            const state = [boot.identity, devices.map(device => device.get_state()), gpu?.get_state() ?? null,
                boot.network, audio.get_state(), install.get_state(), accelerometer.get_state()];
            if(belle) state.push([1, boot.install_bridge, screenplay?.get_state() ?? null]);
            return state;
        },
        check_state(state)
        {
            if(state?.[0] !== boot.identity || state[1]?.length !== devices.length)
                throw new Error("The snapshot requires the same Syborg firmware and device layout");
            if(!!state[2] !== !!gpu || gpu && (!(state[2] instanceof Uint32Array) || state[2].length !== 10))
                throw new Error("The snapshot requires the original Syborg graphics backend");
            if(belle)
            {
                const mode = state[7];
                if(mode !== undefined && (!Array.isArray(mode) || mode.length !== 3 || mode[0] !== 1 || typeof mode[1] !== "boolean"))
                    throw new Error("Unsupported Belle snapshot configuration");
                if(!!mode?.[2] !== !!screenplay)
                    throw new Error("The snapshot requires the original Belle ScreenPlay mode");
                if((mode?.[1] ?? false) !== boot.install_bridge)
                    throw new Error("The snapshot requires the original Belle installer bridge mode");
                screenplay?.check_state(mode[2]);
            }
            if((state[3] === true) !== !!boot.network)
                throw new Error("The snapshot requires the original Syborg network mode");
            if(state[6] !== undefined && (!Array.isArray(state[6]) || !syborg_orientation(state[6][0]) ||
                state[6][1] !== (state[6][1] >>> 0)))
                throw new Error("The snapshot has invalid Syborg accelerometer state");
            disks[0].check_state(state[1][devices.length - 2]);
            disks[1].check_state(state[1][devices.length - 1]);
        },
        prepare_state: screenplay ? state => screenplay.prepare_state(state[7][2]) : undefined,
        set_state(state)
        {
            devices.forEach((device, index) => device.set_state(state[1][index]));
            gpu?.set_state(state[2]);
            screenplay?.set_state(state[7][2]);
            audio.set_state(state[4]);
            install.set_state(state[5]);
            accelerometer.set_state(state[6]);
        },
        network_status() { return modem.network_status(); },
        display: hub,
    };
}
