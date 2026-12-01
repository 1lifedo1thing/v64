// Reusable native-input evidence for a running production iPhone console.
// This records observations; changed pixels alone are never a passing scene.
export async function native_ui_probe(emulator, frame, artifact, config)
{
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
    const events = [], captures = [], screen_states = [];
    const started = performance.now();
    let serial = "", held = false, busy = false, point = [0, 0];
    const diagnostic = async () => {
        const d = await emulator.get_diagnostics(false);
        if(d.clock.mode !== "normal" || d.clock.rate !== 1 || d.clock.paused)
            throw Error("Native UI acceptance requires a running, normal rate-1 clock");
        return d;
    };
    const supported = config.ios?.model === "iPhone4,1" && ["10B329", "13G37"].includes(config.ios.build) ||
        config.ios?.model === "iPhone3,1" && config.ios.build === "10B329";
    if(config.initial_state || config.suspended || !supported)
        throw Error("Expected a cold-booted iPhone 4 or iPhone 4s VM");
    await diagnostic();
    const on_serial = byte => { serial += String.fromCharCode(byte); };
    const on_screen = state => { screen_states.push({ host_ms: performance.now(), state }); };
    emulator.add_listener("serial0-output-byte", on_serial);
    emulator.add_listener("ios-screen-state", on_screen);
    const send = (event, data) => {
        events.push({ host_ms: performance.now(), event, data });
        emulator.bus.send(event, data);
    };
    const position = (x, y) => {
        if(!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 639 || y < 0 || y > 959)
            throw Error("Touch must be inside the 640 by 960 native panel");
        point = [x, y];
        if(held) contact();
    };
    // Use the same contact path as the production touch UI and cold-boot
    // probe. Browser mouse movement must not alter a scripted held finger.
    const contact = () => send("touch", { touches: held ? [[1, ...point]] : [], width: 640, height: 960 });
    const release = () => { if(held) { held = false; contact(); } };
    const exclusive = operation => async (...args) => {
        if(busy) throw Error("A native input action is already running");
        busy = true;
        try { return await operation(...args); }
        finally { release(); busy = false; }
    };
    return {
        button: exclusive(async (name, duration = 120) => {
            if(!["home", "power", "volume-up", "volume-down"].includes(name) ||
                !Number.isFinite(duration) || duration < 50 || duration > 10000)
                throw Error("Invalid native button press");
            send("ios-button", [name, true]);
            try { await sleep(duration); }
            finally { send("ios-button", [name, false]); }
        }),
        tap: exclusive(async (x, y, duration = 150) => {
            if(!Number.isFinite(duration) || duration < 50 || duration > 1000) throw Error("Invalid tap duration");
            position(x, y); held = true; contact();
            await sleep(duration); release();
        }),
        drag: exclusive(async (from_x, from_y, to_x, to_y, duration = 600) => {
            if(!Number.isFinite(duration) || duration < 100 || duration > 10000) throw Error("Invalid drag duration");
            position(from_x, from_y);
            held = true; contact();
            // Let the native driver and its HID consumer observe the initial
            // contact before movement, as in ui-performance.html.
            await sleep(150);
            const begin = performance.now();
            for(;;)
            {
                const t = Math.min(1, (performance.now() - begin) / duration);
                position(from_x + (to_x - from_x) * t, from_y + (to_y - from_y) * t);
                if(t === 1) break;
                await sleep(16);
            }
            // Let the device sample the final motion before the release;
            // both messages in one Worker turn can share a firmware timestamp.
            await sleep(100);
            release();
        }),
        async capture(name)
        {
            if(!/^[a-z0-9-]{1,80}$/.test(name)) throw Error("Invalid capture name");
            const before = await diagnostic(), end = performance.now() + 5000;
            emulator.worker_controller.request_frame(true);
            while(emulator.worker_controller.frame_pending)
            {
                if(performance.now() >= end) throw Error("Native panel repaint timed out");
                await sleep(10);
            }
            // The forced worker frame is already available on the screen
            // adapter. A hidden test tab may never run requestAnimationFrame;
            // its DOM paint is unrelated to these guest framebuffer pixels.
            const image = emulator.screen_make_screenshot(); await image.decode();
            const canvas = frame.contentDocument.createElement("canvas");
            canvas.width = image.width; canvas.height = image.height;
            const ctx = canvas.getContext("2d", { willReadFrequently: true }); ctx.drawImage(image, 0, 0);
            const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
            const hash = await crypto.subtle.digest("SHA-256", pixels);
            const capture = { name, host_ms: performance.now(), width: canvas.width, height: canvas.height,
                sha256_pixels: [...new Uint8Array(hash)].map(v => v.toString(16).padStart(2, "0")).join(""),
                diagnostic: before, input_count: events.length };
            await artifact(name + ".png", await (await fetch(image.src)).blob());
            captures.push(capture);
            await this.save();
            return capture;
        },
        async save()
        {
            await artifact("native-ui.json", JSON.stringify({ config, started_host_ms: started,
                observations_only: true, events, captures, screen_states }, null, 2));
            await artifact("native-ui-serial.txt", serial);
        },
        dispose()
        {
            release();
            emulator.remove_listener("serial0-output-byte", on_serial);
            emulator.remove_listener("ios-screen-state", on_screen);
        },
    };
}
