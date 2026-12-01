import assert from "node:assert/strict";
import { test } from "node:test";
import { BCMWLANControl } from "../../src/apple/bcm_wlan.js";

const words = (...values) => {
    const bytes = new Uint8Array(values.length * 4), view = new DataView(bytes.buffer);
    values.forEach((value, at) => view.setUint32(at * 4, value, true));
    return bytes;
};
const word = (bytes, at = 0) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getInt32(at, true);
const radio = () => new BCMWLANControl(new Uint8Array(6), "offline", 7, () => {});
const request = (device, id, body = new Uint8Array(0), size = body.length) => {
    const reply = device.command(Uint8Array.of(...words(id, size, 0x12340000, 0), ...body));
    assert.equal(word(reply), id);
    assert.equal(word(reply, 8) >>> 16, 0x1234);
    return { status: word(reply, 12), bytes: reply.subarray(16) };
};
const variable = (name, ...values) => Uint8Array.of(...new TextEncoder().encode(name + "\0"), ...words(...values));

test("offline fullmac retains multicast configuration across snapshot restore and old snapshots", () => {
    const device = radio();
    assert.equal(word(request(device, 262, variable("allmulti"), 4).bytes), 0);
    assert.equal(request(device, 263, variable("allmulti", 1)).status, 0);
    assert.equal(word(request(device, 262, variable("allmulti"), 4).bytes), 1);
    assert.equal(request(device, 263, Uint8Array.of(...variable("allmulti", 1), 0, 0, 0)).status, 0);
    assert.equal(device.variables.get("allmulti").length, 4);
    const state = device.get_state();
    device.reset(); device.set_state(state);
    assert.equal(word(request(device, 262, variable("allmulti"), 4).bytes), 1);
    assert.equal(request(device, 263, variable("allmulti", 2)).status, -2);
    assert.equal(request(device, 263, variable("allmulti")).status, -2);
    assert.equal(word(request(device, 262, variable("allmulti"), 4).bytes), 1);
    device.set_state([false, 0, new Uint8Array(4), []]);
    assert.equal(word(request(device, 262, variable("allmulti"), 4).bytes), 0);
});

test("roam thresholds round-trip by band and reject unavailable bands and malformed values", () => {
    const device = radio();
    for(const [get, set, value] of [[54, 55, -80], [56, 57, 15]])
    {
        assert.equal(request(device, set, words(value, 3)).status, 0);
        const reply = request(device, get, words(0, 2));
        assert.equal(reply.status, 0);
        assert.equal(word(reply.bytes), value);
        assert.equal(word(reply.bytes, 4), 2);
        assert.equal(request(device, set, words(value, 1)).status, -13);
        assert.equal(request(device, set, new Uint8Array(3)).status, -2);
    }
    const state = device.get_state();
    device.reset(); device.set_state(state);
    assert.equal(word(request(device, 54, words(0, 2)).bytes), -80);
    assert.equal(word(request(device, 56, words(0, 2)).bytes), 15);
    assert.equal(request(device, 55, words(-101, 2)).status, -2);
    assert.equal(request(device, 57, words(-1, 2)).status, -2);
    device.set_state(state.slice(0, 4));
    assert.equal(word(request(device, 54, words(0, 2)).bytes), -75);
});

test("multicast address lists retain exact entries and reject truncated counts", () => {
    const device = radio(), name = variable("mcast_list");
    const list = Uint8Array.of(...words(2), 1, 0, 94, 0, 0, 251, 51, 51, 0, 0, 0, 251);
    assert.deepEqual(request(device, 262, name, 4).bytes, words(0));
    assert.equal(request(device, 263, Uint8Array.of(...name, ...list, 0, 0)).status, 0);
    assert.deepEqual(request(device, 262, name, list.length).bytes, list);
    const state = device.get_state(); device.reset(); device.set_state(state);
    assert.deepEqual(request(device, 262, name, list.length).bytes, list);
    for(const malformed of [new Uint8Array(3), words(1), words(0xFFFFFFFF)])
        assert.equal(request(device, 263, Uint8Array.of(...name, ...malformed)).status, -2);
    assert.deepEqual(request(device, 262, name, list.length).bytes, list);
    assert.equal(request(device, 263, Uint8Array.of(...name, ...words(0))).status, 0);
    assert.deepEqual(request(device, 262, name, 4).bytes, words(0));
});

test("duration queries report no unentered firmware sleep and accept only accumulator clears", () => {
    const device = radio();
    for(const name of ["mpc_dur", "pm_dur"])
    {
        let reply = request(device, 262, variable(name), 4);
        assert.equal(reply.status, 0); assert.equal(word(reply.bytes), 0);
        assert.equal(request(device, 263, variable(name, 123)).status, 0);
        reply = request(device, 262, variable(name), 4);
        assert.equal(reply.status, 0); assert.equal(word(reply.bytes), 0);
        assert.equal(request(device, 263, variable(name)).status, -2);
    }
    assert.equal(request(device, 262, variable("unsupported_stat"), 4).status, -23);
});
