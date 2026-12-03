// Run from the original Files app with S6tone.mp3 and S6wave.wav in E:\Transfer.
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function verify_belle_music({ vm, tap, capture, serial }, format)
{
    if(format !== "wav" && format !== "mp3") throw new Error("Choose the WAV or MP3 fixture");
    const tone = 997;
    const expected_fixture = format === "wav" ? "S6wave.wav" : "S6tone.mp3";
    const { audio_context: context, mixer } = vm.speaker_adapter;
    const output = mixer.node_merger;
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0;
    output.connect(analyser);

    const wave = new Float32Array(analyser.fftSize);
    const spectrum = new Float32Array(analyser.frequencyBinCount);
    const bin_size = context.sampleRate / analyser.fftSize;
    const screen = new OffscreenCanvas(360, 640).getContext("2d", { willReadFrequently: true });
    const started = performance.now();
    const serial_start = serial.length;
    const report = { file: expected_fixture, tone_hz: tone, sample_rate: context.sampleRate, fft_size: analyser.fftSize, stages: {} };

    async function display()
    {
        const image = vm.screen_make_screenshot();
        await image.decode();
        screen.drawImage(image, 0, 0);
        const [cover] = screen.getImageData(40, 100, 1, 1).data;
        const [control] = screen.getImageData(180, 509, 1, 1).data;
        const progress = screen.getImageData(43, 333, 274, 1).data;
        let length = 0;
        for(let i = 0; i < progress.length; i += 4)
            if(progress[i + 1] > progress[i] + 20 && progress[i + 2] > progress[i + 1] + 18) length = i / 4 + 1;
        return { open: cover > 80, paused: control > 180, progress_px: length };
    }

    async function state(paused)
    {
        for(let attempt = 0; attempt < 30; attempt++)
        {
            const sample = await display();
            if(sample.open && sample.paused === paused) return sample;
            await sleep(250);
        }
        throw new Error("Expected Music player " + (paused ? "play" : "pause") + " button");
    }

    async function sample(name, duration, audible)
    {
        const samples = [];
        const stats = report.stages[name] = { before: await display(), samples };
        const from = performance.now();
        while(performance.now() - from < duration)
        {
            analyser.getFloatTimeDomainData(wave);
            analyser.getFloatFrequencyData(spectrum);
            let sum = 0, peak = 1;
            for(const value of wave) sum += value * value;
            for(let i = 2; i < spectrum.length; i++)
                if(spectrum[i] > spectrum[peak]) peak = i;
            const rms = Math.sqrt(sum / wave.length);
            samples.push({ ms: Math.round(performance.now() - started), running: vm.is_running(),
                context: context.state, audio_s: context.currentTime, rms, hz: rms ? peak * bin_size : 0 });
            await sleep(100);
        }
        stats.after = await display();
        stats.max_rms = Math.max(...samples.map(s => s.rms));
        stats.tone_windows = samples.filter(({ rms, hz }) => rms >= 0.01 && Math.abs(hz - tone) <= bin_size).length;
        await capture(format + "-" + name);
        if(samples.length < 16 || samples.some(s => !s.running || s.context !== "running") ||
            samples.at(-1).audio_s - samples[0].audio_s < duration / 1000 - 0.5)
            throw new Error(name + " did not sample a running VM and audio output");
        const delta = stats.after.progress_px - stats.before.progress_px;
        if(audible && (stats.tone_windows < samples.length * 0.8 || delta < 4))
            throw new Error(name + " lacks continuous tone or advancing native progress");
        if(!audible && (stats.max_rms > 0.001 || Math.abs(delta) > 1))
            throw new Error(name + " is audible or the native progress moved");
    }

    async function finish_wav()
    {
        let furthest = 0;
        const until = performance.now() + 55000;
        while(performance.now() < until)
        {
            const player = await display();
            if(player.open)
            {
                furthest = Math.max(furthest, player.progress_px);
                if(player.paused && furthest > 225)
                {
                    report.end_progress_px = furthest;
                    await sleep(550);
                    await sample("complete", 1800, false);
                    return;
                }
            }
            await sleep(350);
        }
        throw new Error("The original WAV player did not reach the end and stop");
    }

    try
    {
        await tap(105, format === "wav" ? 150 : 100);
        await state(false);
        await sleep(1700);
        await capture(format + "-open");
        await sample("playing", 5300, true);
        await tap(180, 510);
        await state(true);
        await sleep(500);
        await sample("paused", 3000, false);
        await tap(180, 510);
        await state(false);
        await sleep(500);
        await sample("resumed", 5300, true);
        if(format === "wav") await finish_wav();
        report.pass = true;
        return Object.fromEntries(Object.entries(report.stages).map(([phase, { before, after, samples, max_rms, tone_windows }]) =>
            [phase, { progress_px: [before.progress_px, after.progress_px], windows: samples.length, max_rms, tone_windows }]));
    }
    catch(error)
    {
        report.pass = false;
        report.error = error.message;
        throw error;
    }
    finally
    {
        output.disconnect(analyser);
        const measurements = await fetch("/__artifact?name=" + format + "-destination.json", {
            method: "POST", body: JSON.stringify(report, null, 2),
        });
        const trace = await fetch("/__artifact?name=" + format + "-serial.txt", {
            method: "POST", body: serial.slice(serial_start).join("\n"),
        });
        if(!measurements.ok || !trace.ok) throw new Error("Could not save the Music player evidence");
    }
}
