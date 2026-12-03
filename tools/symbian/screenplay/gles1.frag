#version 300 es
// SPDX-License-Identifier: GPL-2.0-or-later
precision highp float;
in vec4 frontColor, backColor, t0, t1, eyePosition;
flat in vec4 flatFrontColor, flatBackColor;
uniform sampler2D unit0, unit1;
uniform int mode0, mode1, alphaFunc, fogMode;
uniform bool flatShading;
uniform float alphaRef;
uniform vec3 fogParameters;
uniform vec4 fogColor;
out vec4 fragment;

vec4 combine(vec4 color, vec4 texel, int mode)
{
    if (mode == 2) return texel;
    if (mode == 3) return vec4(min(color.rgb + texel.rgb, 1.0), color.a * texel.a);
    if (mode == 4) return vec4(mix(color.rgb, texel.rgb, texel.a), color.a);
    return color * texel;
}

void main()
{
    vec4 color = gl_FrontFacing ? (flatShading ? flatFrontColor : frontColor) :
        (flatShading ? flatBackColor : backColor);
    if (mode0 != 0) color = combine(color, texture(unit0, t0.xy / t0.w), mode0);
    if (mode1 != 0) color = combine(color, texture(unit1, t1.xy / t1.w), mode1);
    if (fogMode != 0) {
        vec3 eye = eyePosition.w != 0.0 ? eyePosition.xyz / eyePosition.w : eyePosition.xyz;
        float distance = length(eye);
        float densityDistance = fogParameters.x * distance;
        float factor = fogMode == 1 ? (fogParameters.z - distance) / (fogParameters.z - fogParameters.y) :
            exp(fogMode == 2 ? -densityDistance : -densityDistance * densityDistance);
        color.rgb = mix(fogColor.rgb, color.rgb, clamp(factor, 0.0, 1.0));
    }
    float a = floor(color.a * 255.0 + .5);
    float r = floor(alphaRef * 255.0 + .5);
    if (alphaFunc == 0 || (alphaFunc == 1 && a >= r) || (alphaFunc == 2 && a != r) ||
        (alphaFunc == 3 && a > r) || (alphaFunc == 4 && a <= r) || (alphaFunc == 5 && a == r) ||
        (alphaFunc == 6 && a < r)) discard;
    fragment = color;
}
