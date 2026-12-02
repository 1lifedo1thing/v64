import { V86 } from "../../build/libv86.mjs";
import { syborg_controls } from "../../src/app/ui/syborg_controls.js";
import { SYBORG_N8_DEVICE } from "../../src/symbian/catalog.js";

const screen = document.querySelector("#screen");
const result = document.querySelector("#result");
const args = new URLSearchParams(location.search);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const log = message => document.querySelector("#log").append(message + "\n");
const media = name => ({ url: new URL("/build/n8-s1/assembled/" + name, location.href).href });
const serial = [];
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
async function capture(name)
{
    if(!args.has("capture")) return;
    const image = await shot();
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
    screen.dispatchEvent(new PointerEvent(type, { pointerId: 1, pointerType: "touch", button: 0,
        isPrimary: true, buttons: type === "pointerup" ? 0 : 1, bubbles: true, cancelable: true,
        clientX: r.left + (x + 0.5) * r.width / 360, clientY: r.top + (y + 0.5) * r.height / 640 }));
}
async function tap(x, y)
{
    pointer("pointerdown", x, y);
    await sleep(110);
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
async function interactive()
{
    const home = [23, 480, 315, 85];
    const menu = [10, 38, 340, 242];
    await match("first-setup", [36, 130, 159, 356], 300000);
    await advance("first-setup", () => tap(85, 190), "first-welcome", [11, 225, 332, 108]);
    await advance("first-welcome", () => tap(90, 399), "first-home-or-region", [18, 177, 194, 229], 300000);
    await advance("first-home-or-region", () => tap(90, 190), "first-date-time", [15, 173, 51, 35]);
    await advance("first-date-time", () => tap(85, 385), "first-time-entry", [15, 173, 51, 35]);
    await advance("first-time-entry", () => tap(85, 385), "cold-home-return", home, 120000);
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
    const menu_button = document.querySelector('[data-key="menu"]');
    menu_button.click();
    await match("first-menu", menu);
    await tap(68, 500);
    await match("first-settings", [12, 33, 300, 377]);
    await tap(30, 609);
    await match("first-menu", menu);
    menu_button.click();
    await match("cold-home-return", home);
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
async function boot()
{
    let disks = await navigator.storage.getDirectory();
    for(const name of ["v86", "disks"]) disks = await disks.getDirectoryHandle(name, { create: true });
    const id = args.has("reuse") ? "n8-screenplay-test" : args.has("loss") ? "n8-screenplay-loss" : crypto.randomUUID();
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
        screen: { container: screen }, graphics_adapter: "none", net_device: { type: "none" },
        autostart: false, disable_keyboard: true, disable_mouse: true,
        symbian: { manifest: media("manifest.json"), rom: media("ROM.img"), rofs: media("ROM.rofs"),
            devicetree: media("syborg.dtb"), nvmemory: volumes[0], nvmemory2: volumes[1], webgpu: !args.has("disabled"), network: false },
    });
    const controls = syborg_controls(screen, (scan, down) => vm.symbian_send_key(scan, down),
        (x, y, down) => vm.symbian_set_touch(x, y, down), () => vm.is_running(), SYBORG_N8_DEVICE);
    let line = "";
    vm.add_listener("serial0-output-byte", byte => {
        if(byte !== 10) { if(byte !== 13) line += String.fromCharCode(byte); return; }
        serial.push(line);
        if(/^(SYBROFS:|System start ok|FAULT:)|DisplayDriver open .* by EwSrv.exe::Wserv|homescreen\.exe::.* sets 101f8766\/43/.test(line)) log(line);
        if(/^FAULT:|^Thread EwSrv\.exe::Wserv Panic/i.test(line)) failure = new Error(line);
        line = "";
    });
    vm.add_listener("emulator-error", error => { failure = error; });
    await new Promise((resolve, reject) => {
        vm.add_listener("emulator-loaded", resolve);
        vm.add_listener("emulator-error", reject);
    });
    await vm.run();
    window.belle = { vm, capture, serial, screen };
    return async keep => {
        controls.dispose();
        await vm.destroy();
        screen.closest(".syborg-phone")?.replaceWith(screen);
        if(!keep && !args.has("reuse"))
            for(const letter of ["c", "e"]) await disks.removeEntry(id + "-" + letter + ".img");
    };
}

try
{
    if(args.has("missing")) Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
    let close = await boot();
    let reload = false, success;
    try
    {
        if(args.has("observe"))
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
        else if(args.has("loss") && sessionStorage.getItem("n8-loss-reopen"))
        {
            await match("cold-home-return", [23, 480, 315, 85], 240000);
            document.querySelector('[data-key="menu"]').click();
            await match("first-menu", [10, 38, 340, 242]);
            sessionStorage.removeItem("n8-loss-reopen");
            success = "PASS WebGPU device loss stopped the VM, flushed both disks and allowed cold reopening to the English desktop";
        }
        else
        {
            await interactive();
            if(args.has("loss"))
            {
                const lost = new Promise(resolve => vm.add_listener("emulator-error", resolve));
                const canvas = screen.querySelector("canvas");
                V86GPUHost.acquire(canvas).device.destroy();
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
                    document.querySelector('[data-key="menu"]').click();
                    await match("first-menu", [10, 38, 340, 242]);
                    success = "PASS cold reopen on the same page after WebGPU device loss";
                }
                else
                {
                    sessionStorage.setItem("n8-loss-reopen", "1");
                    reload = true;
                }
            }
            else success = "PASS Belle setup, home swipe, notification overlay, Settings and live clock in CPU Worker";
        }
    }
    catch(error)
    {
        await artifact("serial.txt", serial.join("\n"));
        await capture("failed");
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
