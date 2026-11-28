import assert from "node:assert/strict";
import { N94Baseband } from "../../src/apple/n94_baseband.js";
import { N94USBHost } from "../../src/apple/n94_usb_host.js";
import { PDP_ADDRESS, PDP_GATEWAY } from "../../src/apple/cellular_ipv4.js";
import { TEST_ICCID, TEST_IMEI, TEST_IMSI, TEST_SIM_FILES } from "../../src/apple/cellular_sim.js";
import { USB_NAK } from "../../src/usb/usb.js";

const handlers = new Map(), frames = [];
const bus = {
    register(name, handler) { handlers.set(name, handler); },
    send(name, data) { if(name === "net0-send") frames.push(data); },
};
const modem = new N94Baseband(bus, false, () => Date.UTC(1980, 0, 6) + 1375);
const configure = () => modem.request({ type: 0, request: 9, value: 1, index: 0, length: 0 }, null);
configure();
const descriptor = modem.descriptors.device;
assert.deepEqual(descriptor.slice(8, 12), [0xC6, 0x05, 0x01, 0x90]);
const configuration = modem.descriptors.configurations[0];
const endpoints_by_interface = new Map();
let current_interface;
for(let at = 9; at < configuration.length; at += configuration[at])
{
    if(configuration[at + 1] === 4)
    {
        current_interface = [];
        endpoints_by_interface.set(configuration[at + 2], current_interface);
    }
    if(configuration[at + 1] === 5) current_interface.push(configuration[at + 2]);
}
assert.deepEqual([3, 5, 7, 9, 11].map(id => endpoints_by_interface.get(id)), [
    [0x8C, 4, 0x84], [6, 0x86], [8, 0x88], [10, 0x8A], [13, 0x8D],
]);

const dload = 1;
assert.equal(modem.data_out(dload, Uint8Array.of(0x7E, 0x07, 0xC7, 0x00, 0x7E)), 0);
assert.equal(modem.data_in(dload, 512), USB_NAK, "invalid DLOAD frame is ignored");
assert.equal(modem.data_out(dload, Uint8Array.of(0x7E, 0x07, 0xC7, 0x84, 0x7E)), 0);
assert.deepEqual(modem.data_in(dload, 512), Uint8Array.of(0x7E, 0x08, 3, 1, 4, 0, 0, 0, 0, 0x9A, 0x2F, 0x7E));
assert.equal(modem.data_in(dload, 512), USB_NAK);
assert.equal(modem.data_out(dload, Uint8Array.of(0x7E, 0x0C, 0x14, 0x3A, 0x7E)), 0);
assert.deepEqual(modem.data_in(dload, 512), Uint8Array.of(0x7E, 0x0D, 7, 0x50, 0x42, 0x4C, 0x5F, 0x31, 0x2E, 0x30, 0x5C, 0xDD, 0x7E));
assert.equal(modem.data_out(dload, Uint8Array.of(0x7E, 0x14, 0xDD, 0xDE, 0xF0, 0x7E)), 0);
assert.deepEqual(modem.data_in(dload, 512), Uint8Array.of(0x7E, 0x14, 32, 0, 0, 0, 0, 0x02, 0xC5, 0x7E));
assert.equal(modem.data_in(dload, 512), USB_NAK);
console.log("PASS: N94 bootloader reports DLOAD parameters, version and serial over its bulk endpoint");

const write = Uint8Array.from(Buffer.from("7e0f2001200000037d5e7d5d019a3f7e", "hex"));
assert.equal(modem.data_out(dload, write.subarray(0, 9)), 0);
assert.equal(modem.data_in(dload, 512), USB_NAK);
const download_state = modem.get_state();
modem.reset();
modem.set_state(download_state);
assert.equal(modem.data_out(dload, write.subarray(9)), 0);
assert.deepEqual(modem.data_in(dload, 512), Uint8Array.of(0x7E, 2, 0x6A, 0xD3, 0x7E));
assert.deepEqual(modem.dload.get_state()[2], Uint8Array.of(0x7E, 0x7D, 1));
assert.equal(modem.data_out(dload, Uint8Array.of(0x7E, 5, 0x20, 1, 0x20, 0, 0x9F, 0x1F, 0x7E)), 0);
assert.deepEqual(modem.data_in(dload, 512), Uint8Array.of(0x7E, 3, 0, 7, 0x17, 0x5D, 0x7E));
console.log("PASS: N94 validates a fragmented DLOAD write across snapshot restore and rejects an unknown image");

let transaction = 1;
const control = 4, pdp = 5;
function packet(service, client, id, fields = [])
{
    const header = service ? 13 : 12, data = Uint8Array.of(...fields.flatMap(([type, bytes]) => [type, bytes.length, 0, ...bytes]));
    const bytes = new Uint8Array(header + data.length), v = new DataView(bytes.buffer);
    bytes[0] = 1;
    v.setUint16(1, bytes.length - 1, true);
    bytes.set([service, client, 0, transaction++], 4);
    v.setUint16(header - 4, id, true);
    v.setUint16(header - 2, data.length, true);
    bytes.set(data, header);
    return bytes;
}

function query(service, client, id, fields = [], success = true, endpoint = control)
{
    const input = packet(service, client, id, fields);
    assert.equal(modem.data_out(endpoint, input.subarray(0, 8)), 0);
    assert.equal(modem.data_in(endpoint, 512), USB_NAK);
    assert.equal(modem.data_out(endpoint, input.subarray(8)), 0);
    const reply = modem.data_in(endpoint, 512), at = service ? 13 : 12;
    assert.equal(reply[3], 0x80);
    assert.equal(reply[6], service ? 2 : 1);
    assert.equal(reply[7], input[7]);
    assert.deepEqual(Array.from(reply.subarray(at, at + 5)), [2, 4, 0, +!success, 0]);
    assert.equal(modem.data_in(endpoint, 512), USB_NAK);
    const tlvs = new Map();
    for(let i = at; i < reply.length;)
    {
        const length = reply[i + 1] | reply[i + 2] << 8;
        tlvs.set(reply[i], Array.from(reply.subarray(i + 3, i + 3 + length)));
        i += 3 + length;
    }
    return tlvs;
}

query(0, 0, 0x27);
query(0, 0, 0x2A, [[1, [0]]], false);
query(0, 0, 0x2A, [[1, [1, 0, 0, 0]]]);
modem.set_state(modem.get_state());
assert.deepEqual(query(0, 0, 0x2B).get(1), [1, 0, 0, 0]);
query(0, 0, 0x2A, [[1, [0, 0, 0, 0]]]);
assert.deepEqual(query(0, 0, 0x22, [[1, [6]]]).get(1), [6, 1]);
query(6, 1, 0x00);
assert.deepEqual(query(6, 1, 0x20).get(1), [0, 1]);
query(6, 1, 0x21, [[1, [0]]]);
query(6, 1, 0x21, [[1, [1]]], false);
assert.deepEqual(query(0, 0, 0x22, [[1, [2]]]).get(1), [2, 1]);
assert.deepEqual(query(0, 0, 0x22, [[1, [1]]]).get(1), [1, 1]);
assert.deepEqual(query(0, 0, 0x22, [[1, [3]]]).get(1), [3, 1]);
const bsp_client = query(0, 0, 0x22, [[1, [0xE2]]]).get(1)[1];
const chip_identity = Uint8Array.from(query(0xE2, bsp_client, 0xB001).get(1));
assert.equal(chip_identity.length, 8);
const chip_identity_view = new DataView(chip_identity.buffer);
assert.equal(chip_identity_view.getUint32(0, true), 0, "BSP serial agrees with the empty DLOAD fuse");
assert.equal(chip_identity_view.getUint32(4, true), 0x5A00E1, "BSP chip ID is the second word, as read by stock CommCenter");
query(0xE2, bsp_client, 0xB001, [[1, [0]]], false);
assert.equal(modem.status().data_active, false);
query(3, 1, 0x03, [[0x13, [0]]]);
const modem_time = query(2, 1, 0x2F);
assert.deepEqual(modem_time.get(1), [76, 4, 0, 0, 0, 0, 0, 0]);
assert.deepEqual(modem_time.get(0x10), [95, 5, 0, 0, 0, 0, 0, 0]);
assert.deepEqual(query(2, 1, 0x24, [], false).get(2), [1, 0, 16, 0]);
assert.equal(String.fromCharCode(...query(2, 1, 0x25).get(0x11)), TEST_IMEI);
assert.deepEqual(query(2, 1, 0x2B).get(0x11), [3, 3, 10]);
assert.equal(String.fromCharCode(...query(2, 1, 0x3C).get(1)), TEST_ICCID);
assert.equal(String.fromCharCode(...query(2, 1, 0x43).get(1)), TEST_IMSI);
assert.deepEqual(query(2, 1, 0x44).get(1), [0]);
assert.deepEqual(query(0, 0, 0x22, [[1, [0x0B]]]).get(1), [0x0B, 1]);
assert.deepEqual(query(0x0B, 1, 0x2F).get(0x10).slice(8, 15), [1, 1, 3, 3, 10, 0, 1]);
assert.deepEqual(query(0x0B, 1, 0x2E, [[1, [7, 0, 0, 0]]]).get(0x10), [1, 0, 0, 0]);
query(0x0B, 1, 0x2E, [[1, [1]]], false);
assert.deepEqual(query(3, 1, 0x34).get(0x11), [8, 0]);
assert.equal(query(3, 1, 0x24).has(0x11), false);
assert.equal(query(3, 1, 0x24).has(0x29), false);
assert.deepEqual(query(3, 1, 0x25).get(0x12), [1, 0]);
assert.deepEqual(query(3, 1, 0x4D).get(0x13), [0, 0, 0]);
const read_iccid = query(0x0B, 1, 0x20, [[1, [0, 0]], [2, [0xE2, 0x2F, 2, 0, 0x3F]], [3, [0, 0, 0, 0]]]);
assert.deepEqual(read_iccid.get(0x10), [0x90, 0]);
assert.deepEqual(read_iccid.get(0x11), [10, 0, ...TEST_SIM_FILES.get(0x2FE2)]);
const sim_attributes = query(0x0B, 1, 0x24, [[1, [0, 0]], [2, [0xE2, 0x2F, 2, 0, 0x3F]]]);
assert.deepEqual(sim_attributes.get(0x11).slice(0, 5), [10, 0, 0xE2, 0x2F, 0]);
assert.deepEqual(query(0x0B, 1, 0x24, [[1, [0, 0]], [2, [0x40, 0x6F, 0]]]).get(0x10), [0x6a, 0x82]);
query(0x0B, 1, 0x2A, [[1, [0, 0]], [2, [1, 0, 1, 0, 0xE2, 0x2F, 2, 0, 0x3F]]]);
query(0x0B, 1, 0x2A, [[1, [0, 0]], [2, [1, 0, 1, 0, 0xE2, 0x2F, 2, 0]]], false);
query(1, 1, 0x20, [], false);
query(2, 1, 0x555A);
query(2, 1, 0x555A, [[1, [0]]], false);
assert.equal(modem.status().mode, 3);
assert.equal(modem.status().data_active, false);
assert.deepEqual(query(3, 1, 0x21, [], false).get(2), [1, 0, 13, 0]);
assert.deepEqual(query(3, 1, 0x5556).get(1), [25, 2, 0, 0, 1]);
query(2, 1, 0x2E, [[1, [0]]]); // Native modem operating mode: online.
assert.deepEqual(query(3, 1, 0x5556).get(1), [25, 5, 5, 0, 0]);
const network_scan = query(3, 1, 0x21, [[0x10, [2]]]);
assert.deepEqual(network_scan.get(0x10), [1, 0, 1, 0, 1, 0, 0x65, 3, 118, 56, 54]);
assert.deepEqual(network_scan.get(0x11), [1, 0, 1, 0, 1, 0, 5]);
assert.deepEqual(network_scan.get(0x12), [1, 0, 1, 0, 1, 0, 0]);
assert.deepEqual(query(3, 1, 0x21, [[0x10, [1]]]).get(0x10), [0, 0]);
query(3, 1, 0x21, [[0x10, [1, 2]]], false);
query(3, 1, 0x22, [[1, [2]], [0x10, [1, 0, 1, 0, 0xFF]], [0x12, [0]]]);
modem.set_state(modem.get_state());
assert.deepEqual(query(3, 1, 0x34).get(0x16), [1]);
assert.deepEqual(query(3, 1, 0x22, [[1, [2]], [0x10, [1, 0, 1, 0, 0xFF]], [0x12, [1]]], false).get(2), [1, 0, 13, 0]);
assert.deepEqual(query(3, 1, 0x22, [[1, [2]]], false).get(2), [1, 0, 48, 0]);
query(3, 1, 0x22, [[1, [1]]]);
assert.deepEqual(query(3, 1, 0x34).get(0x16), [0]);
assert.equal(modem.status().data_active, false);
assert.equal(String.fromCharCode(...query(3, 1, 0x39).get(0x13)), "v86");
const wcdma_signal = query(3, 1, 0x20, [[0x10, [3, 0]]]);
assert.deepEqual(wcdma_signal.get(0x11), [1, 0, 62, 5]);
assert.deepEqual(wcdma_signal.get(0x12), [1, 0, 12, 5]);
const serving = query(3, 1, 0x24);
assert.deepEqual(serving.get(1), [1, 1, 1, 2, 1, 5]);
assert.deepEqual(serving.get(0x11), [1, 5]);
assert.deepEqual(serving.get(0x29), [1, 0, 1, 0, 0]);
const system_info = query(3, 1, 0x4D);
assert.deepEqual(system_info.get(0x13), [2, 2, 1]);
assert.deepEqual(system_info.get(0x18).slice(19, 26), [1, 48, 48, 49, 48, 49, 255]);
for(const id of [0x30, 0x44])
{
    assert.equal(modem.data_out(control, packet(1, 1, id)), 0);
    assert.deepEqual(Array.from(modem.data_in(control, 512).subarray(13)), [2, 4, 0, 1, 0, 15, 0]);
}
assert.deepEqual(query(1, 1, 0x20).get(1), [1, 0, 0, 0]);
assert.deepEqual(query(1, 1, 0x30).get(1), [2]);
assert.deepEqual(query(1, 1, 0x44).get(1), [2, 1, 0, 0, 0, 0, 0, 0, 0]);
assert.deepEqual(query(1, 1, 0x2D).get(0x1E), PDP_ADDRESS.slice().reverse());
query(1, 1, 0x2D, [], false, 6);
assert.deepEqual(query(0, 0, 0x22, [[1, [1]]], true, 6).get(1), [1, 2]);
modem.set_state(modem.get_state());
query(0, 0, 0x27, [], true, 6);
assert.deepEqual(query(1, 1, 0x22).get(1), [2]);
query(1, 2, 0x22, [], false, 6);

const ip = new Uint8Array(600);
ip.set([0x45, 0, 0x02, 0x58]);
ip.set(PDP_ADDRESS, 12);
ip.set(PDP_GATEWAY, 16);
assert.equal(modem.data_out(pdp, ip.subarray(0, 512)), 0);
assert.equal(frames.length, 0);
const saved = modem.get_state();
modem.reset();
modem.set_state(saved);
assert.equal(modem.data_out(pdp, ip.subarray(512)), 0);
assert.deepEqual(frames[0].subarray(14), ip);

const returning = frames[0].slice();
returning.set(PDP_GATEWAY, 14 + 12);
returning.set(PDP_ADDRESS, 14 + 16);
handlers.get("net0-receive")(returning);
assert.deepEqual(modem.data_in(pdp, 512), returning.subarray(14, 526));
assert.deepEqual(modem.data_in(pdp, 512), returning.subarray(526));

handlers.get("net0-receive")(returning);
modem.reset();
assert.deepEqual(modem.status(), { configured: false, mode: 0, data_active: true, sent: 1, received: 2 });
assert.equal(modem.data_in(pdp, 512), USB_NAK);
modem.request({ type: 0, request: 9, value: 1, index: 0, length: 0 }, null);
assert.deepEqual(query(1, 1, 0x22).get(1), [2]);

handlers.get("net0-receive")(returning);
query(2, 1, 0x2E, [[1, [6]]]); // Persistent low power tears down the session and queued IPv4 packets.
assert.equal(modem.data_in(pdp, 512), USB_NAK);
modem.data_out(pdp, ip);
assert.equal(frames.length, 1);
query(1, 1, 0x20, [], false);
console.log("PASS: N94 USB QMUX, UMTS registration replies, raw IPv4 and low-power disconnect");

const versions = packet(0, 0, 0x21);
assert.equal(modem.request({ type: 0x21, index: 3, value: 0, request: 0, length: versions.length }, versions).length, 0);
const control_state = modem.get_state();
// Older snapshots stored the primary response queue and interrupt count directly.
control_state[7] = control_state[7].find(([link]) => link === 3)[1];
control_state[8] = control_state[8].find(([link]) => link === 3)[1];
modem.reset();
assert.equal(modem.status().mode, 6);
modem.set_state(control_state);
assert.deepEqual(modem.data_in(12, 8), Uint8Array.of(0xA1, 1, 0, 0, 3, 0, 0, 0));
assert.equal(modem.data_in(12, 8), USB_NAK);
const encapsulated = modem.request({ type: 0xA1, index: 3, value: 0, request: 1, length: 256 }, null);
assert.equal(encapsulated[3], 0x80);
assert.equal(encapsulated[8], 0x21);
assert.equal(encapsulated[7], versions[7]);
console.log("PASS: N94 CDC encapsulated QMI reply and interrupt notification survive reset and snapshot restore");

const nas_endpoint = 6;
const nas = query(0, 0, 0x22, [[1, [3]]], true, nas_endpoint).get(1)[1];
query(3, nas, 0x03, [[0x18, [1]]], true, nas_endpoint);
modem.set_state(modem.get_state());
query(2, 1, 0x2E, [[1, [0]]]);
let indication = modem.data_in(nas_endpoint, 512);
assert.deepEqual(Array.from(indication.subarray(3, 11)), [0x80, 3, nas, 4, 0, 0, 0x24, 0]);
assert.deepEqual(Array.from(indication.subarray(13, 22)), [1, 6, 0, 1, 1, 1, 2, 1, 5]);
indication = modem.data_in(nas_endpoint, 512);
assert.deepEqual(Array.from(indication.subarray(3, 11)), [0x80, 3, nas, 4, 0, 0, 0x4E, 0]);
assert.deepEqual(Array.from(indication.subarray(13, 19)), [0x13, 3, 0, 2, 2, 1]);
query(2, 1, 0x2E, [[1, [0]]]);
assert.equal(modem.data_in(nas_endpoint, 512), USB_NAK);
assert.equal(modem.data_out(nas_endpoint, packet(3, nas, 0x22, [[1, [2]], [0x10, [1, 0, 1, 0, 0xFF]]])), 0);
const selection_reply = modem.data_in(nas_endpoint, 512);
assert.deepEqual(Array.from(selection_reply.subarray(13)), [2, 4, 0, 0, 0, 0, 0]);
indication = modem.data_in(nas_endpoint, 512);
assert.deepEqual(Array.from(indication.subarray(3, 11)), [0x80, 3, nas, 4, 0, 0, 0x24, 0]);
indication = modem.data_in(nas_endpoint, 512);
assert.deepEqual(Array.from(indication.subarray(3, 11)), [0x80, 3, nas, 4, 0, 0, 0x4E, 0]);
query(2, 1, 0x2E, [[1, [1]]]);
indication = modem.data_in(nas_endpoint, 512);
assert.deepEqual(Array.from(indication.subarray(13)), [1, 5, 0, 0, 2, 2, 0, 0]);
indication = modem.data_in(nas_endpoint, 512);
assert.deepEqual(Array.from(indication.subarray(13)), [0x13, 3, 0, 0, 0, 0]);
query(0, 0, 0x23, [[1, [3, nas]]], true, nas_endpoint);
assert.equal(query(0, 0, 0x22, [[1, [3]]], true, nas_endpoint).get(1)[1], nas);
query(3, nas, 0x03, [[0x13, [0]]], true, nas_endpoint);
query(2, 1, 0x2E, [[1, [0]]]);
assert.equal(modem.data_in(nas_endpoint, 512), USB_NAK);
console.log("PASS: N94 sends registration changes on the subscribed QMUX transport and clears released subscriptions");

const mode_endpoint = 8;
const mode_client = query(0, 0, 0x22, [[1, [2]]], true, mode_endpoint).get(1)[1];
query(2, mode_client, 0x01, [[0x14, [1]]], true, mode_endpoint);
modem.set_state(modem.get_state());
query(2, 1, 0x2E, [[1, [5]]]);
const mode_report = modem.data_in(mode_endpoint, 512);
assert.deepEqual(Array.from(mode_report.subarray(3)), [0x80, 2, mode_client, 4, 0, 0, 1, 0, 4, 0, 0x14, 1, 0, 5]);
query(0, 0, 0x23, [[1, [2, mode_client]]], true, mode_endpoint);
query(2, 1, 0x2E, [[1, [0]]]);
assert.equal(modem.data_in(mode_endpoint, 512), USB_NAK);
console.log("PASS: N94 DMS operating mode changes are delivered to the subscribed link");

let bulk_time = 100;
const bulk_modem = new N94Baseband(bus, false, Date.now, () => bulk_time);
bulk_modem.dload.set_state([null, false, null, ["13G37", 3, 2, 0, 0, null]]);
assert.equal(bulk_modem.data_in(8, 512), USB_NAK);
bulk_time += 20;
const bulk_state = bulk_modem.get_state();
bulk_modem.reset();
bulk_time += 2000;
bulk_modem.set_state(bulk_state);
assert.equal(bulk_modem.data_in(8, 512), USB_NAK);
bulk_time += 30;
assert.deepEqual(bulk_modem.data_in(8, 512), new Uint8Array(0));
assert.equal(bulk_modem.data_in(8, 512), USB_NAK);
// Drain four native queued idle reads within their one-second timeout
// budget, without fabricating a QMI response or starving actual replies.
for(let i = 0; i < 4; i++)
{
    bulk_time += 50;
    assert.deepEqual(bulk_modem.data_in(8, 512), new Uint8Array(0));
}
bulk_modem.enqueue(8, Uint8Array.of(1, 2, 3));
assert.deepEqual(bulk_modem.data_in(8, 512), Uint8Array.of(1, 2, 3));
assert.equal(bulk_modem.data_in(7, 512), USB_NAK, "raw IP endpoints retain normal idle behavior");
console.log("PASS: N94 idle bulk QMUX completes without data after its snapshot-preserved interval");

const cdc_modem = new N94Baseband(bus, true);
const physical_layout = cdc_modem.descriptors.configurations[0];
assert.equal(physical_layout[4], 13);
assert.equal(physical_layout[8], 25);
const interfaces = [];
for(let at = 9; at < physical_layout.length; at += physical_layout[at])
    if(physical_layout[at + 1] === 4) interfaces.push(Array.from(physical_layout.slice(at + 2, at + 8)));
assert.deepEqual(interfaces.filter(([link]) => [3, 5, 7, 9, 11].includes(link)),
    [3, 5, 7, 9, 11].map(link => [link, 0, 1, 0xFF, 0xFF, 0xFF]));
assert.deepEqual(interfaces.filter(([link]) => [4, 6, 8, 10, 12].includes(link)),
    [4, 6, 8, 10, 12].map(link => [link, 0, 2, 0x0A, 0, 0]));
cdc_modem.request({ type: 0, request: 9, value: 1, index: 0, length: 0 }, null);
const first_request = packet(0, 0, 0x21), second_request = packet(0, 0, 0x21);
for(const [link, bytes] of [[3, first_request], [5, second_request]])
    assert.equal(cdc_modem.request({ type: 0x21, index: link, value: 0, request: 0, length: bytes.length }, bytes).length, 0);
cdc_modem.set_state(cdc_modem.get_state());
for(const [link, endpoint, bytes] of [[5, 6, second_request], [3, 4, first_request]])
{
    assert.deepEqual(cdc_modem.data_in(endpoint, 64), Uint8Array.of(0xA1, 1, 0, 0, link, 0, 4, 0, 1, 0, 0, 0));
    assert.equal(cdc_modem.data_in(endpoint, 64), USB_NAK);
    const response = cdc_modem.request({ type: 0xA1, index: link, value: 0, request: 1, length: 256 }, null);
    assert.equal(response[7], bytes[7]);
}
const cdc_snapshot = cdc_modem.get_state();
cdc_modem.reset();
cdc_modem.set_state(cdc_snapshot);
cdc_modem.request({ type: 0x21, index: 3, value: 0, request: 0, length: first_request.length }, first_request);
assert.deepEqual(cdc_modem.data_in(4, 64), Uint8Array.of(0xA1, 1, 0, 0, 3, 0, 4, 0, 2, 0, 0, 0));
console.log("PASS: N94 10B329 uses separate interrupt and CDC response queues and sequences for each QMUX interface");

let now = 0;
const pulses = [], gpio = {
    clock: { now: () => now },
    pins: new Uint32Array(224),
    inputs: new Map(),
    outputs: new Map(),
    pulse(pin) { pulses.push(pin); },
};
let ehci_irq = false;
const interrupt = { set_line(_irq, level) { ehci_irq = level; } };
const host = new N94USBHost({ clock: gpio.clock, io: { register_mmio() {} } }, interrupt, bus, gpio);
const device_ready = gpio.inputs.get(17), host_ready = gpio.outputs.get(56);
const reset_detect = gpio.inputs.get(11), modem_gpio = gpio.inputs.get(20);
assert.equal(device_ready(), true);
assert.equal(reset_detect(), false);
assert.equal(modem_gpio(), false);
assert.equal(host.controller.devices[1], null);
gpio.pins[56] = 1;
host_ready(true);
host.timer(now);
assert.equal(host.controller.devices[1], null);
now = 130; host.timer(now);
assert.equal(reset_detect(), false, "board power-on has the same modem boot delay as reset release");
assert.equal(host.controller.devices[1], null);
now = 131; host.timer(now);
assert.equal(host.controller.devices[1], host.baseband);
assert.equal(reset_detect(), true);
assert.equal(modem_gpio(), true);
assert.deepEqual(pulses, [11, 17]);
gpio.pins[56] = 0;
host_ready(false);
host.set_state(host.get_state());
assert.equal(device_ready(), true);
host.timer(++now);
assert.equal(device_ready(), false);
assert.equal(host.controller.devices[1], host.baseband);
gpio.pins[56] = 1;
host_ready(true);
host.timer(++now);
assert.equal(device_ready(), true);
assert.deepEqual(pulses, [11, 17, 17, 17]);
host.baseband.request({ type: 0, request: 9, value: 1, index: 0, length: 0 }, null);
host.timer(++now);
assert.equal(reset_detect(), true);
assert.equal(modem_gpio(), true);
assert.deepEqual(pulses, [11, 17, 17, 17]);
const booted_board = host.get_state();
host.reset();
assert.equal(reset_detect(), false);
assert.equal(modem_gpio(), false);
host.set_state(booted_board);
host.timer(++now);
assert.equal(reset_detect(), true);
assert.equal(modem_gpio(), true);
assert.deepEqual(pulses, [11, 17, 17, 17]);
console.log("PASS: N94 HSIC ready handshake survives a pending suspend in a snapshot and resumes the same device");

gpio.pins[56] = 0;
host_ready(false);
host.timer(++now);
host.baseband.address = 4;
host.baseband.qmi.mode = 0;
host.controller.write(0x58, 4, 0x1100);
host.controller.write(0x58, 4, 0x1000);
assert.equal(host.baseband.address, 0);
assert.equal(host.baseband.qmi.registered(), true);
pulses.length = 0;

gpio.pins[15] = 0x202;
host.timer(++now);
assert.equal(host.controller.devices[1], null);
assert.equal(host.baseband.address, 0);
assert.equal(host.baseband.status().configured, false);
assert.equal(host.baseband.qmi.registered(), false);
assert.equal(reset_detect(), false);
assert.equal(device_ready(), false);
assert.deepEqual(pulses, [11]);

now += 500;
host.timer(now);
assert.equal(reset_detect(), false);
gpio.pins[15] = 0x200;
host.timer(++now);
now += 25;
const rebooting_board = host.get_state();
host.reset();
host.set_state(rebooting_board);
now += 105;
host.timer(now);
assert.equal(reset_detect(), false);
assert.equal(device_ready(), false);
host.timer(++now);
assert.equal(reset_detect(), true);
assert.equal(device_ready(), true);
assert.deepEqual(pulses, [11, 11, 17]);
assert.equal(host.controller.devices[1], null);

gpio.pins[56] = 1;
host_ready(true);
host.timer(++now);
assert.equal(host.controller.devices[1], host.baseband);
assert.equal(host.baseband.address, 0);
console.log("PASS: N94 PMU reset disconnects HSIC and announces modem readiness after reboot");

// A port change is pending when the driver resumes and enables its IRQ.
host.controller.write(0x18, 4, 4);
assert.equal(ehci_irq, false);
now += 1 / 16;
host.timer(now);
assert.equal(ehci_irq, false);
const before_irq = host.get_state();
host.reset();
host.set_state(before_irq);
assert.equal(ehci_irq, false);
now += 1 / 16;
host.timer(now);
assert.equal(ehci_irq, true);
host.controller.write(0x14, 4, 4);
assert.equal(ehci_irq, false);
host.controller.port_change();
host.controller.write(0x18, 4, 0);
host.timer(++now);
assert.equal(ehci_irq, false);
console.log("PASS: N94 defers pending EHCI interrupts through wake and preserves their timing across a snapshot");

const port_status = 0x58, interrupt_status = 0x14;
const suspended = 1 << 7, force_resume = 1 << 6, port_change = 1 << 2;
host.controller.portsc[1] = 0x1005 | suspended;
host.controller.write(interrupt_status, 4, port_change);
host.baseband.request({ type: 0, request: 9, value: 1, index: 0, length: 0 }, null);
host.baseband.enqueue(1, Uint8Array.of(1)); // Firmware traffic does not wake a suspended host.
host.timer(++now);
assert.equal(host.controller.read(port_status, 4) & force_resume, 0);
host.baseband.enqueue(4, Uint8Array.of(2));
host.set_state(host.get_state());
host.timer(++now);
assert.equal(host.controller.read(port_status, 4) & force_resume, force_resume);
assert.equal(host.controller.read(interrupt_status, 4) & port_change, port_change);
assert.deepEqual(host.baseband.data_in(4, 64), Uint8Array.of(2));
host.controller.write(port_status, 4, suspended); // The guest completes resume and later suspends again.
host.controller.write(port_status, 4, suspended);
host.timer(++now);
assert.equal(host.controller.read(port_status, 4) & force_resume, 0);
console.log("PASS: N94 pending modem traffic wakes the suspended HSIC port after snapshot restore");
