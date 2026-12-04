/* SPDX-License-Identifier: GPL-2.0-or-later */
/* Symbian EUidPixelFormatYUV_422Interleaved stores U,Y0,V,Y1 pairs.
 * Belle's MMF postprocessor supplies studio-range BT.601 samples. */
static uint8_t video_component(int value)
{
    if (value <= 0) return 0;
    return value >= 255 * 256 ? 255 : value >> 8;
}

static void uyvy_to_rgba(const uint8_t *source, uint32_t stride, uint8_t *rgba,
                         uint32_t width, uint32_t height)
{
    for (uint32_t y = 0; y < height; y++) {
        const uint8_t *pair = source + (size_t)y * stride;
        for (uint32_t x = 0; x < width; x += 2, pair += 4) {
            int u = (int)pair[0] - 128, v = (int)pair[2] - 128;
            for (uint32_t i = 0; i < 2 && x + i < width; i++) {
                int luma = 298 * ((int)pair[1 + i * 2] - 16) + 128;
                *rgba++ = video_component(luma + 409 * v);
                *rgba++ = video_component(luma - 100 * u - 208 * v);
                *rgba++ = video_component(luma + 516 * u);
                *rgba++ = 255;
            }
        }
    }
}
