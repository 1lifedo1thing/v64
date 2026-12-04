// Keep the module, its generated glue and its WASM on the same Pages version.
function asset_url(name)
{
    const asset = new URL(name, import.meta.url);
    asset.search = new URL(import.meta.url).search;
    return asset.href;
}

/** The renderer and guest-memory callbacks run on the CPU Worker. */
export default async function createScreenPlay({ read, write, frame, lost })
{
    if(typeof OffscreenCanvas !== "function") throw new Error("Belle ScreenPlay requires OffscreenCanvas and WebGL2");
    const canvas = new OffscreenCanvas(1, 1);
    let active = true;
    let rgba;
    const { default: createScreenPlayModule } = await import(asset_url("./syborg-screenplay-runtime.mjs"));
    const module = await createScreenPlayModule({
        locateFile: asset_url,
        printErr(message)
        {
            if(/^(syborg-gl: host GLES |syvg: (KHR: fill (kind |with no edges)|reset: ))/.test(message))
                console.debug(message);
            else console.error(message);
        },
        canvas,
        screenplayRead: read,
        screenplayWrite: write,
        screenplayFrame(width, height, bgra)
        {
            if(!active) return;
            if(rgba?.length !== bgra.length) rgba = new Uint8ClampedArray(bgra.length);
            for(let i = 0; i < bgra.length; i += 4)
            {
                rgba[i] = bgra[i + 2];
                rgba[i + 1] = bgra[i + 1];
                rgba[i + 2] = bgra[i];
                rgba[i + 3] = 255;
            }
            frame(width, height, rgba);
        },
    });
    if(!module._screenplay_init())
    {
        module._screenplay_destroy();
        throw new Error("Belle ScreenPlay requires WebGL2 and working OpenVG shader programs");
    }
    const on_loss = () => {
        if(!active) return;
        active = false;
        lost?.();
    };
    canvas.addEventListener("webglcontextlost", on_loss);
    return {
        available: () => active,
        read: (offset, user, ttbr0) => active ? module._screenplay_read(offset, +user, ttbr0) >>> 0 : 0,
        write: (offset, value, user, ttbr0) => { if(active) module._screenplay_write(offset, value, +user, ttbr0); },
        reset: () => { if(active) module._screenplay_reset(); },
        destroy()
        {
            active = false;
            canvas.removeEventListener("webglcontextlost", on_loss);
            module._screenplay_destroy();
            rgba = null;
        },
    };
}
