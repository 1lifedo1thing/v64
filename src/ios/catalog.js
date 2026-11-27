import { NAND_BYTES } from "../apple/nand_geometry.js";

const A4_A5_IPA = Object.freeze({ slices: Object.freeze([9, 6]), architecture: "ARMv7 or ARMv6",
    unsupported_capabilities: Object.freeze(["arm64", "armv7s", "opengles-3", "metal"]) });

// The verified N90 restore and the N94 firmware inputs for iphone4s-plan.md.
// Users supply the archives and matching keys locally.
export const N90_RESTORE = {
    model: "iPhone3,1", name: "iPhone 4 (GSM)", board: "n90ap", version: "6.1.3", build: "10B329",
    machine: "s5l8930", cpu: "cortex-a8", cores: 1, processor: "Apple A4 (Cortex-A8)",
    file: "iPhone3,1_6.1.3_10B329_Restore.ipsw", size: 938891219, sha1: "f8c53328656f2708e1d2bcb793f12ae46dd4eb23",
    wiki_keys_title: "BrightonMaps_10B329_(iPhone3,1)",
    nand_bytes: NAND_BYTES,
    ipa: A4_A5_IPA,
};

const N94 = { model: "iPhone4,1", name: "iPhone 4s", board: "n94ap",
    machine: "s5l8940", cpu: "cortex-a9", cores: 2, processor: "Apple A5 (2 × Cortex-A9)", ipa: A4_A5_IPA };

export const N94_IOS6_RESTORE = Object.assign({}, N94, {
    version: "6.1.3", build: "10B329", purpose: "iOS 6 lock screen and desktop",
    file: "iPhone4,1_6.1.3_10B329_Restore.ipsw", size: 965016471, system_bytes: 1279774720,
    sha1: "7a62ee60b574301a6aafc48dcc9cccf0894ffb27",
    wiki_keys_title: "BrightonMaps_10B329_(iPhone4,1)",
});

export const N94_IOS9_RESTORE = Object.assign({}, N94, {
    version: "9.3.6", build: "13G37", purpose: "iOS 9 target",
    file: "iPhone4,1_9.3.6_13G37_Restore.ipsw", size: 1613420044, system_bytes: 2113421312,
    sha1: "6ccddbfdf4a0d6747924252d379ad6d52f7d4ea8",
    wiki_keys_title: "Genoa_13G37_(iPhone4,1)",
});

export const IOS_RESTORES = [N90_RESTORE, N94_IOS6_RESTORE, N94_IOS9_RESTORE];

export function ios_creates_nand(profile)
{
    return profile === N90_RESTORE || profile === N94_IOS6_RESTORE;
}

export function ios_restore(model, build)
{
    return IOS_RESTORES.find(profile => profile.model === model && profile.build === build);
}

export function ios_restore_label(profile)
{
    return `${profile.name} · iOS ${profile.version} (${profile.build})`;
}

export function ios_saved_label({ model, build })
{
    const profile = ios_restore(model, build);
    return profile ? ios_restore_label(profile) : `${model} (${build})`;
}
