function adapter_info(info)
{
    return { vendor: info.vendor, architecture: info.architecture, device: info.device,
        description: info.description, isFallbackAdapter: info.isFallbackAdapter };
}

// Observe full scanouts submitted to the release compositor. One upload can
// be followed by several compositions (e.g. a screenshot); take the first.
function monitor_scanout(screen)
{
    const proto = globalThis.V86WebGPUCompositor.prototype;
    const put = proto.put_pixels, compose = proto.compose;
    const pending = new WeakMap(), subscriptions = new Set();
    let latest, gpu;
    proto.put_pixels = function(data, stride, rows, sx, sy, sw, sh, dx, dy)
    {
        const before = this.stats.uploads;
        const result = put.apply(this, arguments);
        if(screen().contains(this.canvas) && this.stats.uploads > before && stride === 360 && rows === 640 &&
            sw === 360 && sh === 640 && !(sx || sy || dx || dy))
        {
            const info = this.host?.adapter?.info;
            if(!gpu && info) gpu = adapter_info(info);
            pending.set(this, data);
        }
        return result;
    };
    proto.compose = function()
    {
        const result = compose.apply(this, arguments);
        if(!result || !pending.has(this)) return result;
        latest = { ms: performance.now(), pixels: pending.get(this) };
        pending.delete(this);
        for(const observe of subscriptions) observe(latest);
        return result;
    };
    return {
        latest: () => latest,
        gpu: () => gpu,
        clear: () => { latest = undefined; },
        subscribe(callback) { subscriptions.add(callback); return () => subscriptions.delete(callback); },
        close() { proto.put_pixels = put; proto.compose = compose; },
    };
}

function wait_frame(monitor, description, matches, since, timeout = 120000)
{
    return new Promise((resolve, reject) => {
        let timer;
        const unsubscribe = monitor.subscribe(check);
        function check(frame)
        {
            if(frame.ms < since) return;
            try
            {
                if(!matches(frame.pixels)) return;
            }
            catch(error)
            {
                clearTimeout(timer);
                unsubscribe();
                reject(error);
                return;
            }
            clearTimeout(timer);
            unsubscribe();
            resolve(frame);
        }
        timer = setTimeout(() => { unsubscribe(); reject(new Error("Timed out waiting for " + description)); }, timeout);
        const frame = monitor.latest();
        if(frame) check(frame);
    });
}

// A sparse signature of the moving content. Ignore the clock and unchanged
// screen uploads. The timing itself is captured before classification.
function signature(data, [left, top, right, bottom])
{
    let hash = 2166136261;
    for(let y = top; y < bottom; y += 8)
        for(let x = left; x < right; x += 8)
        {
            const at = 4 * (y * 360 + x);
            hash = Math.imul(hash ^ (data[at] << 16 | data[at + 1] << 8 | data[at + 2]), 16777619);
        }
    return hash >>> 0;
}

function percentile(samples)
{
    if(!samples.length) return null;
    const values = samples.slice().sort((a, b) => a - b);
    return {
        count: values.length,
        median_ms: (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2,
        p95_ms: values[Math.ceil(values.length * 0.95) - 1],
    };
}

const differences = stamps => stamps.slice(1).map((stamp, i) => stamp - stamps[i]);

export async function release_fingerprint(extra_files = [])
{
    const files = [
        "libv86.mjs", "cpu-worker.js", "v86-arm64.wasm", "glbridge/libv86-webgpu.js",
        "syborg-screenplay.mjs", "syborg-screenplay-runtime.mjs", "syborg-screenplay-runtime.wasm", ...extra_files,
    ];
    return Object.fromEntries(await Promise.all(files.map(async name => {
        const response = await fetch("/build/" + name);
        if(!response.ok) throw new Error("Missing published benchmark asset " + name);
        const digest = await crypto.subtle.digest("SHA-256", await response.arrayBuffer());
        return [name, Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("")];
    })));
}

async function deployment_id()
{
    const response = await fetch("/index.html");
    if(!response.ok) throw new Error("The packaged release page is unavailable");
    const document = new window.DOMParser().parseFromString(await response.text(), "text/html");
    const version = document.querySelector("#version")?.textContent.trim();
    if(!/^[0-9a-f]{20}$/.test(version || "")) throw new Error("Expected the published site version");
    return version;
}

export async function benchmark_environment()
{
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    if(!adapter) throw new Error("The benchmark requires a WebGPU adapter");
    const gl = new OffscreenCanvas(1, 1).getContext("webgl2");
    const debug = gl.getExtension("WEBGL_debug_renderer_info");
    const gpu = {
        webgpu: adapter_info(adapter.info),
        webgl2: debug && { vendor: gl.getParameter(debug.UNMASKED_VENDOR_WEBGL),
            renderer: gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) },
    };
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return {
        release_assets: await release_fingerprint(), gpu, user_agent: navigator.userAgent, platform: navigator.platform,
        cross_origin_isolated: window.crossOriginIsolated,
        chrome: await navigator.userAgentData?.getHighEntropyValues(["architecture", "fullVersionList", "platformVersion"]),
    };
}

export async function measure_belle(test)
{
    const {
        screen, current_vm, serial, reset_guest_log, boot, setup, power_off, artifact, log, capture,
        reference, distance, matches_home, gesture, key, tap, sleep, lab_lifecycle,
    } = test;
    const [language, welcome, home, menu, settings] = await Promise.all([
        reference("first-setup", [36, 130, 159, 356]),
        reference("first-welcome", [11, 225, 332, 108]),
        reference("cold-home-return", [23, 480, 315, 85]),
        reference("first-menu", [10, 38, 340, 242]),
        reference("first-settings", [12, 33, 300, 377]),
    ]);
    const at = sample => pixels => distance(pixels, sample) < 32;
    const on_home = pixels => matches_home(pixels) && distance(pixels, home) < 32;
    const on_other_home = pixels => {
        const red = x => pixels[(572 * 360 + x) * 4];
        return red(173) > red(161) + 45 && distance(pixels, home) > 72;
    };
    let deployment = await deployment_id();
    const environment = await benchmark_environment();
    const { release_assets, gpu } = environment;
    const checkpoint_key = "n8-belle-metrics-checkpoint";
    const saved = test.resume ? JSON.parse(window.localStorage.getItem(checkpoint_key) || "null") : null;
    if(test.resume && (!saved || JSON.stringify(saved.environment) !== JSON.stringify(environment)))
        throw new Error("The timing checkpoint requires identical release assets, Chrome, GPU and isolation");
    const checkpoint = saved || {
        configured: "n8-s7-" + crypto.randomUUID(), installed: false, environment,
        results: { ...environment, wizard: [], cold: [] },
    };
    const monitor = monitor_scanout(screen);
    const { configured, results } = checkpoint;
    const save_progress = () => window.localStorage.setItem(checkpoint_key, JSON.stringify(checkpoint));

    async function open(id)
    {
        const current_release = await deployment_id();
        if(current_release !== deployment)
        {
            if(JSON.stringify(await release_fingerprint()) !== JSON.stringify(release_assets))
                throw new Error("Published runtime assets changed during timing");
            deployment = current_release;
        }
        reset_guest_log();
        monitor.clear();
        const preparing = performance.now();
        const close = await boot(false, id);
        const start = performance.now();
        await current_vm().run();
        return { start, prepare_ms: start - preparing, deployment, close };
    }

    async function operate(description, source, target, input, since, timeout = 120000)
    {
        const attempts = [];
        let done = false;
        const destination = wait_frame(monitor, description, target, since, timeout).finally(() => { done = true; });
        const interaction = (async () => {
            while(!done)
            {
                const last = monitor.latest();
                if(last && source(last.pixels))
                {
                    attempts.push(performance.now());
                    await input();
                    await Promise.race([destination, sleep(1900)]);
                }
                else await Promise.race([destination, sleep(60)]);
            }
        })();
        const [frame] = await Promise.all([destination, interaction]);
        if(!attempts.length) throw new Error("No touch or key produced " + description);
        return { attempts, frame_ms: frame.ms };
    }

    async function operate_menu(since)
    {
        const menu_open = await operate("the original menu", on_home, at(menu), () => key(0xB4), since);
        const settings_open = await operate("Settings opens from the menu", at(menu), at(settings),
            () => tap(68, 500), menu_open.frame_ms);
        await operate("the menu returns from Settings", at(settings), at(menu), () => tap(30, 609), settings_open.frame_ms);
        await operate("the original desktop returns from the menu", at(menu), on_home, () => key(0xB4), performance.now());
        return { menu_open, settings_open };
    }

    async function wizard(iteration, complete)
    {
        log("Blank disk wizard " + iteration);
        const { start, prepare_ms, deployment, close } = await open(complete ? configured : "n8-s7-" + crypto.randomUUID());
        try
        {
            const first = await wait_frame(monitor, "language chooser", at(language), start, 310000);
            const first_action = await operate("English accepted in the original wizard", at(language), at(welcome),
                () => tap(85, 190), first.ms);
            await capture("performance-wizard-" + iteration + "-welcome");
            const sample = { iteration, start, prepare_ms, deployment, language_frame_ms: first.ms, first_action };
            if(complete)
            {
                const home_after_setup = wait_frame(monitor, "the configured desktop", on_home, first_action.frame_ms, 500000);
                await setup(true);
                sample.home_frame_ms = (await home_after_setup).ms;
                Object.assign(sample, await operate_menu(sample.home_frame_ms));
                await power_off();
            }
            results.wizard.push(sample);
            await artifact("performance-wizard-" + iteration + "-serial.txt", serial.join("\n"));
            log("Wizard " + iteration + " accepted touch " + Math.round(first_action.frame_ms - start) + " ms after start");
        }
        catch(error)
        {
            await artifact("performance-wizard-failure.txt", serial.join("\n"));
            await capture("performance-wizard-failure");
            throw error;
        }
        finally { await close(complete); }
    }

    async function switch_desktop(trial)
    {
        const scene = [18, 107, 344, 557];
        const next_page = trial % 2 === 0;
        const target = next_page ? on_other_home : on_home;
        const misses = [];
        for(let attempt = 0; attempt < 3; attempt++)
        {
            const input_ms = performance.now();
            const frames = [];
            let previous = signature(monitor.latest().pixels, scene);
            const unsubscribe = monitor.subscribe(frame => {
                const next = signature(frame.pixels, scene);
                if(next === previous) return;
                previous = next;
                frames.push(frame.ms);
            });
            try
            {
                const destination = wait_frame(monitor, "adjacent home screen", target, input_ms, 4500);
                const [frame] = await Promise.all([destination, next_page ? gesture(306, 325, 55, 325) : gesture(55, 325, 306, 325)]);
                return { from: next_page ? 1 : 2, input_ms, first_target_ms: frame.ms,
                    changed_frame_ms: frames.filter(ms => ms <= frame.ms), misses };
            }
            catch(error)
            {
                if(!error.message.startsWith("Timed out waiting for ")) throw error;
                misses.push({ input_ms, until_ms: performance.now(), changed_frame_ms: frames });
                log("Retrying unacknowledged home gesture " + (trial + 1));
            }
            finally { unsubscribe(); }
        }
        throw new Error("Three gestures did not reach home screen " + (next_page ? 2 : 1));
    }

    async function rotate_scene(api)
    {
        const scene = [75, 163, 285, 379], inputs = [], frames = [];
        const log_start = serial.length;
        for(let i = 0; i < 24; i++)
        {
            const before = signature(monitor.latest().pixels, scene);
            const input = performance.now();
            const next = wait_frame(monitor, "new native GLES " + api + " cube rotation",
                pixels => signature(pixels, scene) !== before, input, 12000);
            await tap(218, 610, 32);
            inputs.push(input);
            frames.push((await next).ms);
        }
        const read_turns = () => serial.slice(log_start).filter(line => line.includes("N8 3D ES" + api + " turn "));
        for(let i = 0; i < 10 && read_turns().length < frames.length; i++) await sleep(50);
        const turns = read_turns();
        if(turns.length !== frames.length || turns.some(line => !line.endsWith(" status 0")))
            throw new Error("The native GLES " + api + " app did not acknowledge every measured rotation");
        log("GLES " + api + " measured " + frames.length + " rotated scanouts");
        return { api, input_ms: inputs, changed_frame_ms: frames, native_turns: turns };
    }

    async function cold(iteration)
    {
        log("Configured disk cold boot " + iteration);
        const { start, prepare_ms, deployment, close } = await open(configured);
        try
        {
            const first = await wait_frame(monitor, "configured home screen", on_home, start, 180000);
            const menu = await operate_menu(first.ms);
            const switches = [];
            for(let i = 0; i < 12; i++)
            {
                switches.push(await switch_desktop(i));
                await sleep(500);
            }
            const gles = [];
            await lab_lifecycle(async api => { gles.push(await rotate_scene(api)); }, !checkpoint.installed,
                () => { checkpoint.installed = true; save_progress(); });
            await capture("performance-" + iteration + "-desktop");
            await power_off();
            await artifact("performance-" + iteration + "-serial.txt", serial.join("\n"));
            const sample = { iteration, start, prepare_ms, deployment, home_frame_ms: first.ms, ...menu, switches, gles };
            results.cold.push(sample);
            log("Configured cold boot " + iteration + " click response " + Math.round(menu.settings_open.frame_ms - start) + " ms after start");
        }
        catch(error)
        {
            await artifact("performance-cold-failure.txt", serial.join("\n"));
            await capture("performance-cold-failure");
            throw error;
        }
        finally { await close(true); }
    }

    async function report()
    {
        const since_boot = (entries, get) => entries.map(item => get(item) - item.start);
        const cold = results.cold;
        if(JSON.stringify(monitor.gpu()) !== JSON.stringify(gpu.webgpu))
            throw new Error("The running presenter selected a different WebGPU adapter");
        results.summary = {
            wizard_language: percentile(since_boot(results.wizard, w => w.language_frame_ms)),
            wizard_accepted_input: percentile(since_boot(results.wizard, w => w.first_action.frame_ms)),
            cold_desktop: percentile(since_boot(cold, c => c.home_frame_ms)),
            cold_menu_visible: percentile(since_boot(cold, c => c.menu_open.frame_ms)),
            cold_settings_visible: percentile(since_boot(cold, c => c.settings_open.frame_ms)),
            desktop_swipe_to_target: percentile(cold.flatMap(c => c.switches.map(s => s.first_target_ms - s.input_ms))),
            desktop_swipe_with_retries: percentile(cold.flatMap(c => c.switches.map(s =>
                s.first_target_ms - (s.misses?.[0]?.input_ms ?? s.input_ms)))),
            desktop_frame_interval: percentile(cold.flatMap(c => c.switches.flatMap(s => differences(s.changed_frame_ms)))),
            gles_frame_interval: Object.fromEntries([1, 2].map(api =>
                [api, percentile(cold.flatMap(c => differences(c.gles.find(g => g.api === api).changed_frame_ms)))])),
            gles_input_to_frame: Object.fromEntries([1, 2].map(api =>
                [api, percentile(cold.flatMap(c => {
                    const scene = c.gles.find(g => g.api === api);
                    return scene.changed_frame_ms.map((frame, i) => frame - scene.input_ms[i]);
                }))])),
        };
        save_progress();
        await artifact("performance.json", JSON.stringify(results, null, 2));
    }

    try
    {
        if(!results.wizard.length) { await wizard(1, true); await report(); }
        for(let i = results.cold.length + 1; i <= 3; i++) { await cold(i); await report(); }
        for(let i = results.wizard.length + 1; i <= 3; i++) { await wizard(i, false); await report(); }
    }
    finally { monitor.close(); }
    return "PASS release Belle boot timing, desktop scanouts and native GLES interaction";
}
