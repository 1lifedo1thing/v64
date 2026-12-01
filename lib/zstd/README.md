# Zstandard in the v86 core

`zstd.c` is generated from [Zstandard 1.5.7](https://github.com/facebook/zstd/releases/tag/v1.5.7) under the bundled BSD license. It supplies the existing whole-file decoder and the v11 record encoder and decoder. The v11 wrapper uses static contexts, one frame per record, a 1 MiB decoded-size limit, and compression level 1.

To regenerate the amalgamation from the upstream source archive, start in its `build/single_file_libs` directory. Copy `zstd-in.c` to `v86-zstd-in.c`, replace the `#ifndef __EMSCRIPTEN__` block defining `ZSTD_MULTITHREAD` with `#define ZSTD_STRIP_ERROR_STRINGS`, and remove the four `dictBuilder/` includes. Then run the amalgamation script.

```sh
python3 combine.py -r ../../lib -x legacy/zstd_legacy.h -o zstd.c v86-zstd-in.c
```

Keep one newline at the end of the generated file and copy it together with upstream's `LICENSE`. `snapshot.c` and `wasm/` are the v86 wrapper and its freestanding headers. The upstream v1.5.7 codeload archive SHA-256 is `37d7284556b20954e56e1ca85b80226768902e2edabd3b649e9e72c0c9012ee3`.
