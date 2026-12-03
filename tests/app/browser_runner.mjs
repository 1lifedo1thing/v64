#!/usr/bin/env node
// The VM manager's pages in headless Chrome (docs/plan/vm-manager-plan.md): a
// static server for the repository (no caching), a page that reports its
// result in an element #result starting with PASS or FAIL (the server adds
// the script that sends it here), and Chrome with a profile of its own.
// With service=1, a disk service (tools/disk-service.mjs, --allow-create)
// on a directory of its own (with dos.img, a copy of images/msdos622.img),
// for this page's origin: its URL is the page's query argument
// service=<url>; GET /__service_files lists its files, GET
// /__service_file?name=&contains= says whether one has a text and a writer,
// POST /__service_down and /__service_up take the service away and back.
// With isolated=1, the pages cross-origin isolated (COOP/COEP, as the site's
// _headers): the cores in host threads (vCPU workers). With autoplay=1, audio
// plays without a user's gesture (pages that measure their output).
//   node tests/app/browser_runner.mjs <page> [query arguments...]
//   node tests/app/browser_runner.mjs tests/app/store_test.html
// Needs Chrome (CHROME); TIMEOUT_MS (default 300000); BROWSER_DEBUG_PORT (DevTools).
// BROWSER_RELEASE_ROOT serves the isolated Pages build. BROWSER_FIXTURE_ROOTS is
// a comma-separated list of private build directories used by the test harness.
// BROWSER_MANUAL=1 prints a URL for an already-running local browser.
// BROWSER_PROFILE keeps a caller-owned disposable profile; BROWSER_PORT
// preserves its origin for checkpoint benchmarks. BROWSER_WASM overrides
// only build/v86-arm64.wasm, without replacing another test's build.
// BROWSER_PARALLEL_WASM and BROWSER_VCPU_WORKER select the matching saved
// parallel core and worker for isolated cold-boot comparisons.
// BROWSER_CPU_WORKER, BROWSER_GLES_PLUGIN and BROWSER_WEBGPU_BUNDLE select saved JS controls for
// performance comparisons without overwriting shared build outputs.
// BROWSER_APP selects the saved VM-manager bundle for configuration comparisons.
// BROWSER_RELEASE_ROOT serves the packaged site with no checkout fallback for
// application requests. BROWSER_FIXTURE_ROOTS is a comma-separated list of
// repository directories containing private test media or local evidence.
// BROWSER_PROCESS_METRICS=1 adds this Chrome's cumulative per-process CPU
// seconds to /__host_metrics (requires BROWSER_DEBUG_PORT). Sample outside
// timed work; these are diagnostic brackets, never an FPS denominator.

import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, execFileSync as exec_file_sync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { create_disk_service } from "../../tools/disk-service.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const release_root = process.env.BROWSER_RELEASE_ROOT && fs.realpathSync(process.env.BROWSER_RELEASE_ROOT);
const fixture_roots = (process.env.BROWSER_FIXTURE_ROOTS || "").split(",").filter(Boolean)
    .map(name => path.resolve(root, name));
// Fixtures have their own directory below the checkout's build/. Reject a
// broad mount that could provide a missing production module from checkout.
for(const dir of fixture_roots)
{
    const relative = path.relative(root, dir);
    if(!relative.startsWith("build" + path.sep) || fs.realpathSync(dir) !== dir ||
        release_root && (dir === release_root || dir.startsWith(release_root + path.sep) ||
            fs.existsSync(path.join(release_root, relative))))
        throw new Error("Expected a private build fixture directory: " + dir);
}
const release_files = new Set();
const page = process.argv[2];
if(!page)
{
    console.error("usage: node tests/app/browser_runner.mjs <page> [query arguments...]");
    process.exit(2);
}
const args = process.argv.slice(3);
const with_service = args.includes("service=1");
const ISOLATION = release_root || args.includes("isolated=1") ? { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" } : {};
const AUTOPLAY = args.includes("autoplay=1");
// (webgpu=1: WebGPU on in headless Chrome, as tests/gles/chrome_renderer.mjs has it, and no throttling of a long run's timers)
const WEBGPU = args.includes("webgpu=1");
let query = args.filter(a => a !== "service=1" && a !== "isolated=1" && a !== "autoplay=1" && a !== "webgpu=1").join("&");
let service, service_dir, service_listeners = null;

const REPORTER = `<script>
    let logged = 0;
    const reporter = new MutationObserver(() => {
        // (the page's #log as it grows: an hour-long part says where it is)
        const log = document.getElementById("log")?.textContent || "";
        if(log.length < logged) logged = 0;
        const added = log.slice(logged).replace(/^\\n/, "");
        logged = log.length;
        if(added) fetch("/__log", { method: "POST", body: "log: " + added });
        const text = document.getElementById("result")?.textContent || "";
        if(!/^(PASS|FAIL)\\b/.test(text)) return;
        reporter.disconnect();
        fetch("/__test_result", { method: "POST", body: JSON.stringify({ status: text.startsWith("PASS") ? "PASS" : "FAIL", details: text }) });
    });
    reporter.observe(document.documentElement, { subtree: true, childList: true, characterData: true });
    addEventListener("error", e => fetch("/__log", { method: "POST", body: "error: " + e.message + " " + e.filename + ":" + e.lineno }));
    addEventListener("unhandledrejection", e => fetch("/__log", { method: "POST", body: "unhandled rejection: " + (e.reason && e.reason.stack || e.reason) }));
</script>`;

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm",
    ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png" };

const profile = process.env.BROWSER_PROFILE ? path.resolve(process.env.BROWSER_PROFILE) :
    fs.mkdtempSync(path.join(os.tmpdir(), "v86-app-browser-"));
if(process.env.BROWSER_PROFILE) fs.mkdirSync(profile, { recursive: true });
let browser, timeout, focus_socket, finished=false;
const focused = process.env.BROWSER_FOCUS === "1";
// A headless window can become hidden after navigation on macOS. Keep a
// protocol session open so rAF-driven presenters behave as a visible page.
async function focus_page(endpoint)
{
    const origin = new URL(endpoint);origin.protocol = "http:";
    let target;
    for(let i=0;i<100&&!target;i++)
    {
        if(finished) return;
        const list=await(await fetch(origin.origin+"/json/list")).json();
        target=list.find(t=>t.type==="page"&&t.url.includes("/"+page));
        if(!target) await new Promise(resolve=>setTimeout(resolve,100));
    }
    if(!target) throw new Error("The acceptance page did not become available for focus emulation");
    if(finished) return;
    focus_socket=new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve,reject)=>{focus_socket.onopen=resolve;focus_socket.onerror=reject;});
    await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(new Error("Focus emulation timed out")),10000);
        focus_socket.onmessage=({data})=>{const result=JSON.parse(data);if(result.id!==1) return;
            clearTimeout(timer);result.error?reject(new Error(result.error.message)):resolve();};
        focus_socket.send(JSON.stringify({id:1,method:"Emulation.setFocusEmulationEnabled",params:{enabled:true}}));
    });
}
// Optional coordination with another test owned by the caller. The page can
// pause only this fixed PID, never choose a process through request input.
const timing_pid = Number(process.env.PAUSE_TEST_PID || 0);
if(timing_pid && (!Number.isInteger(timing_pid) || timing_pid <= 1 || timing_pid === process.pid)) throw new Error("Invalid PAUSE_TEST_PID");
let timing_paused = false;
function timing_pause(paused)
{
    if(!timing_pid || timing_paused === paused) return;
    try {
        // A long matrix can outlive the mutation runner. Do not signal a
        // recycled PID belonging to a different process.
        const command = exec_file_sync("ps", ["-p", String(timing_pid), "-o", "command="], { encoding: "utf8" });
        if(!command.includes("tests/glbridge/mutations.mjs")) { timing_paused = false;return; }
        process.kill(timing_pid, paused ? "SIGSTOP" : "SIGCONT");timing_paused = paused;
    }
    catch(error) { if(error.code !== "ESRCH" && error.status !== 1) throw error;timing_paused = false; }
}
async function timing_quiet()
{
    const started = Date.now();
    while(timing_paused)
    {
        const children = exec_file_sync("ps", ["-axo", "ppid=,stat="], { encoding: "utf8" }).trim().split("\n");
        if(!children.some(line => { const [parent, status] = line.trim().split(/\s+/);return +parent === timing_pid && !status.startsWith("Z"); })) break;
        if(Date.now() - started > 60000) throw new Error("in-flight mutation child did not settle");
        await new Promise(resolve => setTimeout(resolve, 500));
    }
    await new Promise(resolve => setTimeout(resolve, 500));
}

async function chrome_process_metrics()
{
    // SystemInfo.getProcessInfo: cpuTime is cumulative seconds across all
    // threads of each process. Connect only to the caller-owned Chrome.
    // https://github.com/ChromeDevTools/devtools-protocol/blob/master/pdl/domains/SystemInfo.pdl
    const port = Number(process.env.BROWSER_DEBUG_PORT);
    if(!Number.isInteger(port) || port < 1 || port > 65535) throw Error("BROWSER_DEBUG_PORT required for process metrics");
    const version = await (await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(2000) })).json();
    const socket = new WebSocket(version.webSocketDebuggerUrl);
    try
    {
        return await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(Error("Chrome process metrics timed out")), 2000);
            const finish = (error, result) => { clearTimeout(timer);error ? reject(error) : resolve(result); };
            socket.onerror = () => finish(Error("Chrome process metrics socket failed"));
            socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: "SystemInfo.getProcessInfo" }));
            socket.onmessage = ({ data }) => {
                const message = JSON.parse(data);
                if(message.id !== 1) return;
                finish(message.error ? Error(message.error.message) : null,
                    { time: Date.now(), processes: message.result?.processInfo });
            };
        });
    }
    finally { socket.close(); }
}

const server = http.createServer(async (req, res) =>
{
    const address = new URL(req.url, "http://localhost");
    if(address.pathname === "/__host_metrics")
    {
        const disk = fs.statfsSync(root);
        let chrome;
        if(process.env.BROWSER_PROCESS_METRICS === "1")
        {
            try { chrome = await chrome_process_metrics(); }
            catch(error) { chrome = { error: error.message }; }
        }
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ time: Date.now(), platform: os.platform(),
            cpus: os.availableParallelism(), load_average: os.loadavg(),
            memory_total: os.totalmem(), memory_free: os.freemem(), disk_available: disk.bavail * disk.bsize,
            ...(chrome ? { chrome } : {}) }));
        return;
    }
    if(req.method === "POST" && address.pathname === "/__artifact" && process.env.TEST_ARTIFACT_DIR)
    {
        const name=address.searchParams.get("name");
        if(!name || !/^[a-zA-Z0-9_-]+\.(?:png|json|txt)$/.test(name)){res.writeHead(400).end();return;}
        const chunks=[];let size=0;
        req.on("data",b=>{size+=b.length;if(size>16*1024*1024)req.destroy();else chunks.push(b);});
        req.on("end",()=>{
            fs.mkdirSync(process.env.TEST_ARTIFACT_DIR,{recursive:true});
            fs.writeFileSync(path.join(process.env.TEST_ARTIFACT_DIR,name),Buffer.concat(chunks));res.end("OK");
        });
        return;
    }
    if(req.method === "POST" && ["/__timing_begin", "/__timing_end"].includes(address.pathname))
    {
        try
        {
            const paused = address.pathname === "/__timing_begin";timing_pause(paused);
            // Let a child already spawned by the stopped test settle. The
            // benchmark also discards its first 21 frames before measuring.
            if(paused && timing_paused) timing_quiet().then(() => res.end("OK"), error => { timing_pause(false);res.writeHead(500).end(String(error)); });
            else res.end("OK");
        }
        catch(error) { res.writeHead(500).end(String(error)); }
        return;
    }
    if(req.method === "POST" && address.pathname === "/__test_file")
    {
        const name = path.basename(address.searchParams.get("name") || "file");
        const chunks = [];
        req.on("data", data => chunks.push(data));
        req.on("end", () =>
        {
            const directory = path.join(root, "build/browser-test-output");
            fs.mkdirSync(directory, { recursive: true });
            fs.writeFileSync(path.join(directory, name), Buffer.concat(chunks));
            res.end("OK");
        });
        return;
    }
    if(address.pathname === "/__service_file")
    {
        const name = path.basename(address.searchParams.get("name") || "");
        const text = address.searchParams.get("contains") || "";
        const image = service && service.images.get(name);
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ contains: !!text && fs.readFileSync(path.join(service_dir, name)).includes(text),
            writer: !!(image && image.writer && image.writer.expires > Date.now()), session_open: !!(image && image.writer) }));
        return;
    }
    if(req.method === "POST" && (address.pathname === "/__service_down" || address.pathname === "/__service_up"))
    {
        if(address.pathname === "/__service_down")
        {
            service_listeners = service.server.listeners("request");
            service.server.removeAllListeners("request");
            service.server.on("request", request => request.socket.destroy());
        }
        else if(service_listeners)
        {
            service.server.removeAllListeners("request");
            for(const listener of service_listeners) service.server.on("request", listener);
            service_listeners = null;
        }
        res.end("OK");
        return;
    }
    if(address.pathname === "/__service_files")
    {
        const files = service_dir ? fs.readdirSync(service_dir).filter(name => !name.startsWith(".")).map(name => ({ name, size: fs.statSync(path.join(service_dir, name)).size })) : [];
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(files));
        return;
    }
    if(req.method === "POST" && (address.pathname === "/__test_result" || address.pathname === "/__log"))
    {
        let body = "";
        req.on("data", d => { body += d; });
        req.on("end", () =>
        {
            res.end("OK");
            if(address.pathname === "/__log")
            {
                console.log("[page] " + body);
                return;
            }
            const result = JSON.parse(body);
            console.log(result.details);
            finish(result.status === "PASS" ? 0 : 1);
        });
        return;
    }
    const override = address.pathname === "/build/v86_app.js" ? process.env.BROWSER_APP :
        address.pathname === "/build/v86-arm64.wasm" ? process.env.BROWSER_WASM :
        address.pathname === "/build/v86-arm64-parallel.wasm" ? process.env.BROWSER_PARALLEL_WASM :
        address.pathname === "/build/cpu-worker.js" ? process.env.BROWSER_CPU_WORKER :
        address.pathname === "/build/vcpu-worker.js" ? process.env.BROWSER_VCPU_WORKER :
        address.pathname === "/build/v86-gles.js" ? process.env.BROWSER_GLES_PLUGIN :
        address.pathname === "/build/glbridge/libv86-webgpu.js" ? process.env.BROWSER_WEBGPU_BUNDLE : null;
    const relative = decodeURIComponent(address.pathname).replace(/^\/+/, "") || "index.html";
    const checkout_file = path.resolve(root, relative);
    if(!checkout_file.startsWith(root)) { res.writeHead(403).end(); return; }
    let file = override ? path.resolve(override) : checkout_file;
    let boundary;
    if(release_root)
    {
        const referrer = req.headers.referer && new URL(req.headers.referer, "http://localhost").pathname;
        // The acceptance pages import storage inspectors and guest controls
        // from source. Production bundles, workers, firmware packs and WASM
        // must always resolve inside the actual release.
        const test_module = /^(src|lib)\/.+\.m?js$/.test(relative) &&
            /^\/(tests|src|lib)\/.+\.(?:html|m?js)$/.test(referrer || "");
        const fixture = fixture_roots.find(dir => checkout_file.startsWith(dir + path.sep));
        if(!relative.startsWith("tests/") && !fixture && !test_module)
        {
            boundary = release_root;
            file = path.resolve(release_root, relative);
            if(!file.startsWith(release_root + path.sep)) { res.writeHead(403).end(); return; }
            if(!release_files.has(relative))
            {
                release_files.add(relative);
                console.log("[release] " + relative);
            }
        }
        else
        {
            boundary = fixture || path.join(root, relative.split("/")[0]);
            file = checkout_file;
        }
    }
    else if(!file.startsWith(root)) { res.writeHead(403).end(); return; }
    let size;
    try
    {
        if(boundary && !fs.realpathSync(file).startsWith(boundary + path.sep)) { res.writeHead(403).end(); return; }
        const stat = fs.statSync(file);
        size = stat.isFile() ? stat.size : -1;
    }
    catch(e) { size = -1; }
    if(size < 0) { res.writeHead(404).end(); return; }
    const type = TYPES[path.extname(file)] || "application/octet-stream";
    // (Range requests, as web servers answer them: v86 reads images given by URL in parts)
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers["range"] || "");
    if(range && !file.endsWith(".html"))
    {
        const first = +range[1], last = Math.min(range[2] ? +range[2] : size - 1, size - 1);
        if(first >= size || last < first)
        {
            res.writeHead(416, { "Content-Range": "bytes */" + size }).end();
            return;
        }
        const part = Buffer.alloc(last - first + 1);
        const fd = fs.openSync(file, "r");
        try { fs.readSync(fd, part, 0, part.length, first); } finally { fs.closeSync(fd); }
        res.writeHead(206, { "Content-Type": type, "Content-Range": "bytes " + first + "-" + last + "/" + size, "Accept-Ranges": "bytes",
            "Content-Length": part.length, "Cache-Control": "no-store", ...ISOLATION });
        res.end(part);
        return;
    }
    if(!file.endsWith(".html") || boundary && boundary === release_root)
    {
        // Stream release pages unchanged. Only the test documents report results.
        res.writeHead(200, { "Content-Type": type, "Accept-Ranges": "bytes", "Content-Length": size, "Cache-Control": "no-store", ...ISOLATION });
        fs.createReadStream(file).pipe(res);
        return;
    }
    const body = Buffer.concat([fs.readFileSync(file), Buffer.from(REPORTER)]);
    res.writeHead(200, { "Content-Type": type, "Accept-Ranges": "bytes", "Cache-Control": "no-store", ...ISOLATION });
    res.end(body);
});

function finish(code)
{
    if(finished) return;
    finished=true;
    focus_socket?.close();
    timing_pause(false);
    clearTimeout(timeout);
    server.close();
    if(service) service.close();
    process.exitCode = code;
    const remove = () => { if(!process.env.BROWSER_PROFILE) try { fs.rmSync(profile, { recursive: true, force: true }); } catch(e) {} };
    if(browser && browser.exitCode === null && browser.signalCode === null)
    {
        browser.on("exit", remove);
        browser.kill();
    }
    else remove();
}

// (the runner stopped from outside: its Chrome stopped too, not left running the page's machine)
for(const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => { finish(1); process.exit(1); });

server.listen(Number(process.env.BROWSER_PORT || 0), "127.0.0.1", async () =>
{
    const origin = "http://127.0.0.1:" + server.address().port;
    if(with_service)
    {
        service_dir = fs.mkdtempSync(path.join(profile, "service-"));
        fs.copyFileSync(path.join(root, "images/msdos622.img"), path.join(service_dir, "dos.img"));
        service = create_disk_service({ dir: service_dir, origins: [origin], allow_create: true, lease_ms: 5000 });
        await new Promise(resolve => service.server.listen(0, "127.0.0.1", resolve));
        query = [query, "service=" + encodeURIComponent("http://127.0.0.1:" + service.server.address().port + "/")].filter(Boolean).join("&");
    }
    const url = origin + "/" + page + (query ? "?" + query : "");
    console.log(url);
    let stderr = "";
    timeout = setTimeout(() =>
    {
        console.error("FAIL: timed out\n" + stderr);
        finish(1);
    }, +process.env.TIMEOUT_MS || 300000);
    if(process.env.BROWSER_MANUAL === "1") return;
    browser = spawn(process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", [
        "--headless=new", "--no-first-run", "--no-default-browser-check", "--disable-background-networking",
        ...(AUTOPLAY ? ["--autoplay-policy=no-user-gesture-required"] : []),
        ...(WEBGPU ? ["--enable-unsafe-webgpu", "--disable-background-timer-throttling", "--disable-renderer-backgrounding"] : []),
        // (BROWSER_DEBUG_PORT: DevTools on that port, to look at a long part while it runs)
        ...(process.env.BROWSER_DEBUG_PORT || focused ? ["--remote-debugging-port=" + (process.env.BROWSER_DEBUG_PORT || "0")] : []),
        "--user-data-dir=" + profile, url,
    ], { stdio: ["ignore", "ignore", "pipe"] });
    let focusing=false;
    browser.stderr.on("data", d => {
        stderr = (stderr + d).slice(-4000);
        const endpoint=focused&&!focusing&&stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/)?.[1];
        if(endpoint){focusing=true;focus_page(endpoint).catch(error=>{console.error(error);finish(1);});}
    });
    browser.on("error", error => { console.error(error); finish(1); });
    browser.on("close", (code, signal) =>
    {
        if(finished) return;
        console.error("FAIL: Chrome exited before the test result (" + (signal || code) + ")\n" + stderr);
        finish(1);
    });
});
