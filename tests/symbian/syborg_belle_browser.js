import { V86 } from "../../build/libv86.mjs";
import { syborg_controls } from "../../src/app/ui/syborg_controls.js";
import { SYBORG_N8_DEVICE } from "../../src/symbian/catalog.js";
import { check_belle_delivery, check_installed_notes } from "./syborg_sis_checks.js";
import { list_fat32_directory } from "../lib/fat32_reader.mjs";

let screen = document.querySelector("#screen");
let library;
const result = document.querySelector("#result");
const args = new URLSearchParams(location.search);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const log = message => document.querySelector("#log").append(message + "\n");
const media = name => ({ url: new URL("/build/n8-s1/assembled/" + name, location.href).href });
const serial = [];
const apps_key = args.has("library") ? "n8-belle-library-apps" : "n8-belle-apps";
const apps = args.has("apps") && !args.has("observe") ?
    JSON.parse(window.sessionStorage.getItem(apps_key) || "null") || { id: crypto.randomUUID() } : null;
const snapshot_id = args.has("snapshot") && !args.has("reuse") ? crypto.randomUUID() : null;
let vm, failure;
async function artifact(name, body)
{
    if(!args.has("capture")) return;
    const response = await fetch("/__artifact?name=" + name, { method: "POST", body });
    if(!response.ok) throw new Error("Could not save " + name);
}
async function shot()
{
    const image = vm.screen_make_screenshot();
    await image.decode();
    return image;
}
async function capture(name, image)
{
    if(!args.has("capture")) return;
    image ??= await shot();
    await artifact(name + ".png", await (await fetch(image.src)).blob());
}
// Compare the actual presenter with the independent QEMU captures. Sample only
// detailed parts of each reference so a black frame cannot match a dark menu.
const samples = new Map();
const readback = new OffscreenCanvas(360, 640).getContext("2d", { willReadFrequently: true });
async function reference(name, box)
{
    if(samples.has(name)) return samples.get(name);
    const image = new Image();
    image.src = "/build/n8-s0/evidence/" + name + ".png";
    await image.decode();
    const data = read_pixels(image);
    const [x, y, width, height] = box;
    const points = [], background = [];
    for(let row = y; row < y + height; row += 2)
        for(let col = x; col < x + width; col += 2)
        {
            const i = 4 * (row * 360 + col);
            if(Math.max(data[i], data[i + 1], data[i + 2]) >= 95) points.push(i);
            else background.push(i);
        }
    if(Math.min(points.length, background.length) < 24) throw new Error("Empty reference region in " + name);
    const sample = { data, points, background };
    samples.set(name, sample);
    return sample;
}
function read_pixels(image)
{
    if(image.naturalWidth !== 360 || image.naturalHeight !== 640)
        throw new Error("Unexpected guest display dimensions " + image.naturalWidth + "x" + image.naturalHeight);
    readback.drawImage(image, 0, 0);
    return readback.getImageData(0, 0, 360, 640).data;
}
function distance(data, sample)
{
    function mean(points)
    {
        let sum = 0;
        for(const i of points)
            for(let c = 0; c < 3; c++) sum += Math.abs(data[i + c] - sample.data[i + c]);
        return sum / (3 * points.length);
    }
    return Math.max(mean(sample.points), mean(sample.background));
}
async function wait_until(description, check, timeout)
{
    const start = performance.now();
    while(performance.now() - start < timeout)
    {
        if(failure) throw failure;
        if(await check()) { log(description); return; }
        await sleep(700);
    }
    throw new Error("Timed out waiting for " + description);
}
async function match(name, box, timeout = 45000, retry)
{
    const sample = await reference(name, box);
    let best = 255;
    try
    {
        await wait_until(name, async () => {
            const data = read_pixels(await shot());
            const score = distance(data, sample);
            if(score >= 32 && retry) await retry(data);
            best = Math.min(best, score);
            return score < 32;
        }, timeout);
    }
    catch(error) { throw new Error(error.message + ", closest mean RGB error " + best.toFixed(1)); }
    await capture(name);
}
// Some first-run dialogs appear while Startup is still starting services.
// Repeat a tap only while the original dialog is still on the screen.
async function advance(source, action, name, box, timeout = 45000)
{
    let last = performance.now();
    await action();
    await match(name, box, timeout, async data => {
        const now = performance.now();
        if(now - last > 2500 && distance(data, samples.get(source)) < 32)
        {
            last = now;
            await action();
        }
    });
}
function pointer(type, x, y)
{
    const r = screen.getBoundingClientRect();
    screen.dispatchEvent(new window.PointerEvent(type, { pointerId: 1, pointerType: "touch", button: 0,
        isPrimary: true, buttons: type === "pointerup" ? 0 : 1, bubbles: true, cancelable: true,
        clientX: r.left + (x + 0.5) * r.width / 360, clientY: r.top + (y + 0.5) * r.height / 640 }));
}
async function tap(x, y, hold = 110)
{
    pointer("pointerdown", x, y);
    await sleep(hold);
    pointer("pointerup", x, y);
}
async function drag(x1, y1, x2, y2)
{
    pointer("pointerdown", x1, y1);
    for(let i = 1; i <= 18; i++)
    {
        await sleep(22);
        pointer("pointermove", x1 + (x2 - x1) * i / 18, y1 + (y2 - y1) * i / 18);
    }
    pointer("pointerup", x2, y2);
}
const home = [23, 480, 315, 85];
const menu = [10, 38, 340, 242];

async function choose_language()
{
    await match("first-setup", [36, 130, 159, 356], 300000);
    await advance("first-setup", () => tap(85, 190), "first-welcome", [11, 225, 332, 108]);
}

async function setup(from_welcome = false)
{
    if(!from_welcome) await choose_language();
    await advance("first-welcome", () => tap(90, 399), "first-home-or-region", [18, 177, 194, 229], 300000);
    await advance("first-home-or-region", () => tap(90, 190), "first-date-time", [15, 173, 51, 35]);
    await advance("first-date-time", () => tap(85, 385), "first-time-entry", [15, 173, 51, 35]);
    await advance("first-time-entry", () => tap(85, 385), "cold-home-return", home, 120000);
}

async function interactive()
{
    await setup();
    const original = read_pixels(await shot());
    await drag(306, 325, 55, 325);
    await wait_until("Swiped to another Belle home page", async () => {
        const page = read_pixels(await shot());
        const indicator = x => page[(572 * 360 + x) * 4];
        return indicator(173) > indicator(161) + 45 &&
            distance(page, await reference("cold-home-return", home)) > 72;
    }, 25000);
    await sleep(600);
    await capture("home-next");
    await drag(55, 325, 306, 325);
    await match("cold-home-return", home);
    await drag(185, 7, 185, 470);
    await match("cold-notifications", [12, 120, 309, 113]);
    await drag(179, 618, 179, 94);
    await match("cold-home-return", home);
    const menu_button = screen.ownerDocument.querySelector('[data-key="menu"]');
    await advance("cold-home-return", () => menu_button.click(), "first-menu", menu);
    await advance("first-menu", () => tap(68, 500), "first-settings", [12, 33, 300, 377]);
    await advance("first-settings", () => tap(30, 609), "first-menu", menu);
    await advance("first-menu", () => menu_button.click(), "cold-home-return", home);
    await wait_until("The home clock advanced", async () => {
        const data = read_pixels(await shot());
        let changed = 0;
        for(let y = 100; y < 174; y++)
            for(let x = 200; x < 308; x++)
            {
                const i = (360 * y + x) * 4;
                if(Math.abs(data[i] - original[i]) > 85) changed++;
            }
        return changed > 95;
    }, 95000);
    const diagnostic = await vm.get_diagnostics();
    if(!diagnostic.syborg_graphics?.frames || !serial.some(s => /DisplayDriver open .* by EwSrv.exe::Wserv/.test(s)))
        throw new Error("Missing ScreenPlay frames or guest window-server startup");
    await capture("home-clock-advanced");
    await artifact("serial.txt", serial.join("\n"));
}

function assert(condition, message)
{
    if(!condition) throw new Error(message);
}

function pixels(data, [x, y, width, height], predicate)
{
    let count = 0;
    for(let row = y; row < y + height; row += 2)
        for(let col = x; col < x + width; col += 2)
        {
            const i = (row * 360 + col) * 4;
            if(predicate(data[i], data[i + 1], data[i + 2])) count++;
        }
    return count;
}
const blue = (r, g, b) => b - r > 50 && b - g > 22;
const white = (r, g, b) => Math.min(r, g, b) > 210;
const dark = (r, g, b) => Math.max(r, g, b) < 70;
const red = (r, g, b) => r > 128 && r > 2 * g && r > 2 * b;
const paper = (r, g, b) => r > 180 && g > 205 && b > 215 && b - r > 8;
const gray = (r, g, b) => r === g && g === b && r >= 24 && r <= 33;
const install_panel = data => pixels(data, [2, 278, 8, 69], gray) > 120;
const install_dialog = data => install_panel(data) && pixels(data, [21, 199, 49, 23], blue) > 50 &&
    pixels(data, [71, 410, 46, 29], white) > 25;
const signing_dialog = data => install_panel(data) && pixels(data, [119, 240, 83, 23], blue) > 95 &&
    pixels(data, [42, 371, 105, 30], white) > 70;
const destination_dialog = data => install_panel(data) && pixels(data, [102, 214, 83, 25], blue) > 48 &&
    pixels(data, [124, 394, 108, 29], white) > 50;
const uninstall_dialog = data => pixels(data, [4, 248, 14, 107], gray) > 300 &&
    pixels(data, [18, 235, 270, 112], white) > 500 && pixels(data, [76, 386, 37, 23], white) > 30 &&
    pixels(data, [250, 386, 33, 23], white) > 30;
const notes_window = data => pixels(data, [230, 210, 80, 80], paper) > 1400 &&
    pixels(data, [10, 17, 170, 24], dark) > 25;
const notes_v2_window = data => notes_window(data) && pixels(data, [142, 594, 67, 30], dark) > 25;
const notes_icon = data => pixels(data, [154, 44, 47, 39], red) > 200;
const notes_search = data => pixels(data, [60, 288, 260, 35], white) > 1500;
const context_gray = (r, g, b) => r === g && g === b && r >= 38 && r <= 50;
const notes_context_menu = data => pixels(data, [145, 2, 202, 119], white) > 180 &&
    pixels(data, [300, 80, 44, 37], context_gray) > 350;
const black = (r, g, b) => Math.max(r, g, b) < 24;
const lock_clock = data => pixels(data, [20, 75, 220, 82], white) > 140 &&
    pixels(data, [25, 181, 135, 29], white) > 15 && pixels(data, [8, 240, 340, 388], black) > 32950;
const offline_label = data => pixels(data, [5, 3, 57, 20], white) > 30;
const phone_button = data => pixels(data, [162, 589, 45, 44], white);
const home_controls = data => phone_button(data) > 35 &&
    pixels(data, [18, 590, 35, 39], white) > 55 && pixels(data, [310, 589, 39, 40], white) > 55;
const apps_home = data => offline_label(data) && home_controls(data);
const locked_home = data => offline_label(data) && phone_button(data) < 5 &&
    pixels(data, [181, 5, 21, 15], white) > 5;

let last_wake = -Infinity;
async function wake_apps_screen(data)
{
    if(!lock_clock(data) && !locked_home(data)) return false;
    if(performance.now() - last_wake > 2500)
    {
        last_wake = performance.now();
        await scan_key(0xB3, 320);
    }
    return true;
}

async function see(name, predicate, timeout = 45000)
{
    let image, data;
    await wait_until(name, async () => {
        image = await shot();
        data = read_pixels(image);
        if(await wake_apps_screen(data)) return false;
        return predicate(data, image);
    }, timeout);
    await capture(name, image);
    return data;
}

function app_advance(name, source, target, action, timeout)
{
    let last_action = -Infinity;
    return see(name, async data => {
        if(target(data)) return true;
        if(source(data) && performance.now() - last_action > 2500)
        {
            last_action = performance.now();
            await action();
        }
        return false;
    }, timeout);
}

async function setup_virtual_sim()
{
    const timings = {};
    function milestone(name)
    {
        timings[name] = Math.round(performance.now() - library.power_on_ms);
        log(name + " at " + timings[name] + " ms from Power on");
    }
    await choose_language();
    milestone("language_confirmation");
    const dark_background = data => pixels(data, [0, 0, 22, 104], black) > 400;
    const account = data => dark_background(data) &&
        [360, 417, 475].every(y => pixels(data, [48, y, 264, 29], white) > 20);
    const confirmation = data => dark_background(data) && pixels(data, [20, 139, 245, 28], white) > 200 &&
        pixels(data, [65, 482, 55, 28], white) > 40;
    // Phone switch and email have the same softkeys. Only the phone switch
    // icon has a bright horizontal edge near the top of the screen.
    const setup_page = data => dark_background(data) && pixels(data, [126, 12, 102, 132], white) > 900 &&
        pixels(data, [15, 589, 30, 34], white) > 50 && pixels(data, [318, 598, 24, 24], white) > 25;
    const icon_top = data => pixels(data, [155, 11, 51, 9], white);
    const phone_switch = data => setup_page(data) && icon_top(data) > 70;
    const email = data => setup_page(data) && icon_top(data) < 10;
    const welcome = samples.get("first-welcome");
    await app_advance("sim-nokia-account", data => distance(data, welcome) < 32, account, () => tap(90, 399), 300000);
    milestone("account");
    await app_advance("sim-skip-account", account, confirmation, () => tap(180, 486));
    await app_advance("sim-phone-switch", confirmation, phone_switch, () => tap(90, 495));
    await app_advance("sim-email-setup", phone_switch, email, () => tap(31, 610));
    await app_advance("sim-registered-home", email, data => home_controls(data) && !offline_label(data) &&
        pixels(data, [235, 3, 25, 19], white) > 10, () => tap(31, 610));
    milestone("home_visible");
    const { syborg_network } = await vm.get_diagnostics();
    assert(syborg_network?.attached, "The N8 virtual SIM did not register");
    await artifact("sim-network.json", JSON.stringify(syborg_network, null, 2));
    // Belle can show its wallpaper and social widget while the clock and shortcuts are still spinning.
    const digit = (r, g, b) => Math.min(r, g, b) > 140 && Math.max(r, g, b) - Math.min(r, g, b) < 12;
    const maps = (r, g, b) => g > 80 && g > r * 1.45 && g > b * 1.4;
    await see("factory-home", async (data, image) => {
        if(!home_controls(data) || pixels(data, [0, 215, 150, 135], (r, g, b) => r > 160 && g > 60 && b < 60) <= 400 ||
            pixels(data, [144, 285, 72, 63], blue) <= 350) return false;
        if(pixels(data, [70, 105, 72, 62], digit) > 95 && pixels(data, [38, 490, 42, 44], white) > 70 &&
            pixels(data, [121, 490, 39, 44], white) > 48 && pixels(data, [199, 496, 43, 40], white) > 120 &&
            pixels(data, [281, 493, 39, 40], maps) > 200) return true;
        if(timings.widgets_loading === undefined)
        {
            milestone("widgets_loading");
            await capture("widgets-loading", image);
        }
        return false;
    }, 300000);
    milestone("widgets_ready");
    await artifact("first-power-on-serial.txt", serial.join("\n"));
    await artifact("widgets-ready-network.json", JSON.stringify((await vm.get_diagnostics()).syborg_network, null, 2));
    const start = serial.length;
    let last_action = -Infinity;
    await see("factory-web-launch", async data => {
        if(serial_since(start, /SYBCODE: Z:\\sys\\bin\\browserng\.exe code=/i)) return true;
        if(home_controls(data) && performance.now() - last_action > 3000)
        {
            last_action = performance.now();
            // With keyguard on, a key occupies the usual data arrow's position.
            if(pixels(data, [181, 13, 10, 4], white) > 1 && pixels(data, [201, 6, 17, 14], white) > 3)
                await scan_key(0xB3, 320);
            else await tap(140, 515);
        }
        return false;
    }, 60000);
    milestone("web_launched");
    await artifact("first-power-on.json", JSON.stringify(timings, null, 2));
    if(args.has("capture"))
    {
        const { release_fingerprint } = await import("./syborg_belle_metrics.js");
        const assets = await release_fingerprint(["v86_app.js", "symbian-import-worker.js"]);
        await artifact("first-power-on-assets.json", JSON.stringify(assets, null, 2));
    }
    if(library.config.symbian.media.mass.sha256 === SYBORG_N8_DEVICE.profile.formatted_mass_sha256)
    {
        await vm.stop();
        const mass = await library.volume("e");
        const boot = new DataView(await mass.slice(0, 512).arrayBuffer());
        assert(boot.getUint32(67, true) === 0x4E385631, "Belle reformatted the prepared E: drive");
        const files = await list_fat32_directory(mass, "");
        assert(files.some(entry => entry.directory), "Belle did not populate E: during first boot");
    }
}

async function scan_key(scan, ms = 120)
{
    vm.symbian_send_key(scan, true);
    await sleep(ms);
    vm.symbian_send_key(scan, false);
    await sleep(95);
}

async function type_text(text)
{
    for(const char of text.toUpperCase()) await scan_key(char.charCodeAt(0));
}

function serial_since(start, pattern)
{
    return serial.slice(start).some(line => pattern.test(line));
}

const bridge_ready = /v86 SIS bridge ECOMM unit 1: 0/;
const background_apps_ready = /DisplayDriver open .* by QtAppBooster\.exe::QtAppBooster/;
const installed_uid = /installserver\.exe::.*101f75b6\/10272c8e = -528087803/;
const completed_install = /installserver\.exe::.*101f75b6\/102047b7 = 257/;
const cancelled_install = /installserver\.exe::.*101f75b6\/102047b7 = 513/;
const finished_install = /installserver\.exe::.*101f75b6\/102047b7 = 0$/;
const native_notes_fault = /Thread v86_notes\.exe::Main (Panic|Killed -)/i;
const notes_v2_loaded = /^SYBCODE: C:\\sys\\bin\\v86_notes\.exe code=[\da-f]+\+1f3c /i;
const note_text = "5961511";

async function transfer_files(version)
{
    const name = "notes-belle-v" + version + ".sisx";
    const response = await fetch(new URL("./fixtures/" + name, import.meta.url));
    assert(response.ok, "Missing Notes package " + name);
    return new File([await response.blob()], name);
}

const existing_file = new File(["Retain this independent file on E:.\n"], "already-on-E.txt");

async function open_package(file, name, dialog)
{
    await wait_until("Belle file bridge ready", () => serial.some(line => bridge_ready.test(line)), 170000);
    const start = serial.length;
    let requested;
    async function request()
    {
        requested = performance.now();
        const status = await vm.symbian_install_package(file.name);
        if(status === -18) return false;
        assert(status === 0, "Opening " + file.name + " returned " + status);
        return true;
    }
    await wait_until("Native installer request for " + file.name, request, 20000);
    await see(name, async data => {
        if(dialog(data)) return true;
        // AppArc can acknowledge reopening while the previous installer is closing.
        if(apps_home(data) && performance.now() - requested > 10000) await request();
        return false;
    }, 180000);
    return start;
}

async function install(file, version, uid = installed_uid, label = "Notes " + version + ".0", tag = "apps-v" + version)
{
    const start = await open_package(file, tag + "-install",
        data => install_dialog(data) || signing_dialog(data) || destination_dialog(data));
    let last_tap = -Infinity;
    await wait_until("Native " + label + " installation committed", async () => {
        if(serial_since(start, completed_install) && serial_since(start, uid) && serial_since(start, finished_install)) return true;
        const data = read_pixels(await shot());
        if(await wake_apps_screen(data) || performance.now() - last_tap < 2000) return false;
        if(signing_dialog(data))
        {
            await capture(tag + "-signer");
            await tap(87, 385);
        }
        else if(destination_dialog(data))
        {
            await capture(tag + "-destination");
            await tap(124, 275);
        }
        else if(install_dialog(data))
        {
            await tap(90, 425);
        }
        else return false;
        last_tap = performance.now();
        return false;
    }, 90000);
}

async function find_notes()
{
    const data = read_pixels(await shot());
    if(notes_icon(data)) return;
    const sample = await reference("first-menu", menu);
    const in_menu = data => distance(data, sample) < 32;
    await app_advance("apps-native-menu", apps_home, in_menu, () => scan_key(0xB4), 120000);
    await app_advance("apps-menu-search", in_menu, notes_search, () => tap(178, 610));
    await type_text("Notes");
    await see("apps-menu-notes", notes_icon);
}

async function open_notes()
{
    await find_notes();
    return app_advance("apps-open-notes", notes_icon, notes_window, () => tap(180, 65));
}

function note_signature(data)
{
    let bits = "";
    for(let y = 73; y < 98; y++)
        for(let x = 8; x < 115; x++)
        {
            const i = (y * 360 + x) * 4;
            bits += dark(data[i], data[i + 1], data[i + 2]) ? "1" : "0";
        }
    return bits;
}

async function close_notes()
{
    const start = serial.length;
    const sample = await reference("first-menu", menu);
    await app_advance("apps-notes-exited", notes_window, data => notes_icon(data) || distance(data, sample) < 32,
        () => tap(290, 615), 20000);
    await sleep(400);
    const fault = serial.slice(start).find(line => native_notes_fault.test(line));
    assert(!fault, fault);
}

async function app_disk_check(version, files)
{
    if(vm.is_running()) await vm.stop();
    await check_installed_notes(await window.belle.volume("c"), version, { belle: true, marker: note_text });
    await check_belle_delivery(await window.belle.volume("e"), files);
}

async function apps_power_off()
{
    const start = serial.length;
    await scan_key(0xA6, 2400);
    if(library)
        await library.until("guest powered off in the console", () => library.doc().querySelector(".console-notice")?.textContent.includes("Power on again"));
    else
        await wait_until("Guest reached power state S5", async () => await vm.power_state() === "S5", 45000);
    assert(serial_since(start, /ch 35 deliver .* 66 00 00/), "Missing native modem power-off response");
}

async function prepare_apps_boot()
{
    if(library) await interactive();
    else await setup();
    await wait_until("Belle file bridge ready", () => serial.some(line => bridge_ready.test(line)), 170000);
    await apps_power_off();
    await artifact("apps-setup-serial.txt", serial.join("\n"));
    window.sessionStorage.setItem(apps_key, JSON.stringify({ ...apps, prepared: true }));
}

async function first_apps_boot()
{
    await see("apps-offline-home", apps_home, 190000);
    await wait_until("Belle file bridge ready", () => serial.some(line => bridge_ready.test(line)), 170000);
    // Start the first installation after the guest's background application startup.
    await wait_until("Belle background application startup", () => serial.some(line => background_apps_ready.test(line)), 150000);
    const file = await transfer_files(1);
    if(library) await library.deliver([existing_file, file]);
    else
    {
        await vm.symbian_send_file(existing_file);
        await vm.symbian_send_file(file);
    }
    const start = await open_package(file, "apps-cancel-confirmation", install_dialog);
    await app_advance("apps-after-cancel", install_dialog, apps_home, () => tap(260, 425));
    await wait_until("Native install cancelled", () => serial_since(start, cancelled_install) &&
        serial_since(start, finished_install), 30000);
    await app_disk_check(0, [existing_file, file]);
    await vm.run();

    await vm.symbian_send_file(file);
    let conflict = false;
    try { await vm.symbian_send_file(new File(["different"], existing_file.name)); }
    catch(error) { conflict = /already contains a different file/.test(error.message); }
    assert(conflict, "A different file replaced the existing filename on E:");
    await install(file, 1);
    const empty = note_signature(await open_notes());
    await type_text(note_text);
    const data = await app_advance("apps-v1-saved", notes_window,
        data => notes_window(data) && pixels(data, [10, 560, 164, 24], dark) > 75, () => tap(30, 615));
    const saved = note_signature(data);
    assert(saved !== empty, "The Notes edit was not rendered");
    await close_notes();
    await apps_power_off();
    await app_disk_check(1, [existing_file, file]);
    await artifact("apps-before-reload-serial.txt", serial.join("\n"));
    window.sessionStorage.setItem(apps_key, JSON.stringify({ ...apps, saved }));
}

async function second_apps_boot()
{
    await see("apps-offline-home", apps_home, 190000);
    await wait_until("Belle startup complete", () => serial.includes("System start ok"), 120000);
    await wait_until("Belle background application startup", () => serial.some(line => background_apps_ready.test(line)), 150000);
    await open_notes();
    await see("apps-v1-cold-read", data => notes_window(data) && note_signature(data) === apps.saved);
    await close_notes();
    const first = await transfer_files(1), second = await transfer_files(2);
    await wait_until("Belle file bridge ready", () => serial.some(line => bridge_ready.test(line)), 150000);
    await vm.symbian_send_file(second);
    await install(second, 2);
    await app_disk_check(2, [existing_file, first, second]);
    await vm.run();
    await wait_until("Updated Notes 2.0 window", async () => {
        if(notes_v2_window(await open_notes())) return true;
        // Immediately after the commit AppArc may still start the previous code.
        await close_notes();
        return false;
    }, 90000);
    await wait_until("Native Notes 2.0 code loaded", () => serial.some(line => notes_v2_loaded.test(line)), 10000);
    await see("apps-v2-read", data => notes_v2_window(data) && note_signature(data) === apps.saved);
    await close_notes();
    await find_notes();
    const start = serial.length;
    await app_advance("apps-delete-menu", notes_icon, notes_context_menu, () => tap(180, 65, 1200));
    await app_advance("apps-uninstall-confirmation", notes_context_menu, uninstall_dialog, () => tap(182, 100));
    const sample = await reference("first-menu", menu);
    await app_advance("apps-after-uninstall", uninstall_dialog, data => distance(data, sample) < 32, () => tap(90, 397));
    await wait_until("Native uninstall finished", () => serial_since(start, /installserver\.exe::.*101f75b6\/102047b7 = 258/) &&
        serial_since(start, finished_install), 60000);
    await app_disk_check(0, [existing_file, first, second]);
    await artifact("apps-after-reload-serial.txt", serial.join("\n"));
}

const lab_shell = data => pixels(data, [14, 25, 24, 67], (r, g, b) =>
    Math.min(r, g, b) > 14 && Math.max(r, g, b) < 70 && Math.max(r, g, b) - Math.min(r, g, b) > 10) > 300 &&
    pixels(data, [43, 27, 178, 29], white) > 55;
const lab_icon = data => notes_search(data) && pixels(data, [32, 35, 68, 66], red) > 130;
const lab_rendered = data => lab_shell(data) && pixels(data, [79, 168, 201, 202], (r, g, b) =>
    Math.max(r, g, b) > 100 && Math.max(r, g, b) - Math.min(r, g, b) > 65) > 1000;

function lab_probe(start, api)
{
    const results = serial.slice(start);
    const error = results.find(line => line.includes("N8 3D ES" + api + " start "));
    assert(!error, error);
    const line = results.find(line => line.includes("N8 3D ES" + api + " probe "));
    if(!line) return false;
    const result = line.match(/probe (\d+) ([\da-f ]+)$/i);
    assert(result && result[1] === "0", line);
    const colors = result[2].trim().split(/ +/).map(hex => parseInt(hex, 16));
    const reference = [0xE62814, 0x0AD21E, 0x143CF0, 0xE6D214, 0x7D3282, 0x143CF0];
    assert(colors.length === reference.length && colors.every((color, i) => [0, 8, 16].every(shift =>
        Math.abs((color >> shift & 255) - (reference[i] >> shift & 255)) <= 2)), line);
    log(line);
    return true;
}

async function lab_open(menu_visible)
{
    const data = read_pixels(await shot());
    if(!lab_icon(data))
    {
        await app_advance("lab-native-menu", apps_home, menu_visible, () => scan_key(0xB4), 120000);
        await app_advance("lab-search", menu_visible, notes_search, () => tap(178, 610));
        await type_text("Lab");
        await see("lab-app-icon", lab_icon);
    }
    const start = serial.length;
    await app_advance("lab-open", lab_icon, lab_shell, () => tap(65, 65));
    await wait_until("Native GLES 1.1 pixel probe", () => lab_probe(start, 1), 45000);
    return see("lab-gles1-scene", lab_rendered);
}

async function lab_close(menu_visible)
{
    const start = serial.length;
    await app_advance("lab-exited", lab_shell, data => menu_visible(data) || lab_icon(data), () => tap(299, 609));
    await wait_until("Native 3D app closed", () => serial_since(start, /N8 3D exit/), 15000);
    assert(!serial_since(start, /Thread v86_scene\.exe::Main (Panic|Killed -)/i), "The 3D app did not exit cleanly");
}

async function lab_lifecycle(on_scene, install_package = true, on_install)
{
    if(!args.has("reuse") && !args.has("metrics")) await setup();
    await see("lab-desktop", apps_home, 170000);
    await wait_until("Belle background application startup", () => serial.some(line => background_apps_ready.test(line)), 150000);
    if(install_package)
    {
        await wait_until("Belle file bridge ready", () => serial.some(line => bridge_ready.test(line)), 170000);
        const response = await fetch(new URL("./fixtures/belle-3d-lab.sisx", import.meta.url));
        assert(response.ok, "Build the signed Belle 3D Lab fixture");
        const file = new File([await response.blob()], "belle-3d-lab.sisx");
        await vm.symbian_send_file(file);
        const uid = new RegExp("installserver\\.exe::.*101f75b6/10272c8e = " + (0xE0860606 | 0));
        await install(file, 1, uid, "v86 3D Lab", "lab");
        on_install?.();
    }

    const sample = await reference("first-menu", menu);
    const menu_visible = data => distance(data, sample) < 32;
    await lab_open(menu_visible);
    await on_scene?.(1);
    const start = serial.length;
    await app_advance("lab-gles2-selected", lab_shell, () => lab_probe(start, 2), () => tap(132, 610));
    const previous = await see("lab-gles2-scene", lab_rendered);
    const turn_start = serial.length;
    await app_advance("lab-gles2-turned", lab_shell, data => {
        if(!serial_since(turn_start, /N8 3D ES2 turn 1 status 0/)) return false;
        let changed = 0;
        for(let y = 163; y < 372; y += 2)
            for(let x = 63; x < 299; x += 2)
            {
                const at = (y * 360 + x) * 4;
                if(Math.abs(data[at] - previous[at]) + Math.abs(data[at + 1] - previous[at + 1]) +
                    Math.abs(data[at + 2] - previous[at + 2]) > 60) changed++;
            }
        return changed > 350;
    }, () => tap(218, 610));
    await on_scene?.(2);
    await lab_close(menu_visible);
    await lab_open(menu_visible);
    await capture("lab-reopened");
    await lab_close(menu_visible);
    const before = await vm.get_diagnostics();
    await app_advance("lab-desktop-restored", data => menu_visible(data) || lab_icon(data), apps_home,
        () => scan_key(0xB4));
    await wait_until("Stock desktop continued composition", async () =>
        (await vm.get_diagnostics()).syborg_graphics.frames > before.syborg_graphics.frames, 25000);
    await artifact("lab-serial.txt", serial.join("\n"));
}

async function save_active_desktop()
{
    if(!args.has("reuse")) await setup();
    await see("snapshot-home", apps_home, 180000);
    await wait_until("Belle startup complete", () => serial.includes("System start ok"), 150000);
    const notifications = await reference("cold-notifications", [12, 120, 309, 113]);
    await app_advance("snapshot-notifications", apps_home, data => distance(data, notifications) < 32,
        () => drag(185, 7, 185, 470));
    await vm.stop();
    const expected = read_pixels(await shot());
    const saved = await vm.get_diagnostics();
    assert(saved.syborg_graphics.frames > 0 && saved.syborg_graphics.snapshot_history_bytes > 0,
        "Expected an active ScreenPlay history");
    const chunks = [];
    await vm.save_state_stream(bytes => { chunks.push(bytes); });
    const snapshot = new Blob(chunks);
    log("Saved active desktop with " + saved.syborg_graphics.frames + " frames, " +
        saved.syborg_graphics.snapshot_history_bytes + " graphics bytes (" +
        saved.syborg_graphics.snapshot_history_stored_bytes + " stored) and " + snapshot.size + " snapshot bytes");
    return { snapshot, expected, saved };
}

async function check_snapshot_rejection(source, reason)
{
    let failure;
    try { await vm.restore_state_stream(source); }
    catch(error) { failure = error; }
    assert(failure && reason.test(failure.message), failure?.message || "Unexpectedly restored an incompatible snapshot");
    log(failure.message.split("\n", 1)[0]);
}

async function restore_active_desktop({ snapshot, expected, saved })
{
    const start = serial.length;
    let first_pass_complete = false;
    const cancelled = {
        size: snapshot.size,
        async read(offset, length)
        {
            if(first_pass_complete) throw new Error("Cancelled after snapshot preflight");
            const bytes = new Uint8Array(await snapshot.slice(offset, offset + length).arrayBuffer());
            first_pass_complete = offset + length === snapshot.size;
            return bytes;
        },
    };
    await check_snapshot_rejection(cancelled, /Cancelled after snapshot preflight/);
    const after_failure = await vm.get_diagnostics();
    assert(!vm.is_running() && after_failure.syborg_graphics.frames === 0, "Cancelled restore published staged graphics");
    await vm.restore_state_stream(snapshot);
    assert(!vm.is_running(), "The restored Worker started without run()");
    const restored = await vm.get_diagnostics();
    assert(restored.syborg_graphics.frames === saved.syborg_graphics.frames &&
        restored.syborg_graphics.snapshot_history_bytes === saved.syborg_graphics.snapshot_history_bytes,
        "Cold restore did not recover the active graphics state");
    assert(restored.pc === saved.pc && restored.cores[0].state === saved.cores[0].state,
        "The new Worker did not recover the suspended CPU state");
    await see("snapshot-restored-while-stopped", data => data.every((value, index) => value === expected[index]), 30000);
    await vm.run();
    const notifications = await reference("cold-notifications", [12, 120, 309, 113]);
    await app_advance("snapshot-desktop-after-touch", data => distance(data, notifications) < 32, apps_home,
        () => drag(179, 618, 179, 94));
    const moved = await vm.get_diagnostics();
    assert(moved.syborg_graphics.frames > restored.syborg_graphics.frames &&
        !serial_since(start, /^SYBROFS:|^System start ok/), "The restored desktop did not continue composing");
    await artifact("restored-serial.txt", serial.slice(start).join("\n"));
}

async function suspend_library_desktop()
{
    await vm.run();
    const sample = await reference("first-menu", menu);
    await app_advance("library-home-before-suspend", data => distance(data, sample) < 32, apps_home, () => scan_key(0xB4));
    const box = [12, 120, 309, 113];
    const overlay = await reference("cold-notifications", box);
    await app_advance("library-suspend-overlay", apps_home, data => distance(data, overlay) < 32, () => drag(185, 7, 185, 470));
    const frames = (await vm.get_diagnostics()).syborg_graphics.frames;
    const page = library.doc();
    library.button(page, "Power").click();
    page.querySelector("#menu_suspend").click();
    await library.until("suspended machine", async () => (await library.store.get(library.config.id)).suspended?.size > 0 &&
        page.querySelector(".console-notice")?.textContent.includes("Suspended ("));
    window.sessionStorage.setItem(apps_key, JSON.stringify({ ...apps, suspended_frames: frames }));
}

async function check_library_resume()
{
    await match("cold-notifications", [12, 120, 309, 113], 60000);
    const before = (await vm.get_diagnostics()).syborg_graphics.frames;
    assert(before >= apps.suspended_frames && !serial.some(line => /^SYBROFS:|^System start ok/.test(line)),
        "The library cold booted instead of resuming the active desktop");
    await drag(179, 618, 179, 94);
    await see("library-resume-touch", apps_home);
    assert((await vm.get_diagnostics()).syborg_graphics.frames > before, "Resumed desktop stopped composing");
    await library.until("consumed library snapshot", async () => !(await library.store.get(library.config.id)).suspended);
    await library.isolated();
}

function watch_guest()
{
    let line = "";
    vm.add_listener("serial0-output-byte", byte => {
        if(byte !== 10) { if(byte !== 13) line += String.fromCharCode(byte); return; }
        serial.push(line);
        if(/^(SYBROFS:|System start ok|FAULT:)|DisplayDriver open .* by EwSrv.exe::Wserv|homescreen\.exe::.* sets 101f8766\/43/.test(line)) log(line);
        if(/^FAULT:|^Thread EwSrv\.exe::Wserv Panic/i.test(line)) failure = new Error(line);
        line = "";
    });
    vm.add_listener("emulator-error", error => { failure = error; });
}

async function boot(start = true, disk_id, manifest = media("manifest.json"))
{
    if(args.has("library"))
    {
        const { open_belle_library } = await import("../app/syborg_belle_library.js");
        screen.hidden = true;
        library = await open_belle_library(log, args.get("library") === "network");
        vm = library.vm;
        screen = library.screen;
        watch_guest();
        await library.until("Belle running with its native screen", () => vm.is_running() &&
            screen.querySelector("canvas")?.width === 360 && screen.querySelector("canvas").height === 640);
        window.belle = { vm, capture, serial, screen, tap, drag, volume: library.volume };
        return library.close;
    }
    let disks = await navigator.storage.getDirectory();
    for(const name of ["v86", "disks"]) disks = await disks.getDirectoryHandle(name, { create: true });
    const id = disk_id || apps?.id || snapshot_id || (args.has("reuse") ? "n8-screenplay-test" :
        args.has("loss") ? "n8-screenplay-loss" : crypto.randomUUID());
    const volumes = [];
    for(const [letter, mib] of [["c", 256], ["e", 8192]])
    {
        const name = id + "-" + letter + ".img";
        const handle = await disks.getFileHandle(name, { create: true });
        if(!(await handle.getFile()).size)
        {
            const writer = await handle.createWritable();
            await writer.truncate(mib * 1048576);
            await writer.close();
        }
        volumes.push({ url: "opfs:v86/disks/" + name, disk_option: "read_write" });
    }
    vm = new V86({
        machine_type: "symbian-syborg", cpu_type: "arm32", cpu_profile: "arm1176", memory_size: 300 * 1048576,
        cpu_worker: true, cpu_worker_url: "/build/cpu-worker.js", wasm_path: "/build/v86-arm64.wasm",
        screen: { container: screen }, graphics_adapter: "none",
        net_device: { type: "none", dns_method: args.get("dns") || (args.has("relay") ? "static" : undefined) },
        network_relay_url: args.get("relay") || undefined,
        autostart: false, disable_keyboard: true, disable_mouse: true,
        symbian: { manifest, rom: media("ROM.img"), rofs: media("ROM.rofs"),
            devicetree: media("syborg.dtb"), nvmemory: volumes[0], nvmemory2: volumes[1],
            install_bridge: args.has("apps") || args.has("gles") || args.has("metrics"),
            webgpu: !args.has("disabled"), network: args.has("relay") },
    });
    const controls = syborg_controls(screen, (scan, down) => vm.symbian_send_key(scan, down),
        (x, y, down) => vm.symbian_set_touch(x, y, down), () => vm.is_running(), SYBORG_N8_DEVICE);
    watch_guest();
    await new Promise((resolve, reject) => {
        vm.add_listener("emulator-loaded", resolve);
        vm.add_listener("emulator-error", reject);
    });
    if(start) await vm.run();
    const volume = async letter => (await disks.getFileHandle(id + "-" + letter + ".img")).getFile();
    window.belle = { vm, capture, serial, screen, tap, drag, volume };
    return async keep => {
        controls.dispose();
        await vm.destroy();
        screen.closest(".syborg-phone")?.replaceWith(screen);
        if(!keep && (disk_id || !args.has("reuse")))
            for(const letter of ["c", "e"]) await disks.removeEntry(id + "-" + letter + ".img");
    };
}

try
{
    if(args.has("missing")) Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
    let close = args.has("metrics") ? null : await boot();
    let reload = false, success;
    try
    {
        if(args.has("metrics"))
        {
            const { measure_belle } = await import("./syborg_belle_metrics.js");
            success = await measure_belle({
                screen: () => screen, current_vm: () => vm, serial,
                reset_guest_log() { serial.length = 0; failure = null; },
                boot, setup, power_off: apps_power_off, artifact, log, capture, reference, distance,
                matches_home: apps_home, gesture: drag, key: scan_key, tap, sleep, lab_lifecycle,
                resume: args.get("metrics") === "resume",
            });
        }
        else if(args.get("library") === "network")
        {
            await setup_virtual_sim();
            success = "PASS new N8 enables the virtual SIM and reaches the stock desktop";
        }
        else if(args.has("observe"))
        {
            for(let n = 1; ; n++)
            {
                await sleep(10000);
                if(failure) throw failure;
                const diagnostic = await vm.get_diagnostics();
                log(n * 10 + "s " + JSON.stringify(diagnostic.syborg_graphics));
                await capture("current");
                await artifact("serial.txt", serial.join("\n"));
            }
        }
        else if(apps)
        {
            if(library && apps.suspended_frames)
            {
                await check_library_resume();
                window.sessionStorage.removeItem(apps_key);
                window.sessionStorage.removeItem("n8-s5-library-id");
                window.sessionStorage.removeItem("n8-s5-other-id");
                success = "PASS release wizard, isolated N8 disks, stock desktop and Notes lifecycle, active library suspend and resume";
            }
            else if(apps.saved)
            {
                await second_apps_boot();
                if(library)
                {
                    await suspend_library_desktop();
                    reload = true;
                }
                else
                {
                    window.sessionStorage.removeItem(apps_key);
                    success = "PASS Belle cancelled, installed, saved, cold reopened, upgraded and uninstalled Notes";
                }
            }
            else if(apps.prepared)
            {
                await first_apps_boot();
                reload = true;
            }
            else
            {
                await prepare_apps_boot();
                reload = true;
            }
        }
        else if(args.has("gles"))
        {
            await lab_lifecycle();
            success = "PASS native Belle GLES 1.1 and 2.0 pixels, rotation, exit, reopen and stock composition";
        }
        else if(args.has("snapshot"))
        {
            const state = await save_active_desktop();
            await close(true);
            close = null;
            const wrong_disks = await boot(false, crypto.randomUUID());
            try { await check_snapshot_rejection(state.snapshot, /disk|volume/i); }
            finally { await wrong_disks(false); }
            const response = await fetch(media("manifest.json").url);
            const wrong_manifest = await new Blob([await response.blob(), "\n"]).arrayBuffer();
            const wrong_firmware = await boot(false, undefined, { buffer: wrong_manifest });
            try { await check_snapshot_rejection(state.snapshot, /same Syborg firmware/); }
            finally { await wrong_firmware(true); }
            close = await boot(false);
            await restore_active_desktop(state);
            success = "PASS active Belle desktop restored in a new CPU Worker; touch and composition continued";
        }
        else if(args.has("loss") && window.sessionStorage.getItem("n8-loss-reopen"))
        {
            await match("cold-home-return", [23, 480, 315, 85], 240000);
            screen.ownerDocument.querySelector('[data-key="menu"]').click();
            await match("first-menu", [10, 38, 340, 242]);
            window.sessionStorage.removeItem("n8-loss-reopen");
            success = "PASS WebGPU device loss stopped the VM, flushed both disks and allowed cold reopening to the English desktop";
        }
        else
        {
            await interactive();
            if(args.has("loss"))
            {
                const lost = new Promise(resolve => vm.add_listener("emulator-error", resolve));
                const canvas = screen.querySelector("canvas");
                globalThis.V86GPUHost.acquire(canvas).device.destroy();
                const error = await lost;
                if(!/graphics device lost/.test(error.message) || vm.is_running())
                    throw new Error("The guest did not stop on presenter loss");
                if(args.get("loss") === "same")
                {
                    await close(true);
                    close = null;
                    failure = null;
                    close = await boot();
                    if(screen.querySelector("canvas") !== canvas) throw new Error("The second VM replaced the page canvas");
                    await match("cold-home-return", [23, 480, 315, 85], 240000);
                    screen.ownerDocument.querySelector('[data-key="menu"]').click();
                    await match("first-menu", [10, 38, 340, 242]);
                    success = "PASS cold reopen on the same page after WebGPU device loss";
                }
                else
                {
                    window.sessionStorage.setItem("n8-loss-reopen", "1");
                    reload = true;
                }
            }
            else success = "PASS Belle setup, home swipe, notification overlay, Settings and live clock in CPU Worker";
        }
    }
    catch(error)
    {
        if(apps) window.sessionStorage.removeItem(apps_key);
        if(!args.has("metrics"))
        {
            await artifact("serial.txt", serial.join("\n"));
            await capture("failed");
        }
        throw error;
    }
    finally { await close?.(reload); }
    if(reload) location.reload();
    else result.textContent = success;
}
catch(error)
{
    const expected = args.has("disabled") ? /Enable symbian.webgpu/ : args.has("missing") ? /WebGPU screen compositor/ : null;
    result.textContent = expected?.test(error.message) && !serial.length ? "PASS graphics capability reported before guest execution" :
        "FAIL " + (error.stack || error);
}
