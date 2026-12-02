import { SYBORG_MACHINE, SYBORG_N8_PROFILE, SYBORG_PROFILE } from "./syborg_profile.js";

// Each listed device has a firmware importer and a machine implementation.
export const SYBORG_DEVICE = {
    profile: SYBORG_PROFILE,
    id: SYBORG_MACHINE, family: "S60v5", name: "Nokia 5800", model: SYBORG_PROFILE.model,
    // RM-356's WSINI hardware layout events, EStdKeyDeviceB/A.
    orientation_keys: { 0: 0xAF, 90: 0xAE },
    // RM-356 keypad_exp.dll, switch.dll and exyin.dll, using Symbian scan codes.
    controls: {
        front: [
            { id: "call", label: "Call", scan: 0xC4 },
            { id: "menu", label: "Menu", scan: 0xB4 },
            { id: "end", label: "End", scan: 0xC5 },
        ],
        side: [
            { id: "volup", label: "Vol +", scan: 0xA2 },
            { id: "voldown", label: "Vol −", scan: 0xA3 },
            { id: "lock", label: "Lock", scan: 0xB3, min_press_ms: 220 },
            { id: "camera-half", label: "Focus", scan: 0xE2 },
            { id: "camera-full", label: "Capture", scan: 0xAB },
        ],
        top: [
            { id: "power", label: "Phone power", scan: 0xA6 },
            { id: "media", label: "Media", scan: 0xF0 },
        ],
    },
};
// RM-596 switch.dll uses the same side-key scan codes as the 5800.
// Its only front key is Menu. Rotation is delivered by the sensor.
export const SYBORG_N8_DEVICE = {
    profile: SYBORG_N8_PROFILE,
    id: SYBORG_N8_PROFILE.id, family: "Belle Refresh", name: "Nokia N8", model: SYBORG_N8_PROFILE.model,
    orientation_keys: null,
    controls: {
        front: SYBORG_DEVICE.controls.front.filter(key => key.id === "menu"),
        side: SYBORG_DEVICE.controls.side,
        top: SYBORG_DEVICE.controls.top.filter(key => key.id === "power"),
    },
};
export const SYMBIAN_DEVICES = [SYBORG_DEVICE, SYBORG_N8_DEVICE];
export const syborg_device = id => SYMBIAN_DEVICES.find(device => device.id === id);
export const SYBORG_MEDIA = { manifest: "Manifest", rom: "System ROM", rofs: "Read-only file system", devicetree: "Device tree", phone: "Phone memory (C:)" };
export const SYBORG_N8_MEDIA = { ...SYBORG_MEDIA, mass: "Mass memory (E:)" };
