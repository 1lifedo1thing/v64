// @ts-check
// The settings dialog (docs/plan/vm-manager-plan.md "设置对话框", U3): the
// hardware list on the left, the chosen item's panel on the right, Add and
// Remove under the list. Every control offers only what the machine allows
// (src/app/vm_model.js) and a change says what else it changed; before
// saving, the whole configuration is checked (check_config) and each
// problem shows on its item's panel.

import { h, replace, confirm } from "./dom.js";
import { choices, change, fitted } from "../vm_model.js";
import { ANDROID_DEFAULTS, SYMBIAN_BOOT_DATE_MIN, SYMBIAN_BOOT_DATE_MAX, SYMBIAN_NETWORK_RELAY, check_config } from "../vm_config.js";
import { describe_image, hardware_rows } from "./describe.js";
import { general_panel, memory_panel, processor_panel, machine_panel, advanced_panel, CPU_LABELS, MACHINE_LABELS } from "./panels/system.js";
import { disk_panel, usb_disk_panel, cdrom_panel, floppy_panel, direct_boot_panel } from "./panels/storage.js";
import { network_panel, sound_panel, usb_panel, tpm_panel, display_panel, serial_panel, shared_folder_panel, virt_panel, NIC_LABELS, SOUND_LABELS } from "./panels/devices.js";
import { android_panel } from "./panels/android.js";
import { RANCHU_DEVICES } from "../../android/devices.js";
import { USB_PORTS } from "../../machine_options.js";
import { syborg_device, SYBORG_N8_DEVICE } from "../../symbian/catalog.js";
import { ios_saved_label } from "../../ios/catalog.js";

/** @typedef {import("../vm_config.js").VMConfig} VMConfig */
/** @typedef {import("../vm_config.js").Problem} Problem */

/**
 * @typedef {Object} PanelContext
 * @property {VMConfig} config the configuration being edited
 * @property {ReturnType<typeof choices>} choices what its controls may hold
 * @property {(path: string, value: any) => void} set a field changed (vm_model's change: what it implies too)
 * @property {(fn: (next: VMConfig) => void) => void} edit a change of several fields, then fitted to the machine
 * @property {{put_handle: (handle: any) => Promise<string>}} store where picked files' handles go
 * @property {import("../disk_service_client.js").Service | null} service the disk service, if there is one
 * @property {((progress: (text: string) => void) => Promise<void>) | null} erase_ios
 * @property {boolean} eject_card
 * @property {() => void} stage_card_ejection
 */

/**
 * @typedef {Object} Item
 * @property {string} id
 * @property {string} label
 * @property {string} summary
 * @property {(ctx: PanelContext) => any} panel
 * @property {((next: VMConfig) => void) | null} remove
 */

/**
 * The hardware list of a configuration
 * @param {VMConfig} c
 * @return {Item[]}
 */
export function hardware_items(c)
{
    if(c.symbian) return [
        { id: "general", label: "General", summary: c.name, panel: general_panel, remove: null },
        { id: "symbian", label: "Symbian firmware", summary: (syborg_device(c.symbian.device)?.name ?? c.symbian.model) + " · " + c.symbian.sw_version, panel: symbian_panel, remove: null },
    ];
    if(c.ios) return [
        { id: "general", label: "General", summary: c.name, panel: general_panel, remove: null },
        { id: "ios", label: "iPhone", summary: ios_saved_label(c.ios), panel: ios_panel, remove: null },
        { id: "ios-nand", label: "Storage", summary: describe_image(c.ios.boot_media || c.ios.nand), panel: ios_nand_panel, remove: null },
        { id: "serial", label: "Serial terminal", summary: c.serial[0]?.attach || "none", panel: ios_serial_panel, remove: null },
        { id: "sound", label: "Sound", summary: c.sound.mute ? "Muted" : "On", panel: ios_sound_panel, remove: null },
    ];
    const virt = c.machine.type === "virt";
    /** @type {Item[]} */
    const items = [
        { id: "general", label: "General", summary: c.name, panel: general_panel, remove: null },
        { id: "memory", label: "Memory", summary: c.memory.mb + " MB", panel: memory_panel, remove: null },
        { id: "processor", label: "Processor", summary: c.cpu.type + ", " + c.cpu.cores + (c.cpu.cores === 1 ? " core" : " cores"), panel: processor_panel, remove: null },
        { id: "machine", label: "Machine and firmware", summary: MACHINE_LABELS[c.machine.type] || c.machine.type, panel: machine_panel, remove: null },
    ];
    c.disks.forEach((disk, i) => items.push({
        id: "disk-" + i, label: "Hard disk (" + disk.slot + ")", summary: describe_image(disk.image), panel: ctx => disk_panel(ctx, i),
        remove: next => { next.disks.splice(i, 1); },
    }));
    items.push({ id: "cdrom", label: "CD/DVD", summary: describe_image(c.cdrom.image), panel: cdrom_panel, remove: null });
    c.floppies.forEach((floppy, i) => items.push({
        id: "floppy-" + i, label: "Floppy (" + floppy.slot + ")", summary: describe_image(floppy.image), panel: ctx => floppy_panel(ctx, i),
        remove: next => { next.floppies.splice(i, 1); },
    }));
    c.network.forEach((n, i) => items.push({
        id: "network-" + i, label: "Network adapter" + (c.network.length > 1 ? " " + (i + 1) : ""), summary: n.device === "none" ? "none" : (NIC_LABELS[n.device] || n.device) + ", " + n.backend,
        panel: ctx => network_panel(ctx, i), remove: c.network.length > 1 ? next => { next.network.splice(i, 1); } : null,
    }));
    items.push({ id: "sound", label: "Sound card", summary: (c.sound.device === "none" ? "none" : SOUND_LABELS[c.sound.device] || c.sound.device) +
        (c.sound.mute ? ", muted" : ""),
        panel: sound_panel, remove: null });
    if(c.usb) items.push({ id: "usb", label: "USB", summary: c.usb.controller.toUpperCase() + (c.usb.tablet ? ", tablet" : ""), panel: usb_panel,
        remove: next => { next.usb = null; } });
    (c.usb ? c.usb.disks : []).forEach((disk, i) => items.push({
        id: "usb-disk-" + i, label: "USB disk (" + disk.id + ")", summary: describe_image(disk.image), panel: ctx => usb_disk_panel(ctx, i),
        remove: next => { /** @type {any} */ (next.usb).disks.splice(i, 1); },
    }));
    if(c.tpm) items.push({ id: "tpm", label: "TPM", summary: "TPM 2.0 (CRB)", panel: tpm_panel, remove: next => { next.tpm = null; } });
    items.push({ id: "display", label: "Display", summary: c.display.adapter + (c.display.vram_mb ? ", " + c.display.vram_mb + " MB" : ""), panel: display_panel, remove: null });
    items.push({ id: "serial", label: "Serial ports", summary: c.serial.filter(s => s.attach !== "none").map(s => "UART" + s.port + " " + s.attach).join(", ") || "none",
        panel: serial_panel, remove: null });
    if(c.filesystem) items.push({ id: "filesystem", label: "Shared folder", summary: c.filesystem.baseurl || "in the browser", panel: shared_folder_panel,
        remove: next => { next.filesystem = null; } });
    if(c.kernel) items.push({ id: "kernel", label: "Direct boot", summary: c.kernel.bzimage ? describe_image(c.kernel.bzimage) : "kernel not chosen", panel: direct_boot_panel,
        remove: next => { next.kernel = null; } });
    if(c.android) items.push({ id: "android", label: "Android", summary: ({ venus: "Venus", gfxstream: "gfxstream", host: "host GPU", guest: "CPU" }[c.android.gpu_mode] ||
        (/^ranchu_/.test(c.android.device) ? "CPU" : "SwiftShader")) +
        (c.android.vendor_ramdisk === "debug" ? ", debug ramdisk" : ""), panel: android_panel, remove: next => { next.android = null; } });
    if(virt) items.push({ id: "virt", label: "virt devices", summary: c.virt.transport + (c.virt.vsock ? ", vsock" : ""), panel: virt_panel, remove: null });
    items.push({ id: "advanced", label: "Advanced", summary: c.advanced.cpu_worker ? "CPU in a Worker" : "CPU in the page", panel: advanced_panel, remove: null });
    return items;
}

/** @param {PanelContext} ctx */
function symbian_panel(ctx)
{
    const firmware = ctx.config.symbian;
    const rows = [...hardware_rows(ctx.config), ["Firmware source", firmware.manifest], ["Manifest SHA-256", firmware.manifest_sha256]];
    const suspended = !!ctx.config.suspended;
    const webgpu = /** @type {HTMLInputElement} */ (h("input", { type: "checkbox", checked: firmware.webgpu === true,
        disabled: suspended || firmware.device === SYBORG_N8_DEVICE.id }));
    webgpu.onchange = () => ctx.set("symbian.webgpu", webgpu.checked);
    const network = /** @type {HTMLInputElement} */ (h("input", { type: "checkbox", name: "symbian-network",
        checked: firmware.network === true, disabled: suspended }));
    network.onchange = () => ctx.set("symbian.network", network.checked);
    const relay = /** @type {HTMLInputElement} */ (h("input", { type: "text", name: "symbian-network-relay",
        value: firmware.network_relay ?? SYMBIAN_NETWORK_RELAY, disabled: suspended || !firmware.network,
        spellcheck: "false", autocapitalize: "off" }));
    relay.onchange = () => ctx.set("symbian.network_relay", relay.value.trim());
    const boot_date = /** @type {HTMLInputElement} */ (h("input", { type: "date", name: "symbian-boot-date",
        min: SYMBIAN_BOOT_DATE_MIN, max: SYMBIAN_BOOT_DATE_MAX, value: firmware.boot_date ?? "", disabled: suspended }));
    boot_date.onchange = () => ctx.set("symbian.boot_date", boot_date.value);
    return [
        h("table.hardware", null, h("tbody", null, rows.map(([label, value]) =>
            h("tr", null, h("th", null, label), h("td", null, value))))),
        h("label.check", null, h("span", null, "WebGPU acceleration"), webgpu),
        h("label.check", null, h("span", null, "Internet via virtual SIM"), network),
        h("label.field", null, h("span", null, "Wisp relay URL"), relay),
        firmware.network && h("p.note", null, firmware.device === SYBORG_N8_DEVICE.id ?
            "On the phone, go to Settings → Connectivity → Settings → Network destinations → Access point. " +
            "Skip automatic setup, choose Mobile data, and add the internet access point to the Internet destination." :
            "Set up a packet data access point in the phone's Internet destination the first time you connect."),
        h("label.field", null, h("span", null, "Date at power on (UTC)"), boot_date),
        h("p.note", null, "Leave blank to use today's date. For older signed apps, choose a date when the signing certificate was valid."),
        firmware.sd && !suspended && (ctx.eject_card ?
            h("p.note", null, "The transfer card will be ejected when you save. Its image stays in Browser disks.") :
            h("button", { type: "button", onclick: ctx.stage_card_ejection }, "Eject transfer card")),
    ];
}

/** @param {PanelContext} ctx */
function ios_panel(ctx)
{
    const ios = /** @type {import("../vm_config.js").IOS} */ (ctx.config.ios);
    const verbose = /** @type {HTMLInputElement} */ (h("input", { type: "checkbox", checked: ios.verbose }));
    verbose.onchange = () => ctx.set("ios.verbose", verbose.checked);
    const gles = /** @type {HTMLInputElement} */ (h("input", { type: "checkbox", checked: ios.gles_proxy }));
    gles.onchange = () => ctx.set("ios.gles_proxy", gles.checked);
    const args = /** @type {HTMLInputElement} */ (h("input", { type: "text", value: ios.boot_args, maxlength: 160 }));
    args.onchange = () => ctx.set("ios.boot_args", args.value);
    const orientation = /** @type {HTMLSelectElement} */ (h("select", null, [0, 90, 180, 270].map((angle, i) =>
        h("option", { value: String(angle), selected: angle === ios.orientation }, ["Portrait", "Landscape right", "Portrait upside down", "Landscape left"][i]))));
    orientation.onchange = () => ctx.set("ios.orientation", Number(orientation.value));
    const cellular = /** @type {HTMLInputElement} */ (h("input", { type: "checkbox", checked: ios.cellular, disabled: !!ctx.config.suspended }));
    cellular.onchange = () => ctx.set("ios.cellular", cellular.checked);
    const relay = /** @type {HTMLInputElement} */ (h("input", { type: "text", value: ios.network_relay }));
    relay.onchange = () => ctx.set("ios.network_relay", relay.value.trim());
    return [
        h("p", null, ios_saved_label(ios)),
        h("label.check", null, verbose, " Show verbose boot messages"),
        h("label.field", null, h("span", null, "Additional boot arguments"), args),
        h("label.check", null, gles, " Use WebGPU for iPhone graphics"),
        h("p.note", null, "Use NAND prepared with the graphics adapter to display the iOS interface. With WebGPU off, use the serial terminal for diagnostics."),
        h("label.field", null, h("span", null, "Initial orientation"), orientation),
        h("label.check", null, cellular, " Connect to the Internet over virtual 3G"),
        ios.cellular ? h("label.field", null, h("span", null, "Network relay"), relay) : null,
        ios.cellular ? h("p.note", null, "Use Cellular Data and Airplane Mode in iOS to control the connection.") : null,
    ];
}

/** @param {PanelContext} ctx */
function ios_nand_panel(ctx)
{
    if(ctx.config.ios?.boot_media) return [
        h("p", null, "Prepared boot media: " + describe_image(ctx.config.ios.boot_media)),
        h("p", null, "Built-in NAND: " + describe_image(ctx.config.ios.nand)),
    ];
    const status = h("p.note", { role: "status" });
    const erase = /** @type {HTMLButtonElement} */ (h("button.danger", { type: "button", disabled: !ctx.erase_ios }, "Erase All Content and Settings…"));
    erase.onclick = async () => {
        if(!ctx.erase_ios || !await confirm("Erase all content and settings?", "The original iOS system stays. Apps, files, settings and any suspended state are erased.",
            "Erase iPhone", true)) return;
        erase.disabled = true;
        try
        {
            status.textContent = "Preparing a clean data volume…";
            await ctx.erase_ios(text => { status.textContent = text; });
            status.textContent = "Content and settings erased.";
        }
        catch(error) { status.textContent = error.message; }
        finally { erase.disabled = false; }
    };
    return [
        h("p", null, "Built-in NAND: " + describe_image(ctx.config.ios?.nand || null)),
        h("p.note", null, "Power off the iPhone before erasing its data."),
        erase, status,
    ];
}

/** @param {PanelContext} ctx */
function ios_serial_panel(ctx)
{
    const attach = /** @type {HTMLInputElement} */ (h("input", { type: "checkbox", checked: ctx.config.serial[0]?.attach === "terminal" }));
    attach.onchange = () => ctx.set("serial", [{ port: 0, attach: attach.checked ? "terminal" : "none" }]);
    return h("label.check", null, attach, " Show boot terminal");
}

/** @param {PanelContext} ctx */
function ios_sound_panel(ctx)
{
    const mute = /** @type {HTMLInputElement} */ (h("input", { type: "checkbox", checked: ctx.config.sound.mute }));
    mute.onchange = () => ctx.set("sound.mute", mute.checked);
    return h("label.check", null, mute, " Mute the emulator");
}

/**
 * The item a problem belongs to
 * @param {string} path
 * @return {string}
 */
export function item_of(path)
{
    const [head, index] = path.split(".");
    if(head === "symbian") return "symbian";
    if(head === "ios") return index === "nand" ? "ios-nand" : "ios";
    // (a USB disk's: usb.disks.<i>)
    if(head === "usb" && index === "disks" && /^\d+$/.test(path.split(".")[2] || "")) return "usb-disk-" + path.split(".")[2];
    switch(head)
    {
        case "disks": return "disk-" + (index || 0);
        case "floppies": return "floppy-" + (index || 0);
        case "network": return "network-" + (index || 0);
        case "cpu": return "processor";
        case "memory": case "machine": case "cdrom": case "sound": case "usb": case "tpm": case "display": case "serial": case "filesystem": case "virt": case "advanced": return head;
        case "kernel": return "kernel";
        case "android": return "android";
        case "initial_state": return "advanced";
    }
    return "general";
}

/**
 * What can be added to a configuration
 * @param {VMConfig} c
 * @return {Array<[string, (next: VMConfig) => void]>}
 */
function additions(c)
{
    if(c.ios || c.symbian) return [];
    const virt = c.machine.type === "virt", arm = virt || c.machine.type === "ranchu";
    /** @type {Array<[string, (next: VMConfig) => void]>} */
    const list = [];
    if(c.disks.length < 2)
    {
        list.push(["Hard disk", next => { next.disks.push({ slot: next.disks.some(d => d.slot === "hda") ? "hdb" : "hda", image: { kind: "empty", size: 512 << 20 },
            disk_option: "read_only", disk_error: "stop" }); }]);
    }
    if(!arm && c.floppies.length < 2)
    {
        list.push(["Floppy drive", next => { next.floppies.push({ slot: next.floppies.some(f => f.slot === "fda") ? "fdb" : "fda", image: null, disk_option: "read_only" }); }]);
    }
    if(virt && c.network.length < 4)
    {
        list.push(["Network adapter", next => { next.network.push({ device: "virtio", backend: "none", relay_url: "", mtu: 1500, mac_address_translation: false }); }]);
    }
    if(!arm && !c.usb) list.push(["USB", next => { next.usb = { controller: "uhci", tablet: true, disks: [] }; }]);
    // (a TPM 2.0: with ACPI, which describes it)
    if(!arm && !c.tpm) list.push(["TPM", next => { next.tpm = { state: null }; next.machine.acpi = true; }]);
    // (a USB disk in a free port: with USB, or with it added for the disk)
    if(!arm && (!c.usb || c.usb.disks.length + (c.usb.tablet ? 1 : 0) < (USB_PORTS[c.usb.controller] || 0)))
    {
        list.push(["USB disk", next =>
        {
            if(!next.usb) next.usb = { controller: "uhci", tablet: false, disks: [] };
            const ids = next.usb.disks.map(d => d.id);
            let n = 0;
            while(ids.includes("usb" + n)) n++;
            next.usb.disks.push({ id: "usb" + n, image: { kind: "empty", size: 64 << 20 }, disk_option: "read_only", disk_error: "stop", write_protected: false });
        }]);
    }
    if(!c.filesystem) list.push(["Shared folder", next => { next.filesystem = {}; }]);
    if(!c.kernel) list.push(["Direct boot", next => { next.kernel = { bzimage: null, initrd: null, cmdline: null, multiboot: null, from_filesystem: false }; }]);
    // (Cuttlefish's on the arm64 virt machine, an emulator image's on ranchu)
    if(virt && c.cpu.type === "arm64" && !c.android) list.push(["Android boot", next => { next.android = Object.assign({}, ANDROID_DEFAULTS); }]);
    if(c.machine.type === "ranchu" && !c.android)
    {
        const model = RANCHU_DEVICES.find(d => d.cpu === c.cpu.type);
        if(model) list.push(["Android boot", next => { next.android = Object.assign({}, ANDROID_DEFAULTS, { device: model.id }); }]);
    }
    return list;
}

/**
 * Edit a configuration in the dialog; resolves with the saved configuration
 * (checked) or null when cancelled
 * @param {VMConfig} config
 * @param {{store: PanelContext["store"], service?: PanelContext["service"], title?: string, save_label?: string, item?: string,
 *     erase_ios?: PanelContext["erase_ios"],
 *     persist?: (config: VMConfig, eject_card: boolean) => Promise<VMConfig>}} options
 * @return {Promise<VMConfig | null>}
 */
export function open_settings(config, options)
{
    return new Promise(resolve =>
    {
        let working = fitted(config).config;
        let notes = fitted(config).notes;
        let selected = options.item || "general";
        let erasing = false;
        let saving = false;
        let eject_card = false;
        /** @type {Problem[]} */
        let problems = [];
        const element = /** @type {HTMLDialogElement} */ (h("dialog.settings-dialog", { "aria-label": options.title || "Settings" }));
        const close = value =>
        {
            if(erasing || saving) return;
            element.close();
            element.remove();
            resolve(value);
        };
        element.addEventListener("cancel", e => { e.preventDefault(); close(null); });

        /** @type {PanelContext} */
        const ctx = {
            get config() { return working; },
            get choices() { return choices(working); },
            get eject_card() { return eject_card; },
            stage_card_ejection() { eject_card = true; render(); },
            set(path, value)
            {
                const result = change(working, path, value);
                working = result.config;
                notes = result.notes;
                problems = [];
                render();
            },
            edit(fn)
            {
                const next = JSON.parse(JSON.stringify(working));
                fn(next);
                const result = fitted(next);
                working = result.config;
                notes = result.notes;
                problems = [];
                render();
            },
            store: options.store,
            service: options.service || null,
            erase_ios: options.erase_ios && (async progress => {
                if(erasing) return;
                erasing = true;
                try { await options.erase_ios(progress); working.suspended = null; }
                finally { erasing = false; }
            }),
        };

        const save = async () =>
        {
            if(erasing || saving) return;
            problems = check_config(working);
            if(problems.length)
            {
                selected = item_of(problems[0].path);
                render();
                return;
            }
            if(!options.persist)
            {
                close(working);
                return;
            }
            saving = true;
            render();
            let saved;
            try { saved = await options.persist(working, eject_card); }
            catch(error)
            {
                if(eject_card) selected = "symbian";
                problems = [{ path: eject_card ? "symbian.sd" : selected,
                    message: String(error.message || error) }];
            }
            finally { saving = false; }
            if(saved) close(saved);
            else render();
        };

        function render()
        {
            const items = hardware_items(working);
            if(!items.some(item => item.id === selected)) selected = "general";
            const item = /** @type {Item} */ (items.find(i => i.id === selected));
            const with_problems = new Set(problems.map(p => item_of(p.path)));
            const list = h("ul.hardware-list", { role: "listbox", "aria-label": "Hardware" }, items.map(i => h("li", {
                role: "option",
                tabindex: "0",
                class: (i.id === selected ? "selected" : "") + (with_problems.has(i.id) ? " has-problem" : ""),
                "aria-selected": i.id === selected ? "true" : "false",
                dataset: { item: i.id },
                onclick: () => { selected = i.id; render(); },
                onkeydown: e => { if(e.key === "Enter" || e.key === " ") { e.preventDefault(); selected = i.id; render(); } },
            }, h("span.item-label", null, i.label), h("span.item-summary", null, i.summary))));
            const add = /** @type {HTMLSelectElement} */ (h("select", { "aria-label": "Add hardware" }, h("option", { value: "" }, "Add…"),
                additions(working).map(([label], index) => h("option", { value: String(index) }, label))));
            add.addEventListener("change", () =>
            {
                const chosen = additions(working)[+add.value];
                if(!chosen) return;
                const before = new Set(hardware_items(working).map(i => i.id));
                ctx.edit(chosen[1]);
                const added = hardware_items(working).find(i => !before.has(i.id));
                if(added) { selected = added.id; render(); }
            });
            const remove = h("button", { type: "button", disabled: !item.remove, onclick: () => { if(item.remove) ctx.edit(item.remove); } }, "Remove");
            const own_problems = problems.filter(p => item_of(p.path) === selected);
            replace(element,
                h("div.settings", null,
                    h("header.settings-header", null, h("h2", null, options.title || "Settings: " + working.name)),
                    h("aside.settings-list", null, list, working.ios || working.symbian ? null : h("div.settings-list-actions", null, add, remove)),
                    h("section.settings-panel", { "aria-label": item.label }, h("h3", null, item.label),
                        own_problems.length ? h("ul.problems", { role: "alert" }, own_problems.map(p => h("li", null, p.message))) : null,
                        item.panel(ctx)),
                    h("footer.settings-footer", null,
                        h("div.settings-notes", { role: "status" }, notes.length ? "Also changed: " + notes.join("; ") : problems.length ?
                            problems.length + (problems.length === 1 ? " problem" : " problems") + " to fix before saving" : ""),
                        h("button", { type: "button", disabled: saving, onclick: () => close(null) }, "Cancel"),
                        h("button.primary", { type: "button", disabled: saving, onclick: save },
                            saving ? "Saving…" : options.save_label || "Save"))));
        }

        document.body.append(element);
        render();
        element.showModal();
    });
}

export { CPU_LABELS };
