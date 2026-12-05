// Local regression using the stock package and S0 reference in docs/plan/n8-belle-validation.md.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BELLE_TRANSFER_WINDOW } from "../../src/symbian/syborg_file_transfer.js";
import { syborg_install_rom } from "../../src/symbian/syborg_install_rom.js";
import { enable_syborg_belle_audio_clock } from "../../src/symbian/syborg_belle_audio_clock.js";
import { configure_belle_helix, enable_belle_video_surface } from "../../src/symbian/syborg_belle_video.js";
import { find_rofs_file } from "../../src/symbian/firmware_partitions.js";
import { sha256_hex } from "../../src/image/sha256.js";
import { syborg_firmware_file, SYBORG_N8_PROFILE, SYBORG_PROFILE } from "../../src/symbian/syborg_profile.js";
import { identify_syborg_firmware, verify_syborg_firmware } from "../../src/symbian/syborg_firmware.js";
import { compose_syborg_artifacts, pack_syborg_components } from "../../src/symbian/syborg_compose.js";
import { parse_syborg_manifest, validate_syborg_artifacts } from "../../src/symbian/syborg_import.js";
import { audit_syborg_xip, inspect_syborg_xip } from "../../src/symbian/syborg_xip.js";

const [stock = "build/n8-s0/stock-0598998", reference = "build/n8-s0/reference"] = process.argv.slice(2);
const profile = SYBORG_N8_PROFILE;
const files = profile.firmware_files;
const names = Object.values(files).map(({ name }) => name);
assert.equal(identify_syborg_firmware(names), profile);
assert.throws(() => identify_syborg_firmware(names.filter(name => name !== files.rofs3.name)), /Missing RM-596 rofs3/);
const euro3 = "RM-596_111.040.1511_03.01_Euro_3_79u_prd.rofs2.fpsx";
const euro_names = names.map(name => name === files.rofs2.name ? euro3 : name);
assert.equal(identify_syborg_firmware(euro_names), profile);
assert.throws(() => identify_syborg_firmware([...names, euro3]), /Multiple RM-596 ROFS2/);
assert.throws(() => identify_syborg_firmware(euro_names.map(name => name.replace("1511_03", "1512_03"))), /Unrecognized RM-596 ROFS2/);
assert.throws(() => identify_syborg_firmware([...names, SYBORG_PROFILE.firmware_files.core.name]), /mixes RM-356 and RM-596/);
assert.throws(() => identify_syborg_firmware(names, SYBORG_PROFILE), /expects RM-356 firmware/);
const classic = SYBORG_PROFILE.firmware_files;
const required_classic = [classic.core.name, classic.rofs2.name, classic.rofs3.name];
assert.equal(identify_syborg_firmware(required_classic), SYBORG_PROFILE);
assert.throws(() => identify_syborg_firmware([...required_classic, "RM356_other.uda.fpsx"]), /Wrong RM-356 uda version/);

const inputs = Object.fromEntries(Object.entries(files).map(([role, { name }]) => [role, { name, bytes: readFileSync(join(stock, name)) }]));
assert.throws(() => verify_syborg_firmware({ ...inputs, rofs2: { ...inputs.rofs2, name: euro3 } }, profile), /rofs2 size or SHA-256 mismatch/);
inputs.rofs3.bytes[inputs.rofs3.bytes.length - 1] ^= 1;
assert.throws(() => verify_syborg_firmware(inputs, profile), /RM-596 rofs3 size or SHA-256 mismatch/);
inputs.rofs3.bytes[inputs.rofs3.bytes.length - 1] ^= 1;
const firmware = verify_syborg_firmware(inputs, profile);
assert.deepEqual(firmware.core.page_counts, { raw: 152, bytepair: 4889, erased: 0 });

const source = Object.fromEntries(Object.entries({
    rom: "ROM.img", rofs: "ROM.rofs", devicetree: "syborg.dtb", composition: "hybrid-manifest.txt", c_seed: "C-blank-seed.img",
}).map(([role, name]) => [role, readFileSync(join(reference, name))]));
const components = pack_syborg_components(source, firmware.core, profile);
assert.equal(components.length, 10337417);
assert.equal(sha256_hex(components), "82787f1244e4639d180db246ef489b48a065d67c972ce23e067d2450a0c52a0e");
const rebuilt = await compose_syborg_artifacts(components, firmware);
assert.equal(parse_syborg_manifest(rebuilt.manifest, profile).c_seed, "factory");
assert.equal(sha256_hex(rebuilt.c_seed), profile.c_seeds.factory.sha256);
const blank = await compose_syborg_artifacts(components, { ...firmware, uda: undefined });
assert.equal(parse_syborg_manifest(blank.manifest, profile).c_seed, "blank");
assert.equal(blank.c_seed, undefined);

// A prebuilt manifest must bind its source, its layer record and its actual image to the same variant.
const mismatched = parse_syborg_manifest(blank.manifest);
const language = syborg_firmware_file(profile, "rofs2", euro3);
mismatched.build.firmware.rofs2 = { name: euro3, bytes: language.bytes, sha256: language.sha256 };
const encode_manifest = () => new TextEncoder().encode(JSON.stringify(mismatched));
assert.throws(() => parse_syborg_manifest(encode_manifest()), /unexpected ROFS layer/);
mismatched.rofs_layers[1].sha256 = language.image_sha256;
await assert.rejects(() => validate_syborg_artifacts(encode_manifest(), blank), /firmware SHA-256 for rofs2/);

for(const role of ["rom", "rofs", "devicetree", "composition"])
    assert.ok(source[role].equals(rebuilt[role]), role + " differs from S0");
const info = await validate_syborg_artifacts(blank.manifest, source, profile);
assert.equal(info.layers.length, 3);
const rofs1 = Buffer.from(source.rofs.subarray(info.layers[0].offset, info.layers[0].offset + info.layers[0].size));
const config_file = find_rofs_file(rofs1, "resource/R1_Mobile_4_0_Platform.cfg");
const rules = rofs1.subarray(config_file.offset, config_file.offset + config_file.size);
const original_rules = rules.toString("ascii");
configure_belle_helix(rofs1);
assert.equal(rules.toString("ascii"), original_rules.replaceAll("0x10204C20", "0x10206674"));
assert.equal(original_rules.match(/0x10204C20/g).length, 2);
const with_bridge = syborg_install_rom(source.rom, info.xip, profile.ram_size, profile);
const installed = inspect_syborg_xip(with_bridge, profile);
const inbox = installed.directory.files.get("resource/v86_transfer.bin");
assert.equal(inbox.size, BELLE_TRANSFER_WINDOW);
assert.equal(inbox.address - installed.header.rom_base, with_bridge.length - BELLE_TRANSFER_WINDOW);
enable_syborg_belle_audio_clock(with_bridge, info.xip);
enable_belle_video_surface(with_bridge);
assert.equal(info.xip.directory.files.size, 1730);
assert.equal(audit_syborg_xip(source.rom, info.xip, firmware.core, source.composition, profile).user_files, 1689);
assert.throws(() => parse_syborg_manifest(rebuilt.manifest, SYBORG_PROFILE), /expected the Nokia 5800/);

const corrupt = Buffer.from(source.rom);
const { directory, header } = info.xip;
const config = directory.files.get("private/101f7988/esock_bt.cmi");
const config_offset = config.address - header.rom_base;
const suffix_offset = 40 + profile.firmware_user_base - header.rom_base + config_offset - firmware.core.bytes.length;
assert.ok(components.subarray(suffix_offset, suffix_offset + config.size).every(byte => byte === 0));
corrupt.writeUInt32LE(directory.files.get("sys/bin/ekern.exe").address + 4, config.directory_entry - header.rom_base + 4);
assert.throws(() => inspect_syborg_xip(corrupt, profile), /overlapping ROM ranges/);
assert.throws(() => inspect_syborg_xip(source.rom), /sym94 personality/);

components[0] = 1;
await assert.rejects(() => compose_syborg_artifacts(components, firmware), /Invalid layout for the Nokia N8/);
components[0] = 2;
components[suffix_offset] ^= 1;
await assert.rejects(() => compose_syborg_artifacts(components, firmware), /assembly components differ from the reference/);
console.log("Belle source identification, S0 composition, fingerprints, XIP and mixed-profile checks passed");
