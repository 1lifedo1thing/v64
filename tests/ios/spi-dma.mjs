// Synthetic payloads exercise the native driver's SPI1 transmit-DMA mode,
// including its 32-byte callback ring and a refill inside one SPI request.
import assert from "node:assert/strict";
import { AppleSPI } from "../../src/apple/spi.js";
import { AppleCDMA } from "../../src/apple/cdma.js";
import { N90Baseband } from "../../src/apple/n90_baseband.js";
import { N90Mux } from "../../src/apple/n90_mux.js";
import { PDP_ADDRESS, PDP_GATEWAY } from "../../src/apple/cellular_ipv4.js";

const memory = new Uint8Array(256 * 1024), view = new DataView(memory.buffer);
const cpu = {
    mem8: memory, io: { register_mmio() {} },
    ram_offset(address, size) { return address + size <= memory.length ? address : -1; },
    read_blob_physical(address, size) { return memory.subarray(address, address + size); },
    write_blob_physical(bytes, address) { memory.set(bytes, address); },
};
const interrupts = [], sent = [], starts = [];
const dma = new AppleCDMA(cpu, (channel, level) => {
    if(level) interrupts.push([channel, dma.read(channel * 4096 + 0x14)]);
});
const spi = new AppleSPI(cpu, 1, () => {}, (byte, first, length) => {
    sent.push(byte); if(first) starts.push(length); return byte ^ 0xff;
}, dma);
const descriptor = (at, next, flags, address, size) => {
    [next, flags, address, size, 0, 0, 0, 0].forEach((value, i) => view.setUint32(at + 4 * i, value, true));
};
function arm(at, size)
{
    dma.write(0x12004, 0x20082);
    dma.write(0x12008, 0x82100010);
    dma.write(0x1200C, size);
    dma.write(0x12014, at);
    dma.write(0x12000, 0x19);
}
function request(size)
{
    spi.write(0, 13);
    spi.write(0x34, 0);
    spi.write(0x4C, size);
    spi.write(4, 0x4058);
}
const payload = Uint8Array.from({ length: 70019 }, (_, i) => (i * 17 ^ i >>> 8) & 255);
for(const early of [false, true])
{
    dma.reset(); spi.reset(); sent.length = interrupts.length = starts.length = 0;
    memory.set(payload.subarray(0, 19), 0x4000);
    memory.set(payload.subarray(19), 0x8000);
    descriptor(0x100, 0x120, 3, 0x4000, 19);
    descriptor(0x120, 0x140, 0x303, 0x8000, payload.length - 19);
    if(early) arm(0x100, 0x40000000);
    request(payload.length);
    if(!early) arm(0x100, 0x40000000);
    assert.deepEqual(Uint8Array.from(sent), payload);
    assert.deepEqual(starts, [payload.length]);
    assert.deepEqual(interrupts, [[18, 0x140]], "hardware cursor is visible before the callback interrupt");
    assert.equal(dma.read(0x1200C), 0x40000000 - payload.length);
    assert.equal(spi.rx.length, 0, "transmit-only clocks discard the returned bytes");
    spi.shift();
    assert.equal(sent.length, payload.length, "completed DMA cannot replay the SPI request");
    spi.set_state(spi.get_state()); spi.shift();
    assert.equal(sent.length, payload.length, "completed request remains retired after restore");
}
console.log("PASS: SPI1 transmit DMA streams a scattered payload in either request order and retires the native callback ring");

dma.reset(); spi.reset(); sent.length = interrupts.length = starts.length = 0;
const bytes = Uint8Array.of(7, 19, 31, 43, 59, 71, 83, 97);
memory.set(bytes.subarray(0, 3), 0x4000);
memory.set(bytes.subarray(3), 0x8000);
descriptor(0x100, 0x120, 0x103, 0x4000, 3);
descriptor(0x120, 0x140, 0x103, 0x8000, 5);
arm(0x100, bytes.length); request(bytes.length);
assert.deepEqual(sent, [...bytes.subarray(0, 3)]);
assert.deepEqual(interrupts, [[18, 0x120]]);
assert.equal(dma.read(0x1200C), 5);
const dmaState = dma.get_state(), spiState = spi.get_state();
dma.reset(); spi.reset(); dma.set_state(dmaState); spi.set_state(spiState);
spi.shift();
assert.equal(sent.length, 3, "a stopped channel cannot consume the outstanding SPI suffix");
arm(0x120, 5);
assert.deepEqual(sent, [...bytes]);
assert.deepEqual(starts, [bytes.length], "a restored refill continues the same peripheral transaction");
assert.deepEqual(interrupts, [[18, 0x120], [18, 0x140]]);
assert.equal(dma.read(0x1200C), 0);
assert.equal(spi.dma_pending, null);
console.log("PASS: SPI DMA refill and in-flight snapshot preserve byte order, progress and exactly-once completion");

// Legacy PIO-only snapshots predate the extra DMA fields.
spi.set_state(spiState.slice(0, 3));
assert.equal(spi.dma_pending, null);
assert.equal(spi.dma_done, false);
console.log("PASS: SPI snapshots without DMA state retain their PIO registers and FIFOs");

dma.reset();
interrupts.length = 0;
const duplex = new AppleSPI(cpu, 2, () => {}, byte => byte ^ 0xFF, dma);
memory.set(bytes, 0x4000);
memory.fill(0, 0x8000, 0x8000 + bytes.length);
descriptor(0x100, 0x120, 0x303, 0x4000, bytes.length);
descriptor(0x200, 0x220, 0x303, 0x8000, bytes.length);
duplex.write(0, 13);
duplex.write(0x34, bytes.length / 4);
duplex.write(0x4C, bytes.length / 4);
duplex.write(4, 0xD405A);
function arm_duplex(channel, port, at)
{
    const base = channel * 4096;
    dma.write(base + 8, port);
    dma.write(base + 12, bytes.length);
    dma.write(base + 20, at);
    dma.write(base, 0x19);
}
arm_duplex(16, 0x82200010, 0x100);
assert.deepEqual(interrupts, [[16, 0x120]]);
assert.equal(duplex.dma_done, false);
duplex.set_state(duplex.get_state());
arm_duplex(17, 0x82200020, 0x200);
assert.deepEqual(memory.subarray(0x8000, 0x8000 + bytes.length), bytes.map(byte => byte ^ 0xFF));
assert.deepEqual(interrupts, [[16, 0x120], [17, 0x220]]);
assert.equal(duplex.dma_done, true);
console.log("PASS: SPI2 transmit and receive DMA retire independently across a snapshot");

let now = 0;
const pulses = [], wires = {
    inputs: new Map(), outputs: new Map(), clock: { now: () => now },
    pulse(pin) { pulses.push(pin); },
};
const modem = new N90Baseband(wires);
const master = wires.outputs.get(53), slave = wires.inputs.get(12);

function ifx(length, flag, payload = [])
{
    const frame = new Uint8Array(2048);
    frame.set([length, flag, 0, 0, ...payload]);
    return frame.map((byte, i) => modem.exchange(byte, i === 0, frame.length));
}

function wait_for_slave()
{
    assert.equal(slave(), false);
    assert.equal(modem.timer(now), 1);
    assert.equal(slave(), false);
    modem.timer(++now);
    assert.equal(slave(), true);
    assert.equal(pulses.at(-1), 12);
}

master(true);
wait_for_slave();
assert.deepEqual(ifx(0, 0x40).subarray(0, 4), Uint8Array.of(0, 0, 0, 0));
master(false);
wait_for_slave();
master(true);
const unsolicited_edges = pulses.length;
modem.timer(++now);
assert.equal(slave(), true);
assert.equal(pulses.length, unsolicited_edges);
modem.set_state(modem.get_state());
modem.timer(++now);
assert.equal(slave(), false);
modem.timer(++now);
assert.equal(slave(), true);
assert.equal(pulses.length, unsolicited_edges + 1);
assert.deepEqual(ifx(5, 0, [97, 116, 101, 48, 13]).subarray(0, 4), Uint8Array.of(0, 0, 16, 0));
master(false);
wait_for_slave();
master(true);
assert.deepEqual(ifx(0, 0).subarray(0, 10), Uint8Array.of(6, 0, 1, 0, 13, 10, 79, 75, 13, 10));
console.log("PASS: N90 IFX ready handshake, startup credits and modem AT reply");

const mux = new N90Mux(() => new Uint8Array(0));
const sabm = Uint8Array.of(0xF9, 0x03, 0x3F, 0x01, 0x1C, 0xF9);
const ua = Uint8Array.of(0xF9, 0x03, 0x73, 0x01, 0xD7, 0xF9);
assert.equal(mux.receive(sabm.subarray(0, 3)).length, 0);
mux.set_state(mux.get_state());
assert.deepEqual(mux.receive(sabm.subarray(3)), ua);
assert.equal(mux.channels.has(0), true);
const bad_fcs = sabm.slice();
bad_fcs[4] ^= 1;
assert.equal(mux.receive(bad_fcs).length, 0);
const open_data_link = Uint8Array.of(0xF9, 0x07, 0x3F, 0x01, 0xDE, 0xF9);
const data_link_ack = Uint8Array.of(0xF9, 0x07, 0x73, 0x01, 0x15, 0xF9);
const modem_status = Uint8Array.of(0xF9, 0x01, 0xEF, 0x09, 0xE3, 0x05, 0x07, 0x8D, 0x9A, 0xF9);
assert.deepEqual(mux.receive(open_data_link), Uint8Array.of(...data_link_ack, ...modem_status));
assert.deepEqual(mux.receive(open_data_link), data_link_ack);
console.log("PASS: N90 CMUX opens split control frames, checks FCS and reports modem status on each new data link");

const packets = [], network = new Map();
const radio = new N90Baseband(wires, {
    register(name, listener) { network.set(name, listener); },
    send(name, payload) { if(name === "net0-send") packets.push(payload); },
});
const encode = new TextEncoder(), decode = new TextDecoder();
radio.at_reply(encode.encode("AT+CMUX=0,0,0,1500\r"));
radio.mux.receive(sabm);
radio.mux.receive(Uint8Array.of(0xF9, 0x07, 0x3F, 0x01, 0xDE, 0xF9));
radio.mux.receive(Uint8Array.of(0xF9, 0x0B, 0x3F, 0x01, 0x59, 0xF9));
const at = (channel, request) => {
    const reply = radio.mux.receive(radio.mux.send(channel, encode.encode(request + "\r")));
    return decode.decode(reply.subarray(4, -2)).trim();
};
function clock_radio_frame(payload = new Uint8Array(), flags = 0)
{
    const frame = new Uint8Array(2048);
    frame.set([payload.length & 255, (payload.length >>> 8) | flags, 0, 0]);
    frame.set(payload, 4);
    return frame.map((byte, i, bytes) => radio.exchange(byte, i === 0, bytes.length));
}
assert.equal(at(1, "AT+XSIMSTATE?"), "+XSIMSTATE: 0\r\nOK");
assert.equal(at(1, "AT+XSIMSTATE=1"), "OK");
radio.set_state(radio.get_state());
radio.timer(now += 400);
const sim_ready = radio.mux.send(1, encode.encode("\r\n+XSIM: 2\r\n"), true);
const sim_frame = clock_radio_frame();
assert.deepEqual(sim_frame.subarray(4, 4 + sim_ready.length), sim_ready);
assert.equal(at(1, "AT+XSIMSTATE=1"), "OK");
radio.timer(now += 400);
assert.equal(radio.reply.length, 0);
assert.equal(at(1, "AT+XSIMSTATE=0"), "OK");
assert.equal(at(2, "AT+XDRV=5,4,0,0"), "OK");
assert.equal(at(2, "AT+XDRV=14,1,192"), "OK");
assert.equal(at(2, "AT+XDRV=14,4,1"), "OK");
assert.equal(at(2, "AT+XDRV=5,9,4"), "+XDRV: 5,9,0,4,2500,2500\r\nOK");
assert.equal(at(2, "AT+XDRV=5,16,5"), "OK");
radio.timer(now += 99);
assert.equal(radio.reply.length, 0);
radio.set_state(radio.get_state());
radio.timer(++now);
const temperature = radio.mux.send(2, encode.encode("\r\n+XDRVI: 5,17,0,0,2500,2500\r\n"), true);
assert.deepEqual(clock_radio_frame().subarray(4, 4 + temperature.length), temperature);
assert.equal(at(2, "AT+XDRV=5,16,0"), "OK");
radio.timer(now += 5000);
assert.equal(radio.reply.length, 0);
assert.equal(at(2, "AT+XSIGSTR=1"), "OK");
radio.set_state(radio.get_state());
radio.timer(now += 400);
const signal = radio.mux.send(2, encode.encode("\r\n+XSIGSTR: 2,54,39\r\n"), true);
assert.deepEqual(clock_radio_frame().subarray(4, 4 + signal.length), signal);
assert.equal(at(2, "AT+XSIGSTR=0"), "OK");
assert.equal(at(1, "AT+CGDCONT=1,\"IP\",\"internet\""), "OK");
assert.equal(at(1, "AT+CFUN=4"), "OK");
assert.equal(at(1, "AT+CFUN=6"), "OK");
assert.equal(at(1, "AT+CFUN?"), "+CFUN: 4,6\r\nOK");
assert.equal(at(2, 'AT+CGDATA="M-RAW_IP",1'), "ERROR");
assert.equal(at(1, "AT+CFUN=1"), "OK");
assert.match(at(1, 'AT+COPS?'), /"v86",2/);
assert.match(at(1, 'AT+XREG?'), /\+XREG: 0,3/);
const network_status = Uint8Array.of(
    ...radio.mux.send(1, encode.encode('\r\n+CREG: 1,"0001","0001",2\r\n'), true),
    ...radio.mux.send(1, encode.encode('\r\n+CGREG: 1,"0001","0001",2\r\n'), true),
    ...radio.mux.send(1, encode.encode('\r\n+XREG: 3\r\n'), true),
    ...signal,
);
for(const request of ["CREG=2", "CGREG=2", "XREG=1"]) assert.equal(at(1, "AT+" + request), "OK");
assert.equal(at(2, "AT+XSIGSTR=1"), "OK");
radio.timer(now += 400);
assert.deepEqual(clock_radio_frame().subarray(4, 4 + network_status.length), network_status);
assert.equal(at(1, "AT+COPS=0"), "OK");
assert.equal(radio.reply.length, 0);
assert.equal(at(1, "AT+CGREG?"), "+CGREG: 2,2\r\nOK");
assert.equal(at(2, "AT+CGACT=1,1"), "ERROR");
radio.timer(now += 1900);
const searching = Uint8Array.of(
    ...radio.mux.send(1, encode.encode('\r\n+CREG: 1,"0001","0001",2\r\n'), true),
    ...radio.mux.send(1, encode.encode("\r\n+CGREG: 2\r\n"), true),
    ...radio.mux.send(1, encode.encode("\r\n+XREG: 3\r\n"), true),
    ...signal,
);
assert.deepEqual(clock_radio_frame().subarray(4, 4 + searching.length), searching);
radio.set_state(radio.get_state());
radio.timer(now += 2300);
const attached = radio.mux.send(1, encode.encode('\r\n+CGREG: 1,"0001","0001",2\r\n'), true);
assert.deepEqual(clock_radio_frame().subarray(4, 4 + attached.length), attached);
for(const request of ["CREG=0", "CGREG=0", "XREG=0"]) assert.equal(at(1, "AT+" + request), "OK");
assert.equal(at(2, "AT+XSIGSTR=0"), "OK");
assert.equal(at(2, "AT+XDNS=1,1"), "OK");
assert.equal(at(2, "AT+CGACT=1,1"), "OK");
assert.match(at(1, "AT+CGPADDR=1"), /192\.168\.86\.100/);
assert.equal(radio.status().data_active, false);
assert.equal(at(2, 'AT+CGDATA="M-RAW_IP",1'), "CONNECT");
assert.match(at(1, "AT+XDNS?"), /192\.168\.86\.1/);
const ipv4 = Uint8Array.from([0x45, 0, 0, 20, 0, 0, 0, 0, 64, 1, 0, 0, ...PDP_ADDRESS, ...PDP_GATEWAY]);
radio.mux.receive(radio.mux.send(2, ipv4.subarray(0, 12)));
radio.set_state(radio.get_state());
radio.mux.receive(radio.mux.send(2, ipv4.subarray(12)));
assert.equal(packets.length, 1);
assert.deepEqual(packets[0].subarray(14), ipv4);
const response = packets[0].slice();
response.set(PDP_GATEWAY, 14 + 12);
response.set(PDP_ADDRESS, 14 + 16);
network.get("net0-receive")(response);
assert.deepEqual(radio.reply, radio.mux.send(2, response.subarray(14)));
const disable_radio = radio.mux.send(1, encode.encode("AT+CFUN=4\r"));
clock_radio_frame(disable_radio);
assert.deepEqual(radio.reply, Uint8Array.of(
    ...radio.mux.send(1, encode.encode("\r\nOK\r\n")),
    ...radio.mux.send(2, encode.encode("\r\nNO CARRIER\r\n"), true),
    ...radio.mux.send(0, Uint8Array.of(0xE3, 5, 11, 0x0D), true),
));
assert.equal(radio.status().data_active, false);
radio.mux.receive(radio.mux.send(2, ipv4));
network.get("net0-receive")(response);
assert.equal(radio.status().sent, 1);
assert.equal(radio.status().received, 1);
console.log("PASS: N90 CMUX raw IPv4 round trip, fragmented packet snapshot and radio shutdown");

assert.equal(at(1, "AT+CFUN=1"), "OK");
assert.equal(at(2, 'AT+CGDATA="M-RAW_IP",1'), "CONNECT");
assert.equal(at(1, "AT+XDRV=5,16,5"), "OK");
const attention = encode.encode("at\r");
clock_radio_frame(attention);
assert.equal(radio.status().data_active, true);
clock_radio_frame(new Uint8Array(), 0x40);
radio.set_state(radio.get_state());
clock_radio_frame(attention);
assert.equal(radio.status().data_active, false);
assert.deepEqual([...radio.mux.channels], []);
assert.equal(radio.contexts.size, 0);
assert.equal(radio.thermal_due, Infinity);
assert.equal(decode.decode(clock_radio_frame().subarray(4, 10)), "\r\nOK\r\n");
clock_radio_frame(encode.encode("AT+CMUX=0,0,0,1500\r"));
assert.equal(decode.decode(clock_radio_frame(sabm).subarray(4, 10)), "\r\nOK\r\n");
assert.deepEqual(clock_radio_frame().subarray(4, 10), ua);
console.log("PASS: N90 acknowledges a native raw AT recovery probe and renegotiates CMUX");
