#version 300 es
// SPDX-License-Identifier: GPL-2.0-or-later
precision highp float;
layout(location = 0) in vec4 position;
layout(location = 1) in vec4 vertexColor;
layout(location = 2) in vec4 uv0;
layout(location = 3) in vec4 uv1;
layout(location = 4) in vec3 normal;
layout(location = 5) in vec3 matrixIndex;
layout(location = 6) in vec3 matrixWeight;

uniform mat4 projection, modelview, textureMatrix0, textureMatrix1;
uniform mat4 palette[32];
uniform int paletteUnits;
uniform bool lighting, twoSided, trackColor, normalizeNormal;
uniform int enabledLights;
uniform vec4 sceneAmbient, materialAmbient, materialDiffuse, materialSpecular, materialEmission;
uniform float shininess;
uniform vec4 lightAmbient[8], lightDiffuse[8], lightSpecular[8], lightPosition[8];
uniform vec4 lightSpot[8], lightAttenuation[8];

out vec4 frontColor, backColor, t0, t1, eyePosition;
flat out vec4 flatFrontColor, flatBackColor;

vec3 unitVector(vec3 v)
{
    float len = length(v);
    return len > 0.0 ? v / len : vec3(0.0);
}

vec4 lightVertex(vec3 normalEye, vec3 eye)
{
    vec4 ambient = trackColor ? vertexColor : materialAmbient;
    vec4 diffuse = trackColor ? vertexColor : materialDiffuse;
    vec3 color = materialEmission.rgb + ambient.rgb * sceneAmbient.rgb;
    for (int i = 0; i < 8; ++i) {
        if ((enabledLights & (1 << i)) == 0) continue;
        bool positional = lightPosition[i].w != 0.0;
        vec3 delta = positional ? lightPosition[i].xyz / lightPosition[i].w - eye : lightPosition[i].xyz;
        vec3 direction = unitVector(delta);
        float attenuation = 1.0;
        if (positional) {
            float d = length(delta);
            attenuation = 1.0 / max(dot(lightAttenuation[i].xyz, vec3(1.0, d, d * d)), 1e-12);
        }
        if (lightSpot[i].w != 180.0) {
            float spot = dot(unitVector(lightSpot[i].xyz), -direction);
            if (spot < cos(radians(lightSpot[i].w))) continue;
            float exponent = lightAttenuation[i].w;
            attenuation *= exponent == 0.0 ? 1.0 : pow(max(spot, 0.0), exponent);
        }
        float lambert = max(dot(normalEye, direction), 0.0);
        float highlight = 0.0;
        if (lambert > 0.0) {
            vec3 halfway = unitVector(direction + vec3(0.0, 0.0, 1.0));
            highlight = shininess == 0.0 ? 1.0 : pow(max(dot(normalEye, halfway), 0.0), shininess);
        }
        color += attenuation * (ambient.rgb * lightAmbient[i].rgb +
            lambert * diffuse.rgb * lightDiffuse[i].rgb + highlight * materialSpecular.rgb * lightSpecular[i].rgb);
    }
    return clamp(vec4(color, diffuse.a), 0.0, 1.0);
}

void main()
{
    mat4 transform = modelview;
    if (paletteUnits > 0) {
        transform = mat4(0.0);
        for (int i = 0; i < paletteUnits; ++i) {
            int index = int(matrixIndex[i]);
            if (index < 32 && matrixWeight[i] != 0.0) transform += matrixWeight[i] * palette[index];
        }
    }
    eyePosition = transform * position;
    gl_Position = projection * eyePosition;
    gl_PointSize = 1.0;
    frontColor = clamp(vertexColor, 0.0, 1.0);
    backColor = frontColor;
    if (lighting) {
        vec3 normalEye = transpose(inverse(mat3(transform))) * normal;
        if (normalizeNormal) normalEye = unitVector(normalEye);
        vec3 eye = eyePosition.w != 0.0 ? eyePosition.xyz / eyePosition.w : eyePosition.xyz;
        frontColor = lightVertex(normalEye, eye);
        backColor = twoSided ? lightVertex(-normalEye, eye) : frontColor;
    }
    flatFrontColor = frontColor;
    flatBackColor = backColor;
    t0 = textureMatrix0 * uv0;
    t1 = textureMatrix1 * uv1;
}
