# Symbian Syborg release assets

## Nokia 5800

`syborg-5800-components.bin` contains the Syborg replacement binaries, device tree and XIP layout for RM-356 31.0.101. The importer takes the Nokia user-side XIP bytes and ROFS partitions from the user's firmware archive.

The component pack comes from the [pinned qembian source and dependency lock](https://github.com/emgfc/qembian/tree/aae8b5f4ecf4fccacac91b2b93a6a24df586d9bb). The [build instructions](https://github.com/speedyHKjournalist/v64/blob/2ac1033e7618613c3a16ba2b45e7fce734642abc/docs/symbian-syborg-reference.md#build-the-firmware-folder) identify the inputs and explain how to reproduce it with `tools/symbian/syborg.mjs components`. See [qembian's license notice](QEMBIAN-LICENSE.txt) for the applicable licenses and upstream sources.

## Nokia N8 Belle Refresh

`syborg-n8-belle-components.bin` contains the replacement Syborg drivers, device tree and layout for RM-596 111.040.1511 (product 0598998). The import worker obtains the original user-side XIP bytes, ROFS and device configuration from the firmware selected on the user's machine. The N8 pack is 10,337,417 bytes and its SHA-256 is `82787f1244e4639d180db246ef489b48a065d67c972ce23e067d2450a0c52a0e`. The assembly tool checks the digest and compares the reconstructed images with the reference. [Pinned qembian sources](https://github.com/emgfc/qembian/tree/a89bc13385d27e965b2e8e2e38224c916c258944) · [Build and verify the component pack](https://github.com/speedyHKjournalist/v64/blob/5e4790182/docs/symbian-n8-belle-reference.md)

The host ScreenPlay module connects the N8 display stack to WebGL2. Rebuild the checked-in Emscripten 6.0.0 glue and WASM with `make symbian-screenplay SYBORG_QEMBIAN=/path/to/qembian`. The build script checks the qembian and graphics revisions, applies the v86 adaptations and links the resulting module. [Build script and host adapters](https://github.com/speedyHKjournalist/v64/tree/5e4790182/tools/symbian/screenplay) · [Symbian graphics sources](https://github.com/SymbianSource/oss.FCL.sf.os.graphics/tree/ff133bc50e6158bfb08cc093b0f0055321dcde99) · [qembian licensing](QEMBIAN-LICENSE.txt) · [Renderer licenses](SCREENPLAY-LICENSES.txt)

## Packaging

`make app` stages the two component packs, the ScreenPlay loader and its runtime under `build/`. `make pages` verifies the SHA-256 of both packs and both generated renderer files before publishing them at those paths. The release digest covers the loader and the runtime. The Pages loader propagates that version to its JavaScript and WASM requests. For a deliberate runtime update, rebuild the two files together and update the pins in `tools/pages_dist.mjs`.
