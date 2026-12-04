// Drive the release VM manager, retaining the library and both OPFS volumes across reloads.
import { VMStore, config_images } from "../../src/app/vm_store.js";
import { disk_file, disk_id } from "../../src/app/browser_disks.js";
import { config_to_options, SYMBIAN_NETWORK_RELAY, validate_config } from "../../src/app/vm_config.js";
import { SYBORG_N8_PROFILE } from "../../src/symbian/syborg_profile.js";
import { n8_mass_memory_extents } from "../../src/symbian/n8_mass_memory.js";
import { read_fat32_file } from "../lib/fat32_reader.mjs";

const assert = (condition, message) => { if(!condition) throw new Error(message); };
const frame = document.createElement("iframe");
const doc = () => frame.contentDocument;
const button = (root, text) => [...root.querySelectorAll("button")].find(el => !el.disabled && el.textContent.trim() === text);
async function until(label, check, timeout = 120000)
{
    const end = performance.now() + timeout;
    while(performance.now() < end)
    {
        const error = doc().querySelector(".console-notice .error");
        if(error) throw new Error(error.textContent);
        const value = await check();
        if(value) return value;
        await new Promise(resolve => setTimeout(resolve, 130));
    }
    throw new Error("Timed out waiting for " + label + ": " + doc().body.innerText.slice(-350));
}
async function load(url)
{
    const loaded = new Promise(resolve => frame.addEventListener("load", resolve, { once: true }));
    frame.src = url;
    await loaded;
}
async function select_files(input, files)
{
    const win = input.ownerDocument.defaultView;
    const transfer = new win.DataTransfer();
    for(const file of files) transfer.items.add(new win.File([file], file.name));
    input.files = transfer.files;
    input.dispatchEvent(new win.Event("change", { bubbles: true }));
}
async function archive(url)
{
    const response = await fetch(url);
    assert(response.ok, "Missing firmware archive " + url);
    return new File([await response.blob()], url.split("/").pop());
}
async function create(store, name, url, retry)
{
    doc().querySelector("#new_vm").click();
    const dialog = doc().querySelector(".wizard-dialog");
    dialog.querySelector('input[value="symbian"]').click();
    const selector = dialog.querySelector('select[aria-label="Symbian device"]');
    assert([...selector.options].some(o => o.textContent === "Belle Refresh → Nokia N8 (RM-596)"), "Missing Belle device");
    selector.value = SYBORG_N8_PROFILE.id;
    selector.dispatchEvent(new frame.contentWindow.Event("change", { bubbles: true }));
    const file = () => dialog.querySelector("input[type=file]");
    if(retry)
    {
        await select_files(file(), [await archive("/build/n8-s1/prebuilt-5800.zip")]);
        await until("rejection of wrong firmware", () => !file().files.length && dialog.querySelector(".error"));
        assert(!button(dialog, "Next"), "Wrong firmware was accepted for this N8");
    }
    await select_files(file(), [await archive(url)]);
    (await until("verified N8 firmware", () => button(dialog, "Next"))).click();
    const input = dialog.querySelector('input[aria-label="Name"]');
    assert(input.value.startsWith("Nokia N8"), "Wizard used another device name");
    input.value = name;
    input.dispatchEvent(new frame.contentWindow.Event("input", { bubbles: true }));
    button(dialog, "Next").click();
    assert(dialog.textContent.includes("111.040.1511") && dialog.textContent.includes("Mass memory (E:)"), "Incorrect N8 summary");
    button(dialog, "Finish").click();
    await until("new library entry", () => doc().querySelector(".vm-list")?.textContent.includes(name));
    const config = (await store.list()).find(vm => vm.name === name);
    assert(!validate_config(config).length && config_images(config).length === 6, "Invalid saved N8 or missing media");
    const options = config_to_options(config, { debug: false, query_append: "", file: () => { throw Error("Unresolved media"); } });
    assert(options.cpu_profile === "arm1176" && options.memory_size === 300 * 1048576 &&
        options.symbian.install_bridge && options.symbian.webgpu && options.symbian.nvmemory2.size === 8 * 1024 ** 3,
        "Library and programmatic Belle configuration disagree");
    assert(config.symbian.network === true && options.symbian.network &&
        options.network_relay_url === SYMBIAN_NETWORK_RELAY, "New N8 did not enable the virtual SIM and default Wisp relay");
    assert(!options.cpu_clock, "New N8 should use the current date");
    const historical = structuredClone(config);
    historical.symbian.boot_date = "2014-12-04";
    assert(!validate_config(historical).length && config_to_options(historical, { query_append: "" }).cpu_clock.wall_epoch_ms === Date.UTC(2014, 11, 4),
        "The N8 boot date did not reach the machine clock");
    for(const date of ["2014-02-30", "1999-12-31", "2068-01-20"])
    {
        historical.symbian.boot_date = date;
        assert(validate_config(historical).some(error => error.path === "symbian.boot_date"), "Accepted invalid phone date " + date);
    }
    return config;
}
export async function open_belle_library(log, online = false)
{
    frame.style.cssText = "width:100%;height:850px;border:0";
    document.body.prepend(frame);
    await load("/index.html");
    await until("release VM library", () => doc().querySelector("#new_vm"));
    const store = await VMStore.open();
    let id = window.sessionStorage.getItem("n8-s5-library-id");
    if(!id)
    {
        const suffix = crypto.randomUUID().slice(0, 8);
        const stock = await create(store, "Belle stock " + suffix, "/build/n8-s0/Nokia-N8-RM-596_111.040.1511_0598998.zip", true);
        const prebuilt = await create(store, "Belle prebuilt " + suffix, "/build/n8-s1/prebuilt-sparse.zip", false);
        const legacy = structuredClone(stock);
        legacy.symbian.media.mass.sha256 = SYBORG_N8_PROFILE.blank_mass_sha256;
        assert(!validate_config(legacy).length, "Rejected an existing factory N8 with its original E: seed");
        const phone = await disk_file(disk_id(stock.symbian.media.phone.path));
        const wallpaper = await read_fat32_file(phone, "data/prebuiltmedia/images/backgrounds/Parrot.jpg");
        assert(wallpaper?.[0] === 0xFF && wallpaper[1] === 0xD8, "Missing factory home screen wallpaper");
        for(const [name, uid] of [["ovistore_2002d07f_reg.rsc", 0x2002D07F], ["map_0x20001f63_reg.rsc", 0x20001F63]])
        {
            const bytes = await read_fat32_file(phone, "private/10003a3f/import/apps/" + name);
            assert(bytes && new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(8, true) === uid,
                "Missing factory shortcut registration for " + name);
        }
        // The offline Notes and suspend tests compare against the blank-disk QEMU captures.
        const [primary, other] = online ? [stock, prebuilt] : [prebuilt, stock];
        const roles = ["phone", "mass"];
        for(const role of roles) assert(primary.symbian.media[role].path !== other.symbian.media[role].path, "Shared " + role);
        for(const role of roles)
        {
            const mixed = structuredClone(primary);
            mixed.symbian.media[role] = other.symbian.media[role];
            assert(validate_config(mixed).some(error => error.path === "symbian.media." + role), "Accepted another VM's " + role);
        }
        const wrong = structuredClone(primary);
        wrong.symbian.sw_version = "31.0.101";
        assert(validate_config(wrong).some(error => error.path === "symbian"), "Accepted a mixed N8/5800 configuration");
        id = primary.id;
        window.sessionStorage.setItem("n8-s5-library-id", id);
        window.sessionStorage.setItem("n8-s5-other-id", other.id);
        log("Created separate stock and prebuilt N8 VMs through the release wizard");
    }
    let config = await store.get(id);
    doc().querySelector('[data-id="' + id + '"]').click();
    const summary = doc().querySelector(".summary");
    assert(summary.textContent.includes("Nokia N8 (RM-596)") && summary.textContent.includes("arm1176"), "Incorrect library details");
    doc().querySelector("#edit_vm").click();
    const edit = doc().querySelector("dialog[open]");
    edit.querySelector('[data-item="symbian"]').click();
    assert(edit.textContent.includes("Mass memory (E:)") && !button(edit, "Eject transfer card"), "Wrong volume controls");
    const network = () => edit.querySelector('[name="symbian-network"]');
    const relay = () => edit.querySelector('[name="symbian-network-relay"]');
    assert(network().checked === config.symbian.network && relay().disabled === !config.symbian.network &&
        relay().value === SYMBIAN_NETWORK_RELAY, "Symbian firmware settings do not reflect the saved virtual SIM configuration");
    if(online || !config.symbian.network)
    {
        button(edit, "Cancel").click();
    }
    else
    {
        // The desktop and Notes tests use the offline QEMU references.
        network().click();
        assert(!network().checked && relay().disabled, "Turning off the virtual SIM did not disable the relay field");
        button(edit, "Save").click();
        await until("saved offline configuration", () => !edit.isConnected);
        config = await store.get(id);
        assert(config.symbian.network === false && config.symbian.network_relay === SYMBIAN_NETWORK_RELAY,
            "Turning off the virtual SIM did not preserve the relay address");
    }
    let target;
    frame.contentWindow.open = url => { target = url; };
    const power_on_ms = performance.now();
    doc().querySelector("#power_on").click();
    await load(await until("console launch", () => target));
    const active = await until("production CPU Worker", () => frame.contentWindow.v86_console);
    const screen = doc().querySelector(".syborg-touch-screen");
    assert(screen && !doc().querySelector('[data-key="media"]') && doc().querySelector('[data-key="menu"]'), "Wrong physical controls");
    const volume = letter => disk_file(disk_id(config.symbian.media[letter === "c" ? "phone" : "mass"].path));
    async function deliver(files)
    {
        doc().querySelector("#symbian_send_files").click();
        const transfer = await until("Send Files", () => doc().querySelector(".file-transfer[open]"));
        await select_files(transfer.querySelector("input"), files);
        (await until("selected files", () => button(transfer, "Send files"))).click();
        await until("files sent", () => !transfer.isConnected);
        const picker = await until("package picker", () => doc().querySelector('dialog[open] select[aria-label="Package on E:"]'));
        button(picker.closest("dialog"), "Cancel").click();
    }
    async function isolated()
    {
        const other = await store.get(window.sessionStorage.getItem("n8-s5-other-id"));
        const phone = await disk_file(disk_id(other.symbian.media.phone.path));
        const hash = await crypto.subtle.digest("SHA-256", await phone.arrayBuffer());
        const hex = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
        assert(hex === other.symbian.media.phone.sha256, "Other VM's C: drive changed");
        const mass = await disk_file(disk_id(other.symbian.media.mass.path));
        assert(mass.size === other.symbian.media.mass.size, "Other VM's E: changed size");
        const extents = other.symbian.media.mass.sha256 === SYBORG_N8_PROFILE.formatted_mass_sha256 ?
            n8_mass_memory_extents() : [{ at: 0, bytes: new Uint8Array(512) }];
        for(const { at, bytes } of [...extents, { at: mass.size - 512, bytes: new Uint8Array(512) }])
        {
            const stored = new Uint8Array(await mass.slice(at, at + bytes.length).arrayBuffer());
            assert(bytes.every((b, i) => stored[i] === b), "Other VM's E: changed");
        }
    }
    return { vm: active.emulator, screen, volume, deliver, isolated, doc, store, config, until, button, power_on_ms,
        close: () => frame.remove() };
}
