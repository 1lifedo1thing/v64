import assert from "node:assert/strict";
import { test } from "node:test";
import { syborg_modem } from "../../src/symbian/syborg_modem.js";

function fixture(network = false, belle = false)
{
    let now = 0, resets = 0, power_offs = 0;
    const mmio = new Map(), levels = new Map(), listeners = new Map(), traffic = [];
    const modem = syborg_modem({
        clock: { now: () => now, wall_time: () => Date.UTC(2026, 10, 20, 12, 34, 56) },
        wm: { exports: { "a64_request_reset": () => resets++, "a64_request_power_off": () => power_offs++ } },
        io: { register_mmio(address, size, handler) {
            assert.equal(size, 0x2000);
            mmio.set(address, handler);
        } },
    }, { source: irq => level => levels.set(irq, level) }, network, {
        register: (name, handler) => listeners.set(name, handler),
        send: (name, data) => traffic.push([name, data]),
    }, null, belle);
    const port = address => {
        const { read, write } = mmio.get(address);
        function send(channel, kind, bytes = [], length = bytes.length)
        {
            bytes.forEach((byte, index) => write(0x1000 + index, 1, byte));
            write(0x04, 4, channel);
            write(0x08, 4, length);
            write(0x0C, 4, kind);
        }
        function take(channel, kind = 1)
        {
            assert.equal(read(0x14, 4), channel);
            assert.equal(read(0x1C, 4), kind);
            const length = read(0x18, 4);
            const bytes = Array.from({ length }, (_, i) => read(0x1800 + i, 1));
            assert.equal(read(0x1800 + length, 1), 0);
            write(0x20, 4, 1);
            return bytes;
        }
        return { read, write, send, take, count: () => read(0x10, 4) };
    };
    return { modem, first: port(0xC0019000), second: port(0xC001B000), levels,
        resets: () => resets, power_offs: () => power_offs, traffic,
        receive: frame => listeners.get("net0-receive")(frame),
        advance: ms => modem.poll(now += ms) };
}

const request = (resource, transaction, id, ...payload) =>
    [0, 0, 0, resource, payload.length + 4, 0, 0, 0, transaction, id, ...payload];

test("Belle completes dial-pad number checks on each edit with and without a SIM", () => {
    for(const online of [true, false])
    {
        const { first } = fixture(online, true);
        const channel = 0x0107;
        first.send(channel, 3);
        for(const [transaction, digit] of [[6, 0x31], [7, 0x32]])
        {
            first.send(channel, 1, request(0xC9, transaction, 0x28, 0, 1, 3, 8, 0, 0, 0, 1, 0, digit));
            assert.deepEqual(first.take(channel).slice(8), [transaction, 0x29, 0, 0]);
        }
    }
});

test("Belle sends DSP synchronization indications until the client disables or closes them", () => {
    const { modem, second, advance } = fixture(false, true);
    const channel = 0x0A24;
    const sync = (transaction, enabled) => request(0xF3, transaction, 0x51,
        0, 0, 0, 0, 0, 1, 0, 0x72, 0, 8, 0, Number(enabled), 0, 1);
    second.send(channel, 3);
    second.send(channel, 2, [0x0B, 0x6A]);
    second.send(channel, 1, sync(1, true));
    assert.deepEqual(second.take(channel).slice(8), [1, 0x52, 0, 0]);
    assert.equal(advance(39), 1);
    assert.equal(second.count(), 0);
    assert.equal(advance(1), 40);
    assert.equal(second.take(channel)[9], 0x6A);

    const saved = modem.get_state();
    modem.reset();
    modem.set_state(saved);
    assert.equal(advance(40), 40);
    assert.equal(second.take(channel)[9], 0x6A);

    second.send(channel, 1, sync(2, false));
    assert.deepEqual(second.take(channel).slice(8), [2, 0x52, 0, 0]);
    assert.equal(advance(100), Infinity);
    second.send(channel, 1, sync(3, true));
    assert.equal(second.take(channel)[9], 0x52);
    second.send(channel, 4);
    second.send(channel, 3);
    second.send(channel, 2, [0x0B, 0x6A]);
    assert.equal(advance(100), Infinity);
    assert.equal(second.count(), 0);
});

test("Syborg virtual SIM becomes ready and registers on its home network", () => {
    const { first, second, advance } = fixture(true);
    const startup = 0x0123, telephony = 0x0107;
    second.send(startup, 3);
    second.send(startup, 2, [9, 0xEF]);
    second.send(startup, 1, request(9, 1, 0xC0, 0, 0));
    assert.deepEqual(second.take(startup).slice(8), [1, 0xC1, 0, 1, 1, 0, 0, 0]);
    assert.equal(second.count(), 0);
    advance(250);
    assert.deepEqual(second.take(startup).slice(8), [0, 0xEF, 5, 0x4A]);
    advance(250);
    assert.deepEqual(second.take(startup).slice(8), [0, 0xEF, 5, 0x49]);
    second.send(startup, 1, request(8, 2, 0x11, 0, 0));
    assert.deepEqual(second.take(startup).slice(8), [2, 0x12, 5, 0x16, 0, 0, 0, 0]);
    first.send(telephony, 3);
    first.send(telephony, 1, request(9, 2, 0x1D, 0x2D, 0));
    assert.deepEqual(first.take(telephony).slice(8), [2, 0x1E, 0x2D, 1, 8, 0x09, 0x10, 0x10, 0x10, 0x32, 0x54, 0x76, 0x98]);
    first.send(telephony, 1, request(0x0A, 3, 0));
    const registration = first.take(telephony).slice(8);
    assert.deepEqual(registration.slice(0, 8), [3, 1, 0, 2, 0, 8, 0, 2]);
    assert.deepEqual(first.take(telephony).slice(8), [0, 2, ...registration.slice(2)]);
});

test("Syborg acknowledges and defers the reset requested after changing its SIM", () => {
    const { second, advance, resets } = fixture(true);
    second.send(0x0123, 3);
    second.send(0x0123, 1, request(0x15, 1, 6, 7, 0));
    assert.deepEqual(second.take(0x0123).slice(8), [1, 0x69, 0, 0]);
    assert.equal(advance(2999), 1);
    assert.equal(resets(), 0);
    assert.equal(advance(1), Infinity);
    assert.equal(advance(1), Infinity);
    assert.equal(resets(), 1);
});

for(const belle of [false, true])
test((belle ? "Belle" : "S60v5") + " carries IPv4 between the active DATAPORT and its GPDS pipe", () => {
    const { modem, first, second, receive, traffic, levels } = fixture(true, belle);
    const control = 0x0107, owner = belle ? 0x0D0D : 0x012E;
    let data = owner;
    first.send(control, 3);
    second.send(data, 3);
    second.write(0x24, 4, 1);
    first.send(control, 1, request(0xD9, 1, 0, 1, 2, 0x6C, owner & 255, 1, 0, 0, 0x31, 4, 0));
    assert.deepEqual(first.take(control).slice(8), [1, 1, 1, 0, 0, 0]);
    assert.deepEqual(second.take(data).slice(8), [0, 0x40, 1, 1, 4, 0, 0, 0]);
    first.send(control, 1, request(0x31, 2, 2));
    assert.deepEqual(first.take(control).slice(8), [2, 3, 1, 1]);
    assert.deepEqual(first.take(control).slice(8), [0, 4, 1]);
    first.send(control, 1, request(0x31, 3, 0, 1, 1, 0));
    assert.deepEqual(first.take(control).slice(8), [3, 1, 1, 1]);
    const apn = [5, 12, 8, ...Array.from(Buffer.from("internet")), 0];
    first.send(control, 1, request(0x31, 4, 6, 1, 0x21, 0, 0, 0, 1, ...apn));
    assert.deepEqual(first.take(control).slice(8), [4, 7, 1, 1]);
    first.send(control, 1, request(0x31, 5, 6, 1, 0x21, 0, 0, 0, 1, 0x0D, 2));
    assert.deepEqual(first.take(control).slice(8), [5, 7, 1, 1]);
    first.send(control, 1, request(0x31, 4, 8, 1, 0));
    assert.equal(first.take(control)[9], 9);
    assert.deepEqual(first.take(control).slice(8), [0, 0x25, 1, 0, 0x21, 0, 0, 1, ...apn]);
    assert.deepEqual([first.take(control)[9], first.take(control)[9]], [0x0A, 0x1E]);

    const payload = new Uint8Array(20);
    payload.set([0x45, 0, 0, 20]);
    payload.set([192, 168, 86, 100, 192, 0, 2, 1], 12);
    if(belle)
    {
        // CTelServer and ESock_DIP use different handles for ISC channel 13.
        data = 0x0E0D;
        second.send(data, 3);
        second.send(owner, 5, payload);
        assert.equal(modem.network_status().sent, 0);
    }
    if(belle)
    {
        const unrelated = 0x0F0D;
        second.send(unrelated, 3);
        second.send(unrelated, 5, payload);
        assert.equal(modem.network_status().sent, 0);
        second.send(unrelated, 4);
        assert.equal(modem.network_status().active, true);
    }
    second.send(data, 5, payload);
    const [event, outgoing] = traffic.at(-1);
    assert.equal(event, "net0-send");
    assert.equal(outgoing[12], 8);
    assert.deepEqual(outgoing.subarray(14), payload);

    const incoming = outgoing.slice();
    incoming.set([192, 0, 2, 1, 192, 168, 86, 100], 26);
    receive(incoming);
    assert.equal(levels.get(16), true);
    assert.deepEqual(second.take(data, 3), Array.from(incoming.subarray(14)));
    assert.equal(levels.get(16), false);

    const snapshot = modem.get_state();
    if(belle)
    {
        first.send(control, 1, request(0x15, 8, 1, 0x0A, 0));
        assert.equal(first.take(control)[9], 0x64);
        first.send(control, 1, request(0xC8, 11, 0));
        assert.deepEqual(first.take(control).slice(8), [11, 2, 0, 1, 0, 4, 5, 0]);
        assert.deepEqual(first.take(control).slice(8), [0, 1, 0, 1, 0, 4, 5, 0]);
        first.send(control, 1, request(0xC8, 12, 0x36));
        assert.deepEqual(first.take(control).slice(8), [12, 0x37, 0, 1, 0x2C, 4, 0, 0]);
        assert.deepEqual(modem.network_status(), { attached: false, active: false, sent: 1, received: 1 });
        second.send(data, 5, payload);
        receive(incoming);
        assert.equal(modem.network_status().sent, 1);
        assert.equal(second.count(), 0);
        first.send(control, 1, request(0x31, 9, 0x13, 0, 0));
        assert.deepEqual(first.take(control).slice(8), [9, 0x14, 2, 0, 0]);
        first.send(control, 1, request(0x15, 10, 1, 1, 0));
        assert.equal(first.take(control)[9], 0x64);
        assert.equal(modem.network_status().attached, true);
        assert.equal(modem.network_status().active, false);
        first.send(control, 1, request(0xD9, 11, 2, 1, 0));
        assert.equal(first.take(control)[9], 3);
        assert.equal(second.take(owner)[9], 0x42);
        first.send(control, 1, request(0xD9, 12, 0, 1, 2, 0x6C, owner & 255, 1, 0, 0, 0x31, 4, 0));
        const new_pipe = first.take(control)[10];
        assert.equal(second.take(owner)[9], 0x40);
        first.send(control, 1, request(0x31, 13, 0, 1, new_pipe, 2));
        assert.equal(first.take(control)[9], 1);
        first.send(control, 1, request(0x31, 14, 8, 1, 0));
        assert.deepEqual([first.take(control)[9], first.take(control)[9], first.take(control)[9], first.take(control)[9]],
            [9, 0x25, 0x0A, 0x1E]);
        receive(incoming);
        assert.deepEqual(second.take(data, 3), Array.from(incoming.subarray(14)));
        modem.set_state(snapshot);
    }
    second.send(data, 4);
    receive(incoming);
    assert.equal(second.count(), 0);
    modem.set_state(snapshot);
    receive(incoming);
    assert.deepEqual(second.take(data, 3), Array.from(incoming.subarray(14)));
    first.send(control, 1, request(0x31, 5, 0x0B, 1, 0));
    receive(incoming);
    assert.equal(second.count(), 0);
});

test("Syborg modem answers offline queries on the requesting port and channel", () => {
    const { first, second, levels } = fixture();
    first.write(0x24, 4, 1);
    second.write(0x24, 4, 1);
    assert.equal(first.read(0, 4), 0xC51D0020);
    assert.equal(second.read(0, 4), 0xC51D0020);
    first.send(0x0107, 3);
    second.send(0x0123, 3);
    second.send(0x0123, 2, [9, 0xEF]);
    second.send(0x0123, 1, request(9, 73, 0xC0, 1, 0));
    assert.deepEqual(second.take(0x0123), [0, 0x6C, 0, 9, 6, 0, 35, 0, 73, 0xC1, 1, 1]);
    assert.deepEqual(second.take(0x0123).slice(8), [0, 0xEF, 5, 6]);
    second.send(0x0123, 1, request(9, 74, 0xC0, 0, 0));
    assert.deepEqual(second.take(0x0123).slice(8), [74, 0xC1, 0, 6, 0, 255, 0, 0]);
    assert.equal(second.count(), 0);
    assert.equal(first.count(), 0);
    first.send(0x0107, 1, request(0xA, 20, 0));
    assert.deepEqual(first.take(0x0107).slice(8), [20, 1, 0, 2, 0, 4, 6, 2, 9, 24, ...Array(22).fill(0)]);
    first.send(0x0107, 1, request(9, 22, 0x29, 0x37));
    assert.deepEqual(first.take(0x0107).slice(8), [22, 0x2A, 0x37, 0x24]);
    first.send(0x0107, 1, request(0x19, 23, 0x0A));
    assert.deepEqual(first.take(0x0107).slice(16, 23), [7, 234, 11, 20, 12, 34, 56]);
    assert.equal(levels.get(15), false);
    assert.equal(levels.get(16), false);
});

test("Belle reports no SIM to SystemAdaptation when it subscribes", () => {
    const { first, second, modem } = fixture(false, true);
    const startup = 0x0323, telephony = 0x0207;
    first.send(telephony, 3);
    first.send(telephony, 2, [9, 0xEF]);
    assert.equal(first.count(), 0);
    second.send(startup, 3);
    second.send(startup, 2, [9, 0xEF, 0x08, 0x10, 0xC8, 0x1E]);
    const snapshot = modem.get_state();
    const no_sim = [0, 0x6C, 0, 9, 6, 0, 35, 0, 0, 0xEF, 5, 6];
    assert.deepEqual(second.take(startup), no_sim);
    modem.set_state(snapshot);
    assert.deepEqual(second.take(startup), no_sim);
    second.send(startup, 2, [9, 0xEF]);
    assert.equal(second.count(), 0);
    second.send(startup, 1, request(9, 14, 0xC0, 0, 0));
    assert.deepEqual(second.take(startup).slice(8), [14, 0xC1, 0, 6, 0, 255, 0, 0]);
    assert.equal(second.count(), 0);
    second.send(startup, 4);
    second.send(startup, 3);
    second.send(startup, 2, [9, 0xEF]);
    assert.deepEqual(second.take(startup), no_sim);
});

test("Belle virtual SIM registers on PN_MODEM_NETWORK and keeps RM-596 service replies", () => {
    const { first, second, advance } = fixture(true, true);
    const startup = 0x0323, tsy = 0x0207;
    second.send(startup, 3);
    second.send(startup, 2, [9, 0xEF]);
    assert.equal(second.count(), 0);
    second.send(startup, 1, request(9, 7, 0xC0, 0, 0));
    assert.deepEqual(second.take(startup).slice(8), [7, 0xC1, 0, 1, 1, 0, 0, 0]);
    advance(250);
    assert.deepEqual(second.take(startup).slice(8), [0, 0xEF, 5, 0x4A]);
    advance(250);
    assert.equal(second.count(), 0);
    first.send(tsy, 3);
    for(const tid of [1, 2])
    {
        first.send(tsy, 1, request(0xC8, tid, 0));
        const response = first.take(tsy).slice(8);
        assert.deepEqual(response.slice(0, 10), [tid, 2, 0, 2, 0, 4, 0, 2, 9, 24]);
        assert.equal(response.length, 32);
        assert.deepEqual(first.take(tsy).slice(8), [0, 1, ...response.slice(2)]);
    }
    first.send(tsy, 1, request(0xC8, 3, 0x36));
    assert.deepEqual(first.take(tsy).slice(8), [3, 0x37, 0, 1, 0x2C, 4, 2, 0]);
    first.send(tsy, 1, request(9, 4, 0x33, 0x3E));
    assert.deepEqual(first.take(tsy).slice(9), [0x34, 0x3E, 1, ...Array(50).fill(0)]);
    first.send(tsy, 1, request(9, 4, 0xBC, 1, 0));
    assert.deepEqual(first.take(tsy).slice(9), [0xBD, 1, 0x24]);
    first.send(tsy, 1, request(0x1B, 4, 0x0B));
    assert.equal(Buffer.from(first.take(tsy).slice(16, 22)).toString(), "RM-596");
});

test("Belle answers the TSY and SystemAdaptation boot queries from the RM-596 reference", () => {
    const { first, second } = fixture(false, true);
    const telephony = 0x0207, accessory = 0x040C, startup = 0x0323;
    first.send(telephony, 3);
    first.send(accessory, 3);
    second.send(startup, 3);
    const replies = [
        [first, telephony, 0x23, 0x04, 0x05, [0, 1, 1, 0x10, ...Array(14).fill(0)]],
        [first, telephony, 0xC8, 0x0B, 0xF0, [1, 0x0B, 0, 0, 0, 0]],
        [first, telephony, 0xC8, 0x36, 0x37, [0, 1, 0x2C, 4, 1, 0]],
        [first, telephony, 0xC8, 0x00, 0x01, [0, 1, 0, 4, 6, 0]],
        [first, telephony, 0xC9, 0x24, 0x25, [0, 0]],
        [first, accessory, 0x1C, 0x9E, 0x9F, [1, ...Array(11).fill(0)]],
        [second, startup, 0x19, 0x19, 0x1A, [0, 0]],
    ];
    for(const [port, channel, resource, id, response, payload] of replies)
    {
        port.send(channel, 1, request(resource, 4, id));
        assert.deepEqual(port.take(channel), [
            0, 0x6C, 0, resource, payload.length + 4, 0, channel & 255, 0, 4, response, ...payload,
        ]);
    }
    const rm356 = fixture().first;
    rm356.send(telephony, 3);
    rm356.send(telephony, 1, request(0xC8, 4, 0x36));
    assert.equal(rm356.count(), 0);
});

test("Belle defers language restart and power off until the disks can finish writing", () => {
    const { modem, second, advance, resets, power_offs } = fixture(false, true);
    const startup = 0x0323;
    second.send(startup, 3);
    second.send(startup, 1, request(0x15, 0x16, 6, 7, 0));
    assert.deepEqual(second.take(startup).slice(8), [0x16, 0x69, 0, 0]);
    assert.equal(advance(2999), 1);
    assert.equal(resets(), 0);
    assert.equal(advance(1), Infinity);
    assert.equal(resets(), 1);
    second.send(startup, 1, request(0x15, 0x18, 3, 0, 0));
    assert.deepEqual(second.take(startup).slice(8), [0x18, 0x66, 0, 0]);
    const pending = modem.get_state();
    modem.reset();
    assert.equal(advance(1), Infinity);
    modem.set_state(pending);
    assert.equal(advance(2998), 1);
    assert.equal(power_offs(), 0);
    assert.equal(advance(1), Infinity);
    assert.equal(power_offs(), 1);
    assert.equal(resets(), 1);
});

test("Syborg modem defers DSP completion and cancels it at close or reset", () => {
    const { first, second, modem, levels, advance } = fixture();
    const send_period = id => first.send(0x0124, 1, request(0xF3, id, 0x34, 0, 0, 0, 0, id, 0));
    first.write(0x24, 4, 1);
    second.write(0x24, 4, 1);
    first.send(0x0124, 3);
    send_period(5);
    send_period(8);
    const state = modem.get_state();
    assert.equal(advance(79), 1);
    assert.equal(first.count(), 0);
    first.send(0x0124, 4);
    first.send(0x0125, 3);
    assert.equal(advance(0), Infinity);
    assert.equal(first.count(), 0);
    modem.set_state(state);
    assert.equal(advance(1), Infinity);
    assert.equal(levels.get(15), true);
    assert.equal(levels.get(16), false);
    assert.equal(first.count(), 2);
    assert.deepEqual(first.take(0x0124).slice(8), [5, 0x35, 0, 0, 0, 0, 5, 0]);
    assert.equal(levels.get(15), true);
    assert.deepEqual(first.take(0x0124).slice(8), [8, 0x35, 0, 0, 0, 0, 8, 0]);
    assert.equal(levels.get(15), false);
    send_period(1);
    modem.reset();
    assert.equal(advance(80), Infinity);
    assert.equal(first.count(), 0);
});

test("Syborg modem bounds queues and ignores invalid frames and offline packet data", () => {
    const { first, advance } = fixture();
    first.send(0, 3);
    first.send(0, 1, request(0x15, 1, 2));
    first.send(0x0107, 3);
    first.send(0x0207, 1, request(0x15, 1, 2));
    first.send(0x0107, 1, request(0x15, 1, 2), 257);
    first.send(0x0107, 1, request(0x15, 1, 2), 9);
    first.send(0x0107, 5, [0x45, 0, 0, 0]);
    assert.equal(first.count(), 0);
    first.write(0x17FF, 4, 0x12345678);
    assert.equal(first.read(0x1800, 4), 0);
    for(let i = 0; i < 100; i++) first.send(0x0107, 1, request(8, i, 1));
    assert.equal(first.count(), 64);
    assert.equal(first.read(0x1800, 4), 0x08006C00);
    first.send(0x0107, 4);
    assert.equal(first.count(), 0);
    first.send(0x0107, 3);
    for(let i = 0; i < 20; i++) first.send(0x0107, 1, request(0xF3, i, 0x34, 0, 0, 0, 0, 0, 0));
    assert.equal(first.count(), 0);
    advance(80);
    assert.equal(first.count(), 16);
});
