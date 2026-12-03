// In the Belle observe page, leave the Audio Lab icon visible in app search.
// Call verify_belle_audio(window.belle, x, y) to launch the native probe.
const TONE_HZ = 997;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function save_audio_evidence(files, playback_error)
{
    try
    {
        await Promise.all(Object.entries(files).map(async ([name, body]) => {
            const response = await fetch("/__artifact?name=" + name, { method: "POST", body });
            if(!response.ok) throw new Error("Could not save " + name + ": HTTP " + response.status);
        }));
    }
    catch(error)
    {
        if(!playback_error) throw error;
        throw new AggregateError([playback_error, error], playback_error.message + " (saving evidence also failed)");
    }
    if(playback_error) throw playback_error;
}

export async function verify_belle_audio({ vm, tap, capture, serial }, x, y)
{
    // The stereo mix keeps its existing connection to the destination.
    const { audio_context: context, mixer } = vm.speaker_adapter;
    const output = mixer.node_merger;
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0;
    output.connect(analyser);
    const wave = new Float32Array(analyser.fftSize);
    const spectrum = new Float32Array(analyser.frequencyBinCount);
    const bin_hz = context.sampleRate / analyser.fftSize;
    const started = performance.now();
    const events = [], samples = [], counts = {};
    const report = { fixture: "E:\\Transfer\\S6wave.wav", expected_hz: TONE_HZ, sample_rate: context.sampleRate,
        fft_size: analyser.fftSize, events, samples, counts };
    let cursor = serial.length;

    function sample()
    {
        const ms = Math.round(performance.now() - started);
        for(; cursor < serial.length; cursor++)
            if(serial[cursor].startsWith("BELLEAUDIO: ")) events.push({ ms, line: serial[cursor] });
        analyser.getFloatTimeDomainData(wave);
        analyser.getFloatFrequencyData(spectrum);
        let sum = 0, peak = 1;
        for(const value of wave) sum += value * value;
        for(let i = 2; i < spectrum.length; i++)
            if(spectrum[i] > spectrum[peak]) peak = i;
        const rms = Math.sqrt(sum / wave.length);
        samples.push({ ms, running: vm.is_running(), context: context.state,
            audio_seconds: context.currentTime, rms, hz: rms ? peak * bin_hz : 0 });
    }

    function event(prefix)
    {
        return events.find(({ line }) => line.startsWith("BELLEAUDIO: " + prefix));
    }

    function check_interval(name, first_ms, last_ms, playing)
    {
        const interval = samples.filter(({ ms }) => ms >= first_ms && ms < last_ms);
        if(interval.length < 8 || interval.some(s => s.context !== "running" || !s.running) ||
            interval.at(-1).audio_seconds <= interval[0].audio_seconds)
            throw new Error(name + " did not sample a running VM and audio context");
        const tone = interval.filter(({ rms, hz }) => rms >= 0.02 && Math.abs(hz - TONE_HZ) <= bin_hz);
        const max_rms = Math.max(...interval.map(s => s.rms));
        counts[name] = { windows: interval.length, tone_windows: tone.length, max_rms };
        if(playing ? tone.length < interval.length * 0.8 : max_rms > 0.001)
            throw new Error(name + (playing ? " did not sustain the tone" : " was not silent"));
    }

    let playback_error;
    try
    {
        await capture("audio-native-icon");
        while(performance.now() - started < 1100) { sample(); await sleep(100); }
        const launch = performance.now() - started;
        await tap(x, y);
        while(performance.now() - started < launch + 25000)
        {
            sample();
            const stopped = event("stop ");
            if(stopped && samples.at(-1).ms > stopped.ms + 1600) break;
            await sleep(100);
        }
        const init = event("init=0 duration=30000ms"), play = event("play"), paused = event("pause=0 "),
            resumed = event("resume "), stopped = event("stop ");
        if(!init || !play || !paused || !resumed || !stopped || !(init.ms <= play.ms && play.ms < paused.ms &&
            paused.ms < resumed.ms && resumed.ms < stopped.ms)) throw new Error("The native MMF sequence did not finish");
        check_interval("before", 0, launch, false);
        check_interval("playing", play.ms + 800, paused.ms - 200, true);
        check_interval("paused", paused.ms + 500, resumed.ms - 200, false);
        check_interval("resumed", resumed.ms + 800, stopped.ms - 200, true);
        check_interval("stopped", stopped.ms + 600, Infinity, false);
        report.pass = true;
    }
    catch(error)
    {
        report.pass = false;
        report.error = error.message;
        playback_error = error;
    }
    finally
    {
        output.disconnect(analyser);
    }
    await save_audio_evidence({ "audio-destination.json": JSON.stringify(report, null, 2) }, playback_error);
    return report;
}
