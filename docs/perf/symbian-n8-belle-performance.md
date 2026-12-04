# Nokia N8 Belle Refresh performance

## First Power on from the VM library

On a fresh factory N8, the wallpaper, phone controls and Social widget can
appear while the clock and shortcuts still show loading rings. The test starts
its timer when it clicks **Power on**. It records the desktop as ready once
the first home screen shows the flip clock, the Social widget and all four
shortcut icons (Contacts, Web, Store and Maps). It then taps **Web** and
checks that Belle launches its browser.

| Build | Language restart prompt | Home controls visible | All widgets and shortcuts visible | Web launched |
| --- | ---: | ---: | ---: | ---: |
| Released build | 97.8 s | 209.8 s | 315.3 s | 323.7 s |
| Updated build, first run | 80.8 s | 191.6 s | 297.9 s | 306.4 s |
| Updated build, second run | 78.8 s | 194.8 s | 271.0 s | 271.9 s |

Each measurement used a fresh Chrome profile on the same Apple M1 Pro with
Chrome 158.0.8127.108 in the foreground. The test served the release assets
locally and verified the hash of the live site's ARM WebAssembly core in each run.
Each run imported RM-596 `111.040.1511` with the factory C: drive and a new
8 GiB E: drive. The timer includes the automatic restart after selecting
English. The test skipped account sign-in, data transfer and email setup as
soon as the prompts appeared. Firmware import precedes the timed interval.

The updated build reached the home controls 15–18 seconds earlier. The clock
and shortcuts took another 76–106 seconds to finish appearing. The virtual SIM
recorded zero packets sent or received up to that point in all three runs.

New factory imports start with an empty FAT32 E: drive. Belle mounts it and
creates its directories on first boot, saving the time spent formatting the
drive. The CPU worker groups serial bytes into messages and can run several
ready CPU slices per browser task. It checks device timers between slices.

To repeat this measurement after preparing the firmware fixtures and running
`make pages`, run the following command from the repository root. The runner
creates a temporary Chrome profile. It saves timestamps in `first-power-on.json`,
the served asset hashes in `first-power-on-assets.json` and the finished home
screen in `factory-home.png`. When Belle draws the Social widget before the clock
or shortcuts, the test also saves `widgets-loading.png`.

```sh
TEST_ARTIFACT_DIR=build/n8-first-boot/run BROWSER_RELEASE_ROOT=build/pages \
  BROWSER_FIXTURE_ROOTS=build/n8-s0,build/n8-s1 BROWSER_FOCUS=1 TIMEOUT_MS=1000000 \
  node tests/app/browser_runner.mjs tests/symbian/syborg_belle_browser.html library=network capture=1 webgpu=1
```

## Blank disks and cold boots after setup

On an Apple M1 Pro, a Nokia N8 that had already been set up reached the home
screen in **68.492 seconds** and opened **Settings** in **71.142 seconds**
(medians across three cold boots). Starting with blank disks took longer.
The language screen appeared after a median of **94.620 seconds**. The one run
that completed the entire setup reached the home screen in **232.241 seconds**.

The following times are in seconds from the start of CPU execution. The first run with
blank disks went through the region, date and time prompts and the phone's
automatic restart. It opened Settings at 235.407 seconds. The other two runs
ended when the phone acknowledged the tap on **English**.

| Blank-disk boot | Language screen visible (s) | English selection acknowledged (s) |
| --- | ---: | ---: |
| 1 | 95.013 | 95.530 |
| 2 | 91.784 | 92.502 |
| 3 | 94.620 | 95.236 |
| Median | 94.620 | 95.236 |
| P95 | 95.013 | 95.530 |

On each cold boot after setup, the test opened the app menu and tapped
**Settings**. The last column shows when the phone displayed the Settings page,
confirming that it had responded to the tap.

| Cold boot after setup | Home screen visible (s) | Menu visible (s) | Settings tapped (s) | Settings page visible (s) |
| --- | ---: | ---: | ---: | ---: |
| 1 | 87.447 | 88.513 | 88.514 | 90.346 |
| 2 | 68.492 | 69.307 | 69.309 | 71.142 |
| 3 | 64.988 | 65.904 | 65.905 | 68.071 |
| Median | 68.492 | 69.307 | 69.309 | 71.142 |
| P95 | 87.447 | 88.513 | 88.514 | 90.346 |

## Swiping and 3D graphics

Each of the three runs switched home screens 12 times. In the native **3D Lab**
app, each run also rotated a cube 24 times with OpenGL ES (GLES) 1.1 and
24 times with GLES 2.0. The table combines samples from all three runs.

| Interaction | Samples | Median (ms) | P95 (ms) |
| --- | ---: | ---: | ---: |
| Successful swipe to the target home screen | 36 | 636.48 | 1066.21 |
| First swipe attempt to the target home screen, including retries | 36 | 636.48 | 5348.63 |
| Time between changed frames during a home screen swipe | 410 | 32.28 | 98.91 |
| GLES 1.1 time between frames showing successive rotations | 69 | 34.38 | 84.27 |
| GLES 1.1 tap to visible cube rotation | 72 | 34.11 | 116.67 |
| GLES 2.0 time between frames showing successive rotations | 69 | 33.36 | 65.34 |
| GLES 2.0 tap to visible cube rotation | 72 | 33.31 | 79.35 |

In runs 2 and 3, two swipes per run failed to change pages. The test waited
4.5 seconds before retrying each missed swipe. That wait accounts for the
higher P95 when timing starts at the first attempt.

The frame intervals below are broken down by run. Each cell lists the sample
count, median in milliseconds and P95 in milliseconds, in that order.

| Cold boot after setup | Home screen swipes | GLES 1.1 rotations | GLES 2.0 rotations |
| --- | ---: | ---: | ---: |
| 1 | 160 / 24.67 / 82.33 | 23 / 50.00 / 148.36 | 23 / 50.00 / 105.53 |
| 2 | 124 / 32.28 / 118.30 | 23 / 33.32 / 35.18 | 23 / 33.34 / 35.04 |
| 3 | 126 / 33.00 / 84.80 | 23 / 49.06 / 83.32 | 23 / 33.35 / 34.93 |

The test installed 3D Lab through the phone's built-in installer. In every
run, the texture and depth checks returned `e62814 0ad21e 143cf0 e6d214 7d3282 143cf0`.
Each run closed and reopened
the app, then returned to the home screen and confirmed that it drew new frames.

## Test environment

- **Phone.** Nokia N8 (RM-596), Belle Refresh `111.040.1511`, product code
  `0598998`. The test used local firmware and matched the phone's screens
  against reference screenshots from QEMU.
- **Host.** Apple M1 Pro with a 14-core GPU, macOS 27.2.1 (26B131) and
  Chrome 158.0.8127.89 in headless mode with the test page focused. Chrome
  reported ANGLE's Metal renderer on Apple M1 Pro. WebGPU reported Apple
  `metal-3` with `isFallbackAdapter` set to `false`.
- **Release.** The test loaded the CPU worker, ARM WebAssembly module,
  ScreenPlay and WebGPU renderer from `build/pages`. The test server used the
  release site's COOP/COEP headers and `crossOriginIsolated` was `true`.
  Measurements began on build `9e766cc3b05a2a9889c5`. The final site build
  was `a83f8472930340c3e85e` after license and README updates. All seven
  browser runtime assets had matching SHA-256 hashes across the two builds.

## How the measurements were taken

- **Boot.** Timing started immediately before `vm.run()`. The test recorded
  firmware loading, worker initialization and browser disk preparation
  separately. First boots used a blank 256 MiB C: drive and an 8 GiB E: drive.
  The full setup time includes automated input and the phone's restart.
  Configured cold boots reused both disks and started a new CPU worker. The
  phone shut down normally before runs 1 and 3. An earlier attempt at run 2
  missed a swipe partway through, so the test stopped that worker and repeated
  the whole run. The browser process and its release asset cache could be reused.
- **Frames.** After each 360 × 640 screen upload, the test recorded the first
  successful submission to the release compositor. It counted a frame only
  when pixels in the measured region changed. This filters out duplicate
  submissions from polling, screenshots and static screens. Timestamps mark
  the browser queuing work for the GPU. GPU completion, display scanout and
  physical screen refresh happen later.
- **Swipes.** The test alternated left and right. It timed each gesture from
  touch injection until the target page appeared, recording missed attempts
  separately. Frame intervals use consecutive changed frames within a single
  swipe. The pause between actions was 260 ms, increasing to 500 ms from the
  repeated second run onward. These pauses fell outside the sampling window.
- **Cube rotations.** Each touch lasted 32 ms and rotated the cube one step.
  The test released the touch and waited for the corresponding frame before
  starting the next rotation. The phone's serial log confirmed each step.
  The intervals include input handling, rendering, transfer between workers
  and browser presentation. The tap-to-rotation rows measure the response to
  an individual touch.
- **Statistics.** The median is the middle value of the sorted samples, or
  the average of the two middle values for an even count. P95 is the sample
  at rank `ceil(0.95 × n)`, counting from one. With three boot runs, P95 is
  the slowest observed run.

## Reproduce the blank-disk and graphics benchmarks

Prepare the local firmware and reference screenshots, build the release with
`make pages`, then run the command below from the repository root with a
disposable Chrome profile. See the [firmware and validation notes](../plan/n8-belle-validation.md)
and the [implementation plan](../plan/n8-belle-plan.md).

```sh
TEST_ARTIFACT_DIR=build/n8-s7/performance BROWSER_RELEASE_ROOT=build/pages \
  BROWSER_FIXTURE_ROOTS=build/n8-s0,build/n8-s1,build/n8-s7 \
  BROWSER_FOCUS=1 BROWSER_PROFILE=/path/to/disposable/chrome-profile \
  BROWSER_PORT=19198 BROWSER_DEBUG_PORT=19398 TIMEOUT_MS=1500000 \
  node tests/app/browser_runner.mjs tests/symbian/syborg_belle_browser.html metrics=1 webgpu=1 capture=1 isolated=1
```

To continue from the last completed run, use `metrics=resume` with the same
Chrome profile and server port. On resume, the test checks the seven runtime
asset hashes, Chrome environment, GPU and cross-origin isolation state.

The December 2, 2026 run saved its results in `build/n8-s7/performance/`.

| File | Contents |
| --- | --- |
| `performance.json` | Raw timestamps and calculated statistics for each trial |
| `verified-statistics.json` | Statistics independently recalculated from the timestamps |
| `performance-*-serial.txt` | Phone boot, installation, rotation and shutdown events |
| `chrome-gpu.json` | Chrome GPU diagnostics |
| `release-sha256.txt` | Hashes of the release assets |
