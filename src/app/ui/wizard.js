// @ts-check
// The new machine wizard (docs/plan/vm-manager-plan.md "新建虚拟机向导", U3):
// 1 where the system comes from (a CD, a floppy, an installed hard disk, a
// kernel and initrd, an Android image package, iPhone firmware, or later), 2 the system (a preset of
// src/app/guest_presets.js: all the hardware), 3 the name, 4 the hard disk
// (a new empty one and where it goes: a browser disk, the disk service,
// memory), 5 the summary: finish, or customize the hardware in the settings
// dialog first. The browser disk and the disk service's image are made only
// when the wizard finishes. An Android image package (docs/plan/android-images-plan.md
// I3) becomes a browser disk then, in a worker (src/app/android_import.js):
// its images as they are, booted by v64's bootloader with SwiftShader.

import { h, replace, format_size } from "./dom.js";
import { image_picker } from "./image_picker.js";
import { hardware_rows } from "./describe.js";
import { open_settings } from "./settings.js";
import { PRESETS, preset, preset_config } from "../guest_presets.js";
import { create_image, list_images, new_image_name } from "../disk_service_client.js";
import { create_disk } from "../browser_disks.js";
import { inspect_android_package, import_android_package, import_android_package_to_service, sort_android_files, hash_file, USERDATA_GIB,
    DEFAULT_USERDATA_GIB } from "../android_import.js";
import { ANDROID_CATALOG } from "../android_catalog.js";
import { import_ios_package, inspect_ios_package, verify_ios_keys } from "../ios_import.js";
import { IOS_RESTORES, N90_RESTORE, ios_restore, ios_restore_label, ios_creates_nand } from "../../ios/catalog.js";
import { N94_PPN } from "../../apple/ppn_geometry.js";
import { ios_media_size } from "../../ios/boot_media.js";
import { new_ios_config } from "../vm_config.js";
import { check_syborg_package, import_syborg_package } from "../symbian_import.js";
import { SYBORG_DEVICE, SYMBIAN_DEVICES, syborg_device } from "../../symbian/catalog.js";
import { MAX_ARRAY_BUFFER_SIZE_MB } from "../../browser/vm_options.js";

/** @typedef {import("../vm_config.js").VMConfig} VMConfig */
/** @typedef {import("../vm_config.js").Image} Image */
/** @typedef {import("../disk_service_client.js").Service} Service */

/** @type {Map<string, import("../guest_presets.js").Preset[]>} */
const systems = new Map();
for(const p of PRESETS)
{
    const name = p.edition?.system || p.name;
    if(!systems.has(name)) systems.set(name, []);
    systems.get(name).push(p);
}

const IOS_NAME = `${N90_RESTORE.name} · iOS ${N90_RESTORE.version}`;
const restore_value = profile => profile ? `${profile.model}/${profile.build}` : "";
const SOURCES = [
    ["cdrom", "A CD or DVD image (an installation or live CD)"],
    ["floppy", "A floppy image"],
    ["disk", "A hard disk image with the system installed"],
    ["direct", "A kernel and initrd (and the system's CD as a read-only disk)"],
    ["android", "An Android image package (.zip)"],
    ["ios", "iOS (.ipsw)"],
    ["symbian", "Symbian"],
    ["later", "Install the system later"],
];

/**
 * The wizard; resolves with the new configuration (stored by the caller) or null when cancelled
 * @param {{store: {put_handle: (handle: any) => Promise<string>, get_pref?: any, put_pref?: any, put?: (config: VMConfig) => Promise<VMConfig>},
 *     service: Service | null, names: string[]}} options
 *     names: the library's
 * @return {Promise<VMConfig | null>}
 */
export function open_wizard(options)
{
    return new Promise(resolve =>
    {
        const state = {
            step: 0,
            source: "cdrom",
            /** @type {Image | null} */
            image: null,
            /** @type {{bzimage: Image | null, initrd: Image | null, cmdline: string}} */
            direct: { bzimage: null, initrd: null, cmdline: "" },
            preset: "other",
            name: "",
            notes: "",
            disk: "new",
            disk_mb: 512,
            location: "browser",
            read_write: false,
            error: "",
            /** @type {{file: File | null, gsi: File | null, debug_ramdisk: File | null, info: import("../android_import.js").PackageInfo | null, error: string,
             *     userdata_gib: number, entry: string, checks: Object<string, string>, room?: number | null}} entry: the catalog's (I7), "" for another
             *     package; checks: each dropped part's against it (ok, checking…, or what differs); room: the site's storage left (null: unknown) */
            android: { file: null, gsi: null, debug_ramdisk: null, info: null, error: "", userdata_gib: DEFAULT_USERDATA_GIB,
                entry: ANDROID_CATALOG.default_entry, checks: {} },
            ios: { profile: /** @type {typeof IOS_RESTORES[number] | null} */ (null), name: unique(IOS_NAME),
                file: /** @type {File | null} */ (null), components: /** @type {Record<string, string> | null} */ (null),
                checked: false, acceleration: true, cellular: true, checking: /** @type {AbortController | null} */ (null),
                results: /** @type {Array<[string, boolean, string]>} */ ([]) },
            symbian: { device: "", name: unique(SYBORG_DEVICE.name), file: /** @type {File | null} */ (null),
                report: /** @type {any} */ (null), checking: /** @type {AbortController | null} */ (null) },
            progress: "",
            /** @type {AbortController | null} the import going on (its Cancel) */
            importing: null,
        };
        const element = /** @type {HTMLDialogElement} */ (h("dialog.wizard-dialog", { "aria-label": "New virtual machine" }));
        const symbian_archive = /** @type {HTMLInputElement} */ (h("input", { type: "file", accept: ".zip,.rar,.7z",
            "aria-label": "Symbian firmware archive", "data-source-focus": "Symbian firmware archive" }));
        symbian_archive.onchange = () => {
            const file = symbian_archive.files?.[0];
            if(file) void check_symbian_archive(file);
        };
        const close = value => {
            state.ios.checking?.abort();
            state.symbian.checking?.abort();
            element.close(); element.remove(); resolve(value);
        };
        element.addEventListener("cancel", e => { e.preventDefault(); if(state.importing) state.importing.abort(); else close(null); });
        const step_titles = () => state.source === "symbian" ? ["Source", "Name", "Summary"] : state.source === "ios" ?
            ["Source", "Name", !state.ios.profile || ios_creates_nand(state.ios.profile) ? "NAND" : "Storage", "Summary"] :
            ["Source", "System", "Name", "Hard disk", "Summary"];

        function unique(name)
        {
            for(let i = 1; ; i++)
            {
                const candidate = i === 1 ? name : name + " " + i;
                if(!options.names.includes(candidate)) return candidate;
            }
        }
        const choose_preset = id =>
        {
            const p = /** @type {import("../guest_presets.js").Preset} */ (preset(id));
            state.preset = id;
            state.disk_mb = p.disk_mb;
            state.location = p.disk_location === "service" && options.service ? "service" :
                p.disk_location === "memory" && p.disk_mb <= MAX_ARRAY_BUFFER_SIZE_MB ? "memory" : "browser";
            if(!state.name || PRESETS.some(q => unique(q.name) === state.name)) state.name = unique(p.name);
        };
        choose_preset("other");

        /**
         * The configuration of the choices (the new disk: the disk service's image's URL, or the browser disk's path, made when finished)
         * @param {string} [made]
         * @return {VMConfig}
         */
        const build = made =>
        {
            if(state.source === "ios")
            {
                const profile = state.ios.profile;
                const config = new_ios_config(state.ios.name.trim() || profile.name,
                    { kind: "browser", path: made || "(made when finished)", size: ios_media_size(profile) }, state.ios.acceleration, profile);
                config.notes = state.notes;
                if(config.ios) config.ios.cellular = state.ios.cellular;
                if(!made && profile.machine === "s5l8940" && config.ios)
                    config.ios.nand = { kind: "browser", path: "(made when finished)", size: N94_PPN.bytes };
                return config;
            }
            const p = /** @type {import("../guest_presets.js").Preset} */ (preset(state.preset));
            const config = preset_config(p, { name: state.name.trim() || p.name, notes: state.notes });
            if(state.source === "cdrom" && state.image) config.cdrom.image = state.image;
            if(state.source === "floppy" && state.image) config.floppies = [{ slot: "fda", image: state.image, disk_option: "read_only" }];
            if(state.source === "direct")
            {
                config.kernel = { bzimage: state.direct.bzimage, initrd: state.direct.initrd, cmdline: state.direct.cmdline.trim() || null,
                    multiboot: null, from_filesystem: false };
                if(state.image) config.cdrom.image = state.image;
            }
            if(state.source === "disk" && state.image)
            {
                config.disks = [{ slot: "hda", image: state.image, disk_option: state.read_write ? "read_write" : "read_only", disk_error: "stop" }];
            }
            else if(state.source === "android" && state.android.info)
            {
                // (its images as they are: their own GPU drivers on gfxstream, the preset's (I8.1); the disk kept and
                // written; an emulator image's device model its own, the guest drawing)
                if(config.android && state.android.info.emulator) config.android.device = /** @type {string} */ (state.android.info.device);
                const size = state.android.info.disk_size(state.android.userdata_gib);
                config.disks = [{ slot: "hda", image: state.location === "service" ? { kind: "url", url: made || "(created when finished)", size, async: true } :
                    { kind: "browser", path: made || "(made when finished)", size }, disk_option: "read_write", disk_error: "stop" }];
            }
            else if(state.disk === "new")
            {
                const size = state.disk_mb * 1048576;
                config.disks = [{ slot: "hda", image: state.location === "service" ? { kind: "url", url: made || "(created when finished)", size, async: true } :
                    state.location === "browser" ? { kind: "browser", path: made || "(made when finished)", size } : { kind: "empty", size },
                disk_option: state.location === "memory" ? "read_only" : "read_write", disk_error: "stop" }];
            }
            return config;
        };

        const finish = async customize =>
        {
            state.error = "";
            let url;
            /** @type {Image | null} */ let ios_nand = null;
            if(state.source === "symbian")
            {
                const s = state.symbian;
                if(!s.report?.media) return;
                const abort = state.importing = new AbortController();
                state.progress = "Preparing " + syborg_device(s.device).name + " firmware…";
                render();
                try
                {
                    const config = await import_syborg_package(s.file, s.report, s.name.trim(), state.notes,
                        { store: options.store, signal: abort.signal, progress: symbian_progress });
                    close(config);
                }
                catch(error)
                {
                    state.error = abort.signal.aborted ? "The import was cancelled" : error.message;
                    state.progress = "";
                    state.importing = null;
                    render();
                }
                return;
            }
            const new_disk = !["disk", "android", "ios"].includes(state.source) && state.disk === "new";
            if(state.source === "ios")
            {
                const i = state.ios, abort = state.importing = new AbortController();
                try
                {
                    state.progress = "Preparing iPhone firmware…";
                    render();
                    const disk = await import_ios_package(i.file, undefined, i.name, {
                        prefs: options.store, profile: i.profile, signal: abort.signal, acceleration: i.acceleration,
                        cellular: i.cellular, progress: ios_progress,
                    });
                    url = disk.path;
                    if(disk.nand) ios_nand = /** @type {Image} */ (disk.nand);
                }
                catch(error)
                {
                    state.error = error.message === "Cancelled" ? "The import was cancelled" : error.message;
                    return;
                }
                finally
                {
                    state.progress = "";
                    state.importing = null;
                    render();
                }
            }
            if(state.source === "android")
            {
                const file = /** @type {File} */ (state.android.file);
                try
                {
                    state.progress = "Importing " + file.name + "…";
                    render();
                    const started = Date.now();
                    const progress = (done, total) =>
                    {
                        const seconds = (Date.now() - started) / 1000;
                        const left = done ? seconds * (total - done) / done : 0;
                        state.progress = "Importing " + file.name + ": " + Math.floor(done / total * 100) + "% (" + format_size(done) + " of " + format_size(total) +
                            (done && done < total ? ", about " + Math.ceil(left) + " s left" : "") + ")";
                        const status = element.querySelector(".wizard-status");
                        if(status) status.textContent = state.progress;
                    };
                    state.importing = new AbortController();
                    render();
                    const imported = { userdata_gib: state.android.userdata_gib, gsi: state.android.gsi, progress, signal: state.importing.signal };
                    url = state.location === "service" ?
                        (await import_android_package_to_service(file, state.name || "android", /** @type {Service} */ (options.service), imported)).url :
                        (await import_android_package(file, state.name || "Android", Object.assign({ prefs: options.store }, imported))).path;
                    state.progress = "";
                    state.importing = null;
                }
                catch(e)
                {
                    state.progress = "";
                    state.importing = null;
                    state.error = e.message === "Cancelled" ? "The import was cancelled" : "The package was not imported: " + e.message;
                    render();
                    return;
                }
            }
            if(new_disk && state.location === "browser")
            {
                try
                {
                    url = (await create_disk(state.disk_mb * 1048576, state.name || "disk", /** @type {any} */ (options.store))).path;
                }
                catch(e)
                {
                    state.error = "The browser disk was not made: " + e.message;
                    render();
                    return;
                }
            }
            if(new_disk && state.location === "service")
            {
                const service = /** @type {Service} */ (options.service);
                try
                {
                    const name = new_image_name(state.name || "disk", (await list_images(service)).images);
                    url = (await create_image(service, name, state.disk_mb * 1048576)).url;
                }
                catch(e)
                {
                    state.error = "The disk service did not create the disk: " + e.message;
                    render();
                    return;
                }
            }
            let config = build(url);
            if(config.ios && ios_nand) config.ios.nand = ios_nand;
            if(customize)
            {
                element.close();
                const edited = await open_settings(config, { store: options.store, service: options.service, title: "Customize: " + config.name, save_label: "Finish" });
                if(!edited)
                {
                    element.showModal();
                    return;
                }
                config = edited;
            }
            close(config);
        };

        const source_step = () =>
        {
            const mobile_picker = { android: android_picker, ios: ios_picker, symbian: symbian_picker }[state.source];
            const radios = SOURCES.map(([value, text]) => [h("label.check", null,
                h("input", { type: "radio", name: "source", value, checked: state.source === value, onchange: () => {
                    if(state.source === "ios")
                    {
                        state.ios.checking?.abort();
                        state.ios.checking = null;
                    }
                    if(state.source === "symbian")
                    {
                        state.symbian.checking?.abort();
                        state.symbian.checking = null;
                        state.symbian.report = null;
                    }
                    state.source = value; state.image = null; state.error = ""; state.progress = "";
                    if(value !== "ios" && value !== "symbian") choose_preset(state.preset);
                    if(value === "symbian" && state.symbian.file) void check_symbian_archive(state.symbian.file);
                    render();
                    /** @type {HTMLInputElement | null} */ (element.querySelector("input[name=source]:checked"))?.focus();
                } }),
                " " + text), value === state.source && mobile_picker ? h("div.indent", null, mobile_picker()) : null]);
            const pickers = [];
            if(state.source === "cdrom" || state.source === "floppy" || state.source === "disk")
            {
                pickers.push(image_picker({ label: state.source === "cdrom" ? "CD image" : state.source === "floppy" ? "Floppy image" : "Hard disk image",
                    role: state.source === "disk" ? "disk" : state.source, image: state.image, store: options.store, service: options.service,
                    machine_name: state.name, on_change: (image, extra) =>
                    {
                        state.image = image && image.kind === "empty" && state.source === "disk" ? null : image;
                        state.read_write = !!(extra && extra.read_write);
                        render();
                    } }));
            }
            if(state.source === "direct")
            {
                pickers.push(
                    image_picker({ label: "Kernel", role: "file", image: state.direct.bzimage, store: options.store, on_change: image => { state.direct.bzimage = image; render(); } }),
                    image_picker({ label: "Initrd", role: "file", optional: true, image: state.direct.initrd, store: options.store, on_change: image => { state.direct.initrd = image; render(); } }),
                    h("label.field", null, h("span", null, "Command line (optional)"), (() =>
                    {
                        const input = /** @type {HTMLInputElement} */ (h("input", { type: "text", value: state.direct.cmdline, size: 50 }));
                        input.addEventListener("change", () => { state.direct.cmdline = input.value; });
                        return input;
                    })()),
                    image_picker({ label: "The system's CD (optional)", role: "cdrom", optional: true, image: state.image, store: options.store,
                        on_change: image => { state.image = image; render(); } }));
            }
            return [h("fieldset.wizard-source", null, h("legend", null, "Where does the system come from?"), radios), pickers];
        };

        /**
         * @param {string} label
         * @param {string} selected
         * @param {{value: string, title: string}[]} choices
         * @param {(value: string) => void} on_change
         */
        function source_select(label, selected, choices, on_change)
        {
            return h("select", { "aria-label": label, "data-source-focus": label, onchange: e => on_change(e.currentTarget.value) },
                choices.map(({ value, title }) => h("option", { value, selected: value === selected }, title)));
        }

        function symbian_progress(text)
        {
            state.progress = text;
            const status = element.querySelector(".wizard-status");
            if(status) status.textContent = text;
        }

        async function check_symbian_archive(file)
        {
            const s = state.symbian;
            s.checking?.abort();
            const checking = s.checking = new AbortController();
            s.file = file;
            s.report = null;
            state.error = "";
            state.progress = "Checking the firmware archive…";
            render();
            try
            {
                const report = await check_syborg_package(file, { profile: syborg_device(s.device).profile.id,
                    signal: checking.signal, progress: symbian_progress });
                if(s.checking === checking) s.report = report;
            }
            catch(error)
            {
                if(s.checking === checking)
                {
                    if(!error.retryable) s.file = null;
                    state.error = error.message;
                }
            }
            finally
            {
                if(s.checking === checking)
                {
                    s.checking = null;
                    state.progress = "";
                    render();
                }
            }
        }

        function symbian_picker()
        {
            const s = state.symbian;
            const device = source_select("Symbian device", s.device, [{ value: "", title: "Choose a device…" },
                ...SYMBIAN_DEVICES.map(d => ({ value: d.id, title: `${d.family} → ${d.name} (${d.model})` }))], value => {
                s.checking?.abort();
                s.checking = null;
                s.device = value;
                if(value) s.name = unique(syborg_device(value).name);
                s.file = null;
                s.report = null;
                state.error = "";
                state.progress = "";
                render();
            });
            if(!s.file) symbian_archive.value = "";
            if(!s.device) return device;
            const phone = syborg_device(s.device);
            return [device, symbian_archive,
                s.file && state.error && !s.checking && !s.report ?
                    h("button", { type: "button", onclick: () => check_symbian_archive(s.file) }, "Retry download") : null,
                s.report ? h("p.note", null, "Verified firmware " + s.report.firmware_version) :
                    h("p.note", null, "Choose the " + phone.name + " " + phone.model + " " + phone.profile.firmware_version +
                        " ZIP, RAR or 7z. v86 extracts and prepares it in this browser.")];
        }

        function ios_progress(stage, percent)
        {
            state.progress = stage + (percent ? ": " + percent + "%" : "…");
            const status = element.querySelector(".wizard-status");
            if(status) status.textContent = state.progress;
        }

        async function take_ipsw(file)
        {
            const i = state.ios;
            i.checking?.abort();
            const checking = i.checking = new AbortController();
            Object.assign(i, { file, checked: false, components: null, results: [] });
            state.error = "";
            state.progress = "Checking the IPSW…";
            render();
            try
            {
                const inspected = await inspect_ios_package(file, { profile: i.profile, signal: checking.signal, progress: ios_progress });
                if(i.checking === checking)
                {
                    if(!i.profile)
                    {
                        i.profile = ios_restore(inspected.model, inspected.build);
                        i.name = unique(`${i.profile.name} · iOS ${i.profile.version}`);
                    }
                    i.components = inspected.components;
                    const failures = await verify_ios_keys(file, undefined, { profile: i.profile, signal: checking.signal,
                        progress: ios_progress, check: (name, ok, message) => {
                            if(i.checking === checking) i.results.push([name, ok, message]);
                        } });
                    if(i.checking === checking)
                    {
                        i.checked = failures === 0;
                        if(failures) state.error = "The firmware components could not be verified.";
                    }
                }
            }
            catch(error) { if(!checking.signal.aborted) state.error = error.message; }
            finally
            {
                if(i.checking === checking) { i.checking = null; state.progress = ""; render(); }
            }
        }

        function ios_picker()
        {
            const i = state.ios, profile = i.profile;
            const device = source_select("iOS device", restore_value(profile), [{ value: "", title: "Choose a device…" },
                ...IOS_RESTORES.map(p => ({ value: restore_value(p), title: ios_restore_label(p) }))], value => {
                i.checking?.abort();
                const next = IOS_RESTORES.find(p => restore_value(p) === value) || null;
                if(next && next !== profile)
                    i.name = unique(`${next.name} · iOS ${next.version}`);
                Object.assign(i, { profile: next, file: null, components: null,
                    checked: false, checking: null, results: [] });
                state.error = "";
                state.progress = "";
                render();
            });
            if(!profile) return [device];
            const input = /** @type {HTMLInputElement} */ (h("input", { type: "file", accept: ".ipsw", "aria-label": "iPhone firmware" }));
            input.onchange = () => { if(input.files?.[0]) void take_ipsw(input.files[0]); };
            const zone = h("div.drop-zone", null,
                h("p", null, "Choose or drop " + profile.file + " (" + format_size(profile.size) + ")."),
                h("p.note", null, "SHA-1: " + profile.sha1), input,
                i.file ? h("p", null, i.file.name + (i.checked ? " — verified" : "")) : null,
                i.components ? h("ul", null, Object.values(i.components).filter(Boolean).map(path => h("li", null, path))) : null);
            zone.ondragover = event => { event.preventDefault(); zone.classList.add("over"); };
            zone.ondragleave = () => zone.classList.remove("over");
            zone.ondrop = event => {
                event.preventDefault();
                zone.classList.remove("over");
                const file = event.dataTransfer?.files[0];
                if(file) void take_ipsw(file);
            };
            return [device, zone,
                h("ul.ios-component-results", null, i.results.map(([name, ok, message]) =>
                    h("li", { class: ok ? "" : "error" }, name + ": " + message)))];
        }

        // (the files: chosen or dropped, the device's package and a GSI (in
        // one go or one after the other), then read: what they are, the disk)
        // (the dropped parts against the catalog's entry: size, then SHA-256 in
        // the importer's worker, each file hashed once)
        const hashes = new WeakMap();
        const check_parts = async () =>
        {
            const a = state.android;
            const entry = ANDROID_CATALOG.entries.find(e => e.id === a.entry);
            const checks = a.checks = {};
            if(!entry) return render();
            for(const [role, file] of /** @type {Array<[string, File | null]>} */ ([["device", a.file], ["gsi", a.gsi], ["debug_ramdisk", a.debug_ramdisk]]))
            {
                if(!file) continue;
                const part = entry.parts.find(p => p.role === role);
                if(!part) { checks[role] = "not one of this entry's files"; continue; }
                if(file.size !== part.size) { checks[role] = "differs: " + format_size(file.size) + ", the catalog's " + part.name + " is " + format_size(part.size); continue; }
                if(!hashes.has(file))
                {
                    checks[role] = "checking…";
                    render();
                    try
                    {
                        hashes.set(file, await hash_file(file, (done, total) =>
                        {
                            if(a.checks !== checks) return;
                            const status = element.querySelector(".drop-zone [data-role=" + role + "]");
                            if(status) status.textContent = "checking " + Math.floor(done / total * 100) + "%";
                        }));
                    }
                    catch(e)
                    {
                        // (the importer's worker did not run: said, not "checking…" for ever)
                        if(a.checks !== checks) return;
                        checks[role] = "could not be checked: " + e.message;
                        continue;
                    }
                    if(a.checks !== checks) return;
                }
                checks[role] = hashes.get(file) === part.sha256 ? "ok" : "differs: its SHA-256 is not the catalog's (another build, or a damaged download)";
            }
            render();
        };
        const take_files = async files =>
        {
            const a = state.android;
            Object.assign(a, { info: null, error: "" });
            render();
            try
            {
                const sorted = await sort_android_files(files);
                if(sorted.device) a.file = sorted.device;
                if(sorted.gsi) a.gsi = sorted.gsi;
                if(sorted.debug_ramdisk) a.debug_ramdisk = sorted.debug_ramdisk;
                if(!a.file) throw new Error(a.gsi ? "A GSI is a system for a device: add the device's package (a Cuttlefish images zip) too" :
                    "Add the device's package (a Cuttlefish images zip, or an Android Emulator image zip)");
                a.info = await inspect_android_package(a.file, a.gsi);
                // (an emulator image: the preset of its device model, I6)
                const device = a.info.device;
                const model = a.info.emulator ? PRESETS.find(p => preset_config(p).android?.device === device) : undefined;
                choose_preset(model ? model.id : "android16");
            }
            catch(e)
            {
                a.error = e.message;
            }
            render();
            await check_parts();
        };
        const android_picker = () =>
        {
            const a = state.android;
            const entry = ANDROID_CATALOG.entries.find(e => e.id === a.entry);
            const version = source_select("Android version", a.entry,
                [...ANDROID_CATALOG.entries.map(e => ({ value: e.id, title: e.title })), { value: "", title: "Another package" }], value => {
                    a.entry = value;
                    void check_parts();
                });
            const labels = { device: entry?.kind === "emulator" ? "Emulator system image" : "Cuttlefish device images",
                gsi: "Android system image (GSI)", debug_ramdisk: "Debug vendor ramdisk" };
            const parts = entry?.parts.filter(p => !p.optional || a.checks[p.role]);
            const downloads = parts && h("ul.catalog-parts", { "aria-label": "Image downloads" }, parts.map(p => h("li", null,
                h("a", { href: p.url, target: "_blank", rel: "noopener", title: p.name }, labels[p.role]),
                h("small.reason", null, format_size(p.size)),
                a.checks[p.role] ? h("span", { "data-role": p.role }, a.checks[p.role]) : null)));
            const multiple = !entry || entry.kind === "gsi";
            const input = /** @type {HTMLInputElement} */ (h("input", { type: "file", accept: ".zip,application/zip", multiple, "aria-label": "Android image package" }));
            input.addEventListener("change", () => { if(input.files && input.files.length) take_files(Array.from(input.files)); });
            const gsi = a.info && a.info.gsi;
            const prompt = entry?.kind === "gsi" ? "Choose or drop both ZIP files" : multiple ? "Choose or drop ZIP files" : "Choose or drop the ZIP file";
            const zone = h("div.drop-zone", { tabindex: "0" }, downloads,
                h("p", null, h("label", null, prompt, " ", input)),
                a.file || a.gsi ? h("p", { role: "status" }, [a.file, a.gsi].filter(Boolean).map(f => f.name + " (" + format_size(f.size) + ")").join(" and ") + ": " +
                    (a.error ? "" : a.info ? a.info.text + (gsi ? ", running the GSI's Android " + gsi.release + " (" + gsi.fingerprint + ")" : "") +
                        "; its disk: " + format_size(a.info.disk_size(a.userdata_gib)) : "reading…")) : null,
                gsi && gsi.abilist32 ? h("p", null, h("small.reason", null, "The GSI lists 32-bit ABIs (" + gsi.abilist32 + "), but this device runs " +
                    "only the 64-bit zygote: Android starts, 32-bit apps do not run (they need AArch32 and a device with a 32-bit zygote: " +
                    "docs/plan/aarch32-plan.md).")) : null,
                a.error ? h("p.error", null, a.error) : null,
                a.gsi ? h("button", { type: "button", onclick: () => { a.gsi = null; take_files([]); } }, "Without the GSI") : null);
            zone.addEventListener("dragover", e => { e.preventDefault(); zone.classList.add("over"); });
            zone.addEventListener("dragleave", () => zone.classList.remove("over"));
            zone.addEventListener("drop", e =>
            {
                e.preventDefault();
                zone.classList.remove("over");
                const files = e.dataTransfer ? Array.from(e.dataTransfer.files) : [];
                if(files.length) take_files(files);
            });
            return [version, zone];
        };

        const system_step = () =>
        {
            const p = /** @type {import("../guest_presets.js").Preset} */ (preset(state.preset));
            const name = p.edition?.system || p.name;
            const select = id => { choose_preset(id); render(); };
            const list = h("ul.preset-list", { role: "listbox", "aria-label": "Systems" }, Array.from(systems, ([system, editions]) => {
                const selected = system === name;
                const id = selected ? p.id : editions[0].id;
                return h("li", { role: "option", tabindex: "0", "aria-selected": String(selected), class: selected ? "selected" : "",
                    dataset: { preset: id, sourceFocus: editions[0].id }, onclick: () => select(id),
                    onkeydown: e => { if(e.key === "Enter" || e.key === " ") { e.preventDefault(); select(id); } },
                }, system);
            }));
            const fits = state.source === "later" || p.install.includes(/** @type {any} */ (state.source));
            return h("div.preset-pane", null, list, h("div.preset-detail", null,
                h("h3", null, name),
                p.edition ? h("label.field", null, "Windows architecture", source_select("Windows architecture", p.id,
                    systems.get(name).map(q => ({ value: q.id, title: q.edition.bits + "-bit" })), select)) : null,
                h("p", null, "Installation: " + p.install_text),
                fits ? null : h("p.error", null, "This system is usually installed another way: " + p.install_text),
                h("table.hardware", null, h("tbody", null, hardware_rows(preset_config(p, { name: "x" })).filter(([name]) => !/^(Hard disk|CD|Floppy|UART)/.test(name))
                    .map(([name, value]) => h("tr", null, h("th", null, name), h("td", null, value))))),
                p.checklist.length ? [h("h4", null, "After the installation"), h("ul", null, p.checklist.map(c => h("li", null, c)))] : null,
                p.issues.length ? [h("h4", null, "Known problems"), h("ul", null, p.issues.map(c => h("li", null, c)))] : null));
        };

        const name_step = () =>
        {
            const machine = state.source === "ios" ? state.ios : state.source === "symbian" ? state.symbian : state;
            const name = /** @type {HTMLInputElement} */ (h("input", { type: "text", value: machine.name, size: 40, maxlength: 200, "aria-label": "Name" }));
            name.addEventListener("input", () => {
                machine.name = name.value;
                if(state.source === "symbian" || state.source === "ios")
                {
                    const button = /** @type {HTMLButtonElement} */ (element.querySelector(".wizard-footer button.primary"));
                    button.disabled = !machine.name.trim();
                    const status = element.querySelector(".wizard-status");
                    if(status) status.textContent = ready();
                }
            });
            const notes = /** @type {HTMLTextAreaElement} */ (h("textarea", { rows: 4, cols: 40, "aria-label": "Notes" }));
            notes.value = state.notes;
            notes.addEventListener("input", () => { state.notes = notes.value; });
            return [h("label.field", null, h("span", null, "Name"), name), h("label.field", null, h("span", null, "Notes"), notes)];
        };

        const disk_step = () =>
        {
            if(state.source === "ios")
            {
                const i = state.ios;
                return [
                    h("p", null, "Create a 16 GB " + i.profile.name + " NAND disk in this browser. The system and your changes stay on this computer."),
                    h("label.check", null, h("input", { type: "checkbox", checked: i.acceleration, onchange: e => {
                        i.acceleration = e.target.checked; render();
                    } }), " Use WebGPU for iPhone graphics"),
                    h("label.check", null, h("input", { type: "checkbox", checked: i.cellular, onchange: e => {
                        i.cellular = e.target.checked;
                    } }), " Connect to the Internet over virtual 3G"),
                    h("p.note", null, "Virtual 3G uses the Wisp relay in iPhone settings. Control cellular data and Airplane Mode in iOS."),
                    h("p.note", null, i.profile.model === "iPhone3,1" ? "Only written NAND blocks and the original system volume for reset use browser storage." : "Only written NAND blocks and the original system volume use browser storage."),
                ];
            }
            if(state.source === "android")
            {
                const info = /** @type {import("../android_import.js").PackageInfo} */ (state.android.info);
                // (a browser disk takes its whole size at once: the sizes past the site's room are not offered, I4.3)
                if(state.android.room === undefined)
                {
                    state.android.room = null;
                    navigator.storage?.estimate?.().then(e => { state.android.room = e.quota ? Math.max(0, e.quota - (e.usage || 0)) : null; render(); }).catch(() => {});
                }
                const room = state.location === "browser" ? state.android.room : null;
                const fits = gib => room === null || room === undefined || info.disk_size(gib) <= room;
                if(!fits(state.android.userdata_gib)) state.android.userdata_gib = USERDATA_GIB.filter(fits).pop() || USERDATA_GIB[0];
                const sizes = USERDATA_GIB.map(gib => h("label.check", { title: fits(gib) ? "" : "the disk would be " + format_size(info.disk_size(gib)) + ", the site has " +
                    format_size(/** @type {number} */ (room)) + " more" }, h("input", { type: "radio", name: "userdata", value: String(gib),
                    checked: state.android.userdata_gib === gib, disabled: !fits(gib), onchange: () => { state.android.userdata_gib = gib; render(); } }),
                " " + gib + " GiB" + (gib === DEFAULT_USERDATA_GIB ? " (the usual)" : "") + (fits(gib) ? "" : " (no room)")));
                if(state.location === "memory" || state.location === "service" && !options.service) state.location = "browser";
                const where = [["browser", "A browser disk: kept in this browser (until its site data is cleared)", false, ""],
                    ["service", "The disk service: an image file on " + (options.service ? options.service.url : "a disk service") + " (kept)", !options.service,
                        options.service ? "" : "No disk service: start one (make run starts one), or set it in Preferences"]].map(([value, text, disabled, title]) =>
                    h("label.check", { title }, h("input", { type: "radio", name: "location", value, checked: state.location === value, disabled,
                        onchange: () => { state.location = /** @type {string} */ (value); render(); } }), " " + text));
                if(info.emulator)
                {
                    const e = info.emulator;
                    return [
                        h("p", null, "A disk made from the Android Emulator's image (Android " + (e.release || "?") + ", API " + e.api + ", " + e.abi +
                            (e.tag ? ", " + e.tag : "") + "): its kernel, ramdisk, system and userdata as they are, an empty cache. " +
                            format_size(info.disk_size(0)) + " in all, about " + format_size(info.data_bytes) + " of it written now."),
                        h("fieldset", null, h("legend", null, "Where it is kept"), where),
                        state.location === "browser" ? quota_note() : null,
                        h("p", null, h("small.reason", null, "The " + (e.cpu === "arm32" ? "32-bit ARM CPU" : "arm64 CPU") + " on the ranchu machine boots it; " +
                            "the guest draws (no host GPU).")),
                    ];
                }
                return [
                    h("p", null, "A disk made from the package: its images as they are, super shrunk to its partitions (" + format_size(info.super_size) + "), " +
                        "userdata blank (Android formats it at first boot). " + format_size(info.disk_size(state.android.userdata_gib)) + " in all, about " +
                        format_size(info.data_bytes) + " of it written now."),
                    h("fieldset", null, h("legend", null, "Space for apps and data (userdata)"), sizes),
                    h("fieldset", null, h("legend", null, "Where it is kept"), where),
                    state.location === "browser" ? quota_note() : null,
                    h("p", null, h("small.reason", null, "The package boots with its own GPU drivers on gfxstream: the graphics proxy's WebGPU " +
                        "renderer draws (Settings, Display; without WebGPU choose SwiftShader in Settings, Android: Android starts, its desktop is slow).")),
                ];
            }
            if(state.source === "disk")
            {
                return h("p", null, "The machine starts from the chosen hard disk image" + (state.read_write ? ", written back to the disk service." : ": its changes stay in memory."));
            }
            const choice = (value, text, disabled = false, title = "") => h("label.check", { title }, h("input", { type: "radio", name: "disk", value,
                checked: state.disk === value, disabled, onchange: () => { state.disk = value; render(); } }), " " + text);
            /** @type {Array<[string, string, boolean, string]>} */
            const locations = [
                ["browser", "A browser disk: kept in this browser (until its site data is cleared)", false, ""],
                ["service", "The disk service: an image file on " + (options.service ? options.service.url : "a disk service") + " (kept)", !options.service,
                    options.service ? "" : "No disk service: start one (make run starts one), or set it in Preferences"],
                ["memory", "Memory: lost at power off (at most " + MAX_ARRAY_BUFFER_SIZE_MB + " MB)", state.disk_mb > MAX_ARRAY_BUFFER_SIZE_MB, "too large for memory"],
            ];
            const size = /** @type {HTMLInputElement} */ (h("input", { type: "number", min: "1", value: state.disk_mb, "aria-label": "Disk size in MB" }));
            size.addEventListener("change", () =>
            {
                state.disk_mb = Math.max(1, Math.round(+size.value || 1));
                if(state.location === "memory" && state.disk_mb > MAX_ARRAY_BUFFER_SIZE_MB) state.location = "browser";
                render();
            });
            return [
                choice("new", "A new empty disk"),
                state.disk === "new" ? h("div.indent", null,
                    h("label.field", null, h("span", null, "Size in MB"), size, h("small.reason", null, format_size(state.disk_mb * 1048576))),
                    h("fieldset", null, h("legend", null, "Where it is kept"), locations.map(([value, text, disabled, title]) => h("label.check", { title },
                        h("input", { type: "radio", name: "location", value, checked: state.location === value, disabled,
                            onchange: () => { state.location = value; render(); } }), " " + text))),
                    state.location === "browser" ? quota_note() : null) : null,
                choice("none", "No hard disk"),
            ];
        };

        // (a browser disk counts its whole size against the site's storage at once: measured in Chrome, docs/plan/vm-manager-plan.md U6)
        const quota_note = () =>
        {
            const note = h("small.reason", { role: "status" }, "A browser disk takes its whole size of the browser's storage for this site at once.");
            navigator.storage?.estimate?.().then(e =>
            {
                if(e.quota) note.textContent += " This site has " + format_size(Math.max(0, e.quota - (e.usage || 0))) + " more.";
            }).catch(() => {});
            return note;
        };

        const summary_step = () =>
        {
            if(state.source === "symbian")
            {
                const s = state.symbian, media = s.report.media;
                const phone = syborg_device(s.device);
                const required = /** @type {Array<{size: number}>} */ (Object.values(media)).reduce((sum, disk) => sum + disk.size, 0);
                const rows = [
                    ["Device", phone.family + " · " + phone.name + " (" + phone.model + ")"],
                    ["Firmware", s.report.firmware_version],
                    ["Phone memory (C:)", format_size(media.phone.size) + (s.report.seed === "factory" ? " · Factory seed" : " · Blank seed")],
                    media.mass ? ["Mass memory (E:)", format_size(media.mass.size)] :
                        ["Transfer card (E:)", "Add a SIS/SISX transfer card from the console"],
                    ["Browser storage", format_size(required)],
                ];
                return [h("h3", null, s.name.trim()), h("table.hardware", null, h("tbody", null, rows.map(([label, value]) =>
                    h("tr", null, h("th", null, label), h("td", null, value)))))];
            }
            const config = build();
            if(state.source === "ios") return [
                h("h3", null, config.name),
                h("p.note", null, "The image contains Apple system files. Keep it as a personal backup."),
                h("table.hardware", null, h("tbody", null, hardware_rows(config).map(([name, value]) =>
                    h("tr", null, h("th", null, name), h("td", null, value))))),
                state.ios.components ? h("ul", null, Object.values(state.ios.components).filter(Boolean).map(path => h("li", null, path))) : null,
            ];
            const p = /** @type {import("../guest_presets.js").Preset} */ (preset(state.preset));
            return [
                h("h3", null, config.name),
                h("table.hardware", null, h("tbody", null, hardware_rows(config).map(([name, value]) => h("tr", null, h("th", null, name), h("td", null, value))))),
                p.checklist.length ? [h("h4", null, "After the installation"), h("ul", null, p.checklist.map(c => h("li", null, c)))] : null,
            ];
        };

        const ready = () =>
        {
            if(state.step === 0)
            {
                if(state.source === "symbian")
                {
                    const s = state.symbian;
                    if(!s.device) return "Choose a Symbian device";
                    if(s.checking) return "Checking the firmware…";
                    return s.report?.media ? "" : "Choose the " + syborg_device(s.device).name + " firmware archive";
                }
                if(state.source === "ios")
                {
                    const i = state.ios;
                    if(i.checking) return "Checking the IPSW…";
                    if(!i.profile) return "Choose an iOS device";
                    return i.checked ? "" : "Choose the supported IPSW";
                }
                if(state.source === "direct") return state.direct.bzimage ? "" : "Choose the kernel";
                if(state.source === "android")
                {
                    const a = state.android;
                    if(!a.info) return a.file && !a.error ? "Reading the package…" : "Choose the package";
                    const entry = ANDROID_CATALOG.entries.find(e => e.id === a.entry);
                    if(entry)
                    {
                        const missing = entry.parts.filter(p => !p.optional && !{ device: a.file, gsi: a.gsi }[p.role]);
                        if(missing.length) return "Still needed: " + missing.map(p => p.name).join(", ");
                        const bad = Object.entries(a.checks).find(([, c]) => c !== "ok");
                        if(bad) return bad[1] === "checking…" ? "Checking the files…" :
                            bad[1].startsWith("could not") ? "A file " + bad[1] : "A file is not the catalog's: " + bad[1];
                    }
                    return "";
                }
                if(state.source !== "later" && !state.image) return "Choose the image";
                if(state.image && state.image.kind === "url" && !state.image.url) return "Give the image's URL";
            }
            if(state.source === "symbian") return state.step === 1 && !state.symbian.name.trim() ? "Give the machine a name" : "";
            if(state.source === "ios") return state.step === 1 && !state.ios.name.trim() ? "Give the machine a name" : "";
            if(state.step === 2 && !state.name.trim()) return "Give the machine a name";
            if(state.step === 3 && state.disk === "new" && state.location === "memory" && state.disk_mb > MAX_ARRAY_BUFFER_SIZE_MB) return "Too large for memory";
            return "";
        };

        function render()
        {
            const source_focus = element.querySelector("[data-source-focus]:focus")?.getAttribute("data-source-focus");
            const steps = step_titles();
            const body = (state.source === "symbian" ? [source_step, name_step, summary_step] :
                state.source === "ios" ? [source_step, name_step, disk_step, summary_step] :
                [source_step, system_step, name_step, disk_step, summary_step])[state.step]();
            const blocked = ready();
            const hint = state.source === "ios" && state.step === 0 && !state.ios.profile ? "" : blocked;
            const last = state.step === steps.length - 1;
            replace(element, h("div.wizard", null,
                h("header", null, h("h2", null, "New virtual machine"),
                    h("ol.wizard-steps", null, steps.map((s, i) => h("li", { class: i === state.step ? "current" : i < state.step ? "done" : "" }, s)))),
                h("section.wizard-body", { "aria-label": steps[state.step] }, body),
                h("footer.wizard-footer", null,
                    h("span.wizard-status", { role: "status", class: state.error ? "error" : "" }, state.error || state.progress || hint),
                    // (while a package is imported: only its Cancel)
                    state.importing ? h("button", { type: "button", onclick: () => state.importing && state.importing.abort() }, "Cancel import") : [
                        h("button", { type: "button", onclick: () => close(null) }, "Cancel"),
                        h("button", { type: "button", disabled: state.step === 0, onclick: () => { state.step--; render(); } }, "Back"),
                        last ? [["ios", "symbian"].includes(state.source) ? null : h("button", { type: "button", onclick: () => finish(true) }, "Customize hardware…"),
                            h("button.primary", { type: "button", onclick: () => finish(false) }, "Finish")] :
                            h("button.primary", { type: "button", disabled: !!blocked, onclick: () => { state.step++; render(); } }, "Next")])));
            if(source_focus)
                /** @type {HTMLElement | null} */ (element.querySelector(`[data-source-focus="${source_focus}"]`))?.focus({ preventScroll: true });
        }

        document.body.append(element);
        render();
        element.showModal();
    });
}
