import assert from "node:assert/strict";
import { native_ui_probe } from "./native-ui-probe.js";
import { AppleMultitouch } from "../../src/apple/multitouch.js";

const device = new AppleMultitouch(undefined, undefined, () => Math.floor(performance.now()), 0x56);
device.running = true;
const events = [];
const emulator = {
    add_listener() {}, remove_listener() {},
    async get_diagnostics() { return { clock: { mode: "normal", rate: 1, paused: false } }; },
    bus: { send(name, value) {
        events.push({ name, value });
        if(name === "touch") {
            device.touch_input(value);
            // A real host mouse event can arrive while automation holds a
            // touch. The device must keep the scripted contact's position.
            if(value.touches.length) {
                const contacts = [...device.contacts].map(([id, xy]) => [id, xy.slice()]);
                device.absolute([639, 0, 640, 960]);
                device.click([false, false, false, false]);
                assert.deepEqual([...device.contacts], contacts);
            }
        }
    } },
};
const probe = await native_ui_probe(emulator, {}, async () => {}, { ios: { model: "iPhone4,1", build: "13G37" } });
await probe.drag(90, 575, 550, 575, 100);
assert.equal(events[0].name, "touch");
assert.deepEqual(events[0].value.touches, [[1, 90, 575]]);
assert.deepEqual(events.at(-1).value.touches, []);
assert.equal(device.frames[0][25], 3);
assert.equal(device.frames.at(-1)[25], 7);
assert.ok(device.frames.slice(1, -1).some(frame => frame[25] === 4));
assert.equal(device.contacts.size, 0);
assert.equal(device.host_ids.size, 0);
assert.ok(events.every(event => event.name === "touch"));
await probe.tap(320, 530, 50);
assert.deepEqual(events.at(-2).value.touches, [[1, 320, 530]]);
assert.deepEqual(events.at(-1).value.touches, []);
await assert.rejects(probe.drag(-1, 0, 639, 0, 100), /inside/);
assert.equal(device.contacts.size, 0);
probe.dispose();
console.log("PASS: scripted native contacts keep down/move/up identity, resist host mouse movement, and release on completion");
