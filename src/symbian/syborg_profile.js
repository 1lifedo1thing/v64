// Pinned Syborg profiles. See the Symbian reference builds in docs/.
import { N8_REGIONAL_FILES } from "./n8_regional_files.js";

export const SYBORG_FORMAT = "v86-symbian-syborg";
export const SYBORG_FORMAT_VERSION = 1;
export const SYBORG_MIB = 1024 * 1024;
export const SYBORG_MACHINE = "symbian-syborg";
export const SYBORG_BOOT_FILES = ["manifest", "rom", "rofs", "devicetree", "nvmemory", "nvmemory2"];
// Available to source-tree diagnostic tests only, never serialized by the library.
export const SYBORG_DIAGNOSTIC = Symbol("Syborg diagnostic ROM");

/** @param {*} value */
export function syborg_wisp_url(value)
{
    if(typeof value !== "string" || !/^wisps?:\/\/[^\s/#?]+[^\s#]*$/.test(value)) return false;
    try
    {
        const url = new URL(value.replace(/^wisp/, "ws"));
        return !!url.hostname && !url.username && !url.password;
    }
    catch(error) { return false; }
}

export const SYBORG_PROFILE = {
    id: "nokia-5800-rm356",
    firmware_version: "31.0.101",
    name: "Nokia 5800 XpressMusic",
    model: "RM-356",
    cpu: "arm1136-r2",
    personality: "sym94",
    personality_id: 3,
    ram_size: 172 * SYBORG_MIB,
    rom_base: 0x80000000,
    rom_address: 0x00010000,
    boot_dtb_address: 0x05600000,
    rofs_address: 0x60000000,
    rofs_window_size: 128 * SYBORG_MIB,
    devicetree_address: 0xC0012000,
    devicetree_sha256: "cbb986294b68586d85d3d2c6dca82e3d3f4f6001a143bd9f8cb4b22618ba8714",
    kernel_data_address: 0xC8000000,
    firmware_user_base: 0x80286DD0,
    firmware_core_sha256: "7e5c51639926d9f9e6ade21f46c1aed4950a56592e669aceb1e4e65548133ea5",
    screen: { width: 360, height: 640 },
    drives: { Z: [9, 10, 11], C: 1, D: 0, E: 2 },
    default_card_size: 1024 * SYBORG_MIB,
    platform_config: "modem.imei=490154203237518;modem.power_off_ms=3000;modem.ind=09ef0506@35>09c0;" +
        "modem.simst=01:01;d_display.panel=1;accelerometer.protocol=pns;exyin.rotate=270;audio.ring_units=16;" +
        "audio.streams=48000/2/24/240,48000/1/24,16000/1/24;audio.lead_pct=25;" +
        "d_display.caps=27;d_display.native=landscape;d_display.pitch=2560;d_display.rows=360",
    qembian_revision: "aae8b5f4ecf4fccacac91b2b93a6a24df586d9bb",
    qembian_sources_lock_sha256: "b9ad89c048115db8c7f844c41d291fa9b904a963946b29919af70b79c57822e2",
};

export const SYBORG_FIRMWARE_FILES = {
    core: {
        name: "RM-356_31.0.101_prd.core.C00",
        bytes: 98474498,
        sha256: "bffaa4b9fb0e727934aa1ffb55ed48f98403f767227f4c746dc27cfe5ea834fb",
    },
    rofs2: {
        name: "RM-356_31.0.101_prd.rofs2.V05",
        bytes: 37036213,
        sha256: "671054fe238ca5634b493f898ad1e415760c5b3b0fdc148c67af61c3fcb23812",
    },
    rofs3: {
        name: "RM-356_31.0.101_C01_prd.rofs3.fpsx",
        bytes: 1287306,
        sha256: "1ce5ca18b5f923b64d10318a52fc61999e338f525d781692ea5611fff7407c1e",
    },
    uda: {
        name: "RM356_31.0.008_020_xxx_U01.uda.fpsx",
        bytes: 90380,
        sha256: "04072dad58a5a01c794955dda3f0cebf24008612c185930290cb0d3c22775ba7",
    },
};

export const SYBORG_ROFS_LAYERS = [
    { role: "rofs1", source: "core", sha256: "2c8627150b67402e6a47efd3adf71c806b73a7744bdc6273db48dab893a34f3e" },
    { role: "rofs2", source: "rofs2", sha256: "8e6b479b4807abda34d6a37be6b512f688e146062897de8ba10f7498938c9885" },
    { role: "rofs3", source: "rofs3", sha256: "972710ad30942bd5ece49e95dea63592059e488ed2b389983a2557c0cf285733" },
];

export const SYBORG_C_SEEDS = {
    blank: {
        name: "C-blank-seed.img",
        bytes: 64 * SYBORG_MIB,
        sha256: "3b6a07d0d404fab4e23b6d34bc6696a6a312dd92821332385e5af7c01c421351",
    },
    factory: {
        name: "C-factory-seed.img",
        bytes: 90316800,
        sha256: "677adef8b0567d754a9f66e4accae829324ebbfe1a15443ba241f55dc794ab4a",
    },
};

export const SYBORG_N8_PROFILE = {
    id: "nokia-n8-rm596-v111",
    firmware_version: "111.040.1511",
    firmware_date: "2012-07-28",
    name: "Nokia N8",
    model: "RM-596",
    cpu: "arm1176",
    personality: "sym101",
    personality_id: 6,
    ram_size: 300 * SYBORG_MIB,
    rom_base: 0x80000000,
    rom_address: 0x00010000,
    boot_dtb_address: 0x08000000,
    rofs_address: 0x60000000,
    rofs_window_size: 256 * SYBORG_MIB,
    devicetree_address: 0xC0012000,
    devicetree_sha256: SYBORG_PROFILE.devicetree_sha256,
    kernel_data_address: 0xC8000000,
    firmware_user_base: 0x8044FBD0,
    firmware_core_sha256: "438c6d04e44dcda74d2f2ab56248ec4e9a69764f1188467c0257e81e8dccd99c",
    screen: { width: 360, height: 640 },
    drives: { Z: [9, 10, 11], C: 1, D: 0, E: 2 },
    default_card_size: 8192 * SYBORG_MIB,
    blank_mass_sha256: "ebfb4ef19ae410f190327b5ebd312711263bc7579970e87d9c1e2d84e06b3c25",
    formatted_mass_sha256: "78e832267fa8660b6636177434b9950e1f61c0e965b8598bf914a7c3bdd729b0",
    platform_config: "modem.imei=490154203237518;modem.power_off_ms=3000;modem.ind=09ef0506@35;modem.simst=01:01;" +
        "d_display.partial=0;aamdaifdriver.ctl_map=0:2,1:5,2:6,3:7,4:8,5:15,6:10,7:11;bootprops.props=2726beef/0=0;" +
        "exyin.rotate=0;medrofs.flash_mb=256;audio.ring_units=16;audio.streams=48000/2/24/240,48000/1/24,16000/1/24;" +
        "audio.lead_pct=25;d_display.caps=27;d_display.native=portrait;d_display.pitch=1440;d_display.rows=640",
    qembian_revision: "a89bc13385d27e965b2e8e2e38224c916c258944",
    qembian_sources_lock_sha256: "93849628aadbc3f974e50c8c5462f6d2283c8605b5cdc3ba19a0a5ba56770d25",
};

export const SYBORG_N8_FIRMWARE_FILES = {
    core: {
        name: "RM-596_111.040.1511_79u_prd.core.fpsx",
        bytes: 131593310,
        sha256: "beb56bfd9ce71f58eccd21377789061fd6b78a14404fe02ac2a78c94f0b9700f",
    },
    // The first entry in each list belongs to the original 0598998 reference build.
    rofs2: N8_REGIONAL_FILES.rofs2[0],
    rofs3: N8_REGIONAL_FILES.rofs3[0],
    uda: N8_REGIONAL_FILES.uda[0],
};

const SYBORG_N8_ROFS_LAYERS = [
    { role: "rofs1", source: "core", sha256: "b2ed22860c12f00c1100bc2a8edb6205f2f44e30fac82c17f7c9c8e2fd1f735f",
        assembled_sha256: "8d09f0d24713f7eb5c3be64a137654e05e7c54f8eb751f1229d5c2d6c76d48dc" },
    { role: "rofs2", source: "rofs2", sha256: SYBORG_N8_FIRMWARE_FILES.rofs2.image_sha256 },
    { role: "rofs3", source: "rofs3", sha256: SYBORG_N8_FIRMWARE_FILES.rofs3.image_sha256 },
];

export const SYBORG_N8_C_SEEDS = {
    blank: {
        name: "C-blank-seed.img",
        bytes: 256 * SYBORG_MIB,
        sha256: "a6d72ac7690f53be6ae46ba88506bd97302a093f7108472bd9efc3cefda06484",
    },
    factory: {
        name: "C-factory-seed.img",
        bytes: 267845632,
        sha256: SYBORG_N8_FIRMWARE_FILES.uda.image_sha256,
    },
};

export const SYBORG_N8_REFERENCE = {
    "rom": { bytes: 37199872, sha256: "91cfcdb65838acbd6725005f102031132299f0b7b7e785a04d4302e3b1c2cd27" },
    "rofs": { bytes: 159612928, sha256: "89ec579140c0aa7cc7102e65fd289cbc6cbd2d7e17590413e1ed0de5d22162cb" },
    "devicetree": { bytes: 2533, sha256: SYBORG_N8_PROFILE.devicetree_sha256 },
    "composition": { bytes: 93344, sha256: "63617882e19dd2c657e000724a0a18396ef57581cd1cd7beef7e07f74e32b1e0" },
};

Object.assign(SYBORG_PROFILE, {
    firmware_files: SYBORG_FIRMWARE_FILES, rofs_layers: SYBORG_ROFS_LAYERS, c_seeds: SYBORG_C_SEEDS,
});
Object.assign(SYBORG_N8_PROFILE, {
    firmware_files: SYBORG_N8_FIRMWARE_FILES, rofs_layers: SYBORG_N8_ROFS_LAYERS, c_seeds: SYBORG_N8_C_SEEDS,
});

export function syborg_firmware_file(profile, role, name)
{
    if(profile === SYBORG_N8_PROFILE && N8_REGIONAL_FILES[role])
        return N8_REGIONAL_FILES[role].find(file => file.name === name);
    const file = profile.firmware_files[role];
    return file && file.name === name ? file : undefined;
}

export function syborg_rofs_layers(profile, files)
{
    return profile.rofs_layers.map(layer => {
        const digest = files[layer.source]?.image_sha256;
        return digest ? { ...layer, sha256: digest } : layer;
    });
}

export function syborg_c_seed(profile, seed, files)
{
    const reference = profile.c_seeds[seed];
    return seed === "factory" && files.uda?.image_sha256 ? { ...reference, sha256: files.uda.image_sha256 } : reference;
}

export function find_syborg_profile(id)
{
    return [SYBORG_PROFILE, SYBORG_N8_PROFILE].find(profile => profile.id === id);
}

export function find_syborg_cpu_profile(cpu)
{
    return [SYBORG_PROFILE, SYBORG_N8_PROFILE].find(profile => profile.cpu === cpu);
}
