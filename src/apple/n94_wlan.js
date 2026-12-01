// BCM4330 USB/HSIC hardware and firmware control, with no emulated AP or network bus.
import { BCMWLANControl } from "./bcm_wlan.js";
import { USBDevice } from "../usb/usb_device.js";
import {
    ENDPOINT_BULK, ENDPOINT_INTERRUPT, SPEED_HIGH, USB_NAK, USB_STALL, configuration_descriptor,
    device_descriptor, endpoint_descriptor, interface_descriptor,
} from "../usb/usb.js";

const INTERRUPT_IN = 0x81;
const DATA_IN = 0x82;
const DATA_OUT = 0x02;
const RDL_GET_STATE = 0;
const RDL_GO = 2;
const RDL_START = 3;
const RDL_GET_VERSION = 5;
const FW_WAITING = 0;
const FW_RECEIVING = 1;
const FW_BAD_HEADER = 2;
const FW_RUNNABLE = 4;
const TRX_MAGIC = 0x30524448;
const TRX_HEADER_BYTES = 28;
const MAX_FIRMWARE_BYTES = 2 * 1024 * 1024;
const HSIC_HEADER_BYTES = 16;
const CDC_HEADER_BYTES = 16;
const BDC_HEADER_BYTES = 4;
const DATA_TAG = 0xA001;
const USB_BULK_PACKET_BYTES = 512;
const MAX_ETHERNET_FRAME = 1518;
const MAX_QUEUED_FRAMES = 64;
const MAX_CONTROL_TRANSFER = 2044;
export const N94_WLAN_MAC = Uint8Array.of(0x52, 0x54, 0, 0x86, 0x94, 1);
const OTP_BASE = 0x18000800;
const product_info = new TextEncoder().encode("s=B2\0P=N94 V=u\0\0\0");
const otp = new Uint8Array(0x2C);
const cis = [0x15, product_info.length + 3, 5, 0, ...product_info, 0xFF, 0xFF];
otp.set(cis);
new DataView(otp.buffer).setUint16(0x2A, ((cis.length + 1) & ~1) * 8, true);

function words_le(...values)
{
    const bytes = new Uint8Array(values.length * 4), view = new DataView(bytes.buffer);
    values.forEach((value, i) => view.setUint32(i * 4, value, true));
    return bytes;
}

function hsic_checksum(view)
{
    let sum = 0;
    for(let at = 0; at < HSIC_HEADER_BYTES; at += 2) sum += view.getUint16(at, true);
    return ~(sum + (sum >>> 16)) & 0xFFFF;
}

function write_hsic_header(bytes, tag, sequence)
{
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    view.setUint16(0, tag, true);
    view.setUint16(4, bytes.length, true);
    view.setUint16(6, sequence, true);
    view.setUint16(2, hsic_checksum(view), true);
}

export class N94WLAN extends USBDevice
{
    constructor()
    {
        const endpoints = [INTERRUPT_IN, DATA_IN, DATA_OUT];
        const config = configuration_descriptor({ value: 1, attributes: 0xA0, max_power: 125, interfaces: 1 }, [
            interface_descriptor({ number: 0, alternate: 0, endpoints: endpoints.length, class: 0xFF, subclass: 2, protocol: 0xFF }),
            endpoint_descriptor({ address: INTERRUPT_IN, type: ENDPOINT_INTERRUPT, max_packet: 16, interval: 4 }),
            endpoint_descriptor({ address: DATA_IN, type: ENDPOINT_BULK, max_packet: 512, interval: 0 }),
            endpoint_descriptor({ address: DATA_OUT, type: ENDPOINT_BULK, max_packet: 512, interval: 0 }),
        ]);
        super({
            name: "N94 BCM4330",
            speeds: [SPEED_HIGH],
            device: device_descriptor({ usb: 0x0200, class: 0xFF, subclass: 0, protocol: 0, max_packet0: 64,
                vendor: 0x0A5C, product: 0xBD19, release: 0x0200, manufacturer: 1, product_string: 2, serial: 0,
                configurations: 1 }),
            configurations: [config],
            strings: ["Broadcom", "BCM4330"],
            endpoints,
        });
        /** @type {boolean} */ this.running;
        /** @type {number} */ this.download_state;
        /** @type {number} */ this.download_size;
        /** @type {number} */ this.download_bytes;
        /** @type {?Uint8Array} */ this.control_reply;
        /** @type {boolean} */ this.control_interrupt;
        /** @type {boolean} */ this.version_probe_done;
        /** @type {number} */ this.control_sequence;
        /** @type {number} */ this.interrupt_sequence;
        /** @type {!Array<!Uint8Array>} */ this.receive_queue;
        /** @type {number} */ this.receive_offset;
        /** @type {number} */ this.receive_sequence;
        /** @type {?Uint8Array} */ this.transmit_packet;
        /** @type {number} */ this.transmit_offset;
        this.firmware = new BCMWLANControl(N94_WLAN_MAC, "wl0: version 5.90.0 (v86 BCM4330)", 7, frame => this.queue_frame(frame));
        this.power_cycle();

    }

    power_cycle()
    {
        this.reset();
        this.running = false;
        this.control_reply = null;
        this.control_interrupt = false;
        this.version_probe_done = false;
        this.control_sequence = 1;
        this.interrupt_sequence = 1;
        this.firmware.reset();
        this.receive_queue = [];
        this.receive_offset = 0;
        this.receive_sequence = 1;
        this.transmit_packet = null;
        this.transmit_offset = 0;
        this.begin_download();
    }

    begin_download()
    {
        this.download_state = FW_WAITING;
        this.download_size = 0;
        this.download_bytes = 0;
    }

    download_status()
    {
        return words_le(this.download_state, this.download_bytes);
    }

    class_request(setup, data)
    {
        if(this.running && setup.index === 0 && setup.value === 0)
        {
            if(setup.type === 0x21 && setup.request === 0) return this.send_command(data);
            if(setup.type === 0xA1 && (setup.request === 0 || setup.request === 1) && this.control_reply)
            {
                const reply = this.control_reply;
                this.control_reply = null;
                this.control_interrupt = false;
                this.version_probe_done = true;
                return reply;
            }
        }
        if(setup.type !== 0xC1) return USB_STALL;
        if(setup.request === 0x11)
        {
            const address = setup.index * 0x10000 + setup.value;
            if(address >= OTP_BASE && address < OTP_BASE + otp.length - 1)
            {
                const index = address - OTP_BASE;
                return words_le(1, address, 2, otp[index] | otp[index + 1] << 8);
            }
            return USB_STALL;
        }
        if(setup.value !== 1 || setup.index !== 0) return USB_STALL;
        switch(setup.request)
        {
            case RDL_GET_VERSION:
                // BCM4330 B2 in the boot ROM, or the firmware's post-boot marker.
                return this.running ? words_le(0xA123, 1) : words_le(0x4330, 2);
            case RDL_START:
                this.begin_download();
                return this.download_status();
            case RDL_GET_STATE:
                return this.download_status();
            case RDL_GO:
                if(this.download_state !== FW_RUNNABLE) return USB_STALL;
                this.running = true;
                return this.download_status();
        }
        return USB_STALL;
    }

    data_out(endpoint, data)
    {
        if(endpoint !== DATA_OUT) return USB_STALL;
        if(this.running) return this.transmit(data);
        if(!data.length) return 0;
        if(this.download_state === FW_WAITING)
        {
            const header = new DataView(data.buffer, data.byteOffset, data.byteLength);
            this.download_size = data.length < TRX_HEADER_BYTES ? 0 : header.getUint32(4, true);
            if(this.download_size < TRX_HEADER_BYTES || this.download_size > MAX_FIRMWARE_BYTES || header.getUint32(0, true) !== TRX_MAGIC)
            {
                this.download_state = FW_BAD_HEADER;
                return 0;
            }
            this.download_state = FW_RECEIVING;
        }
        // The host can append board data and transport padding after the
        // TRX image. Bound the whole download and count all accepted bytes.
        if(![FW_RECEIVING, FW_RUNNABLE].includes(this.download_state) || this.download_bytes + data.length > MAX_FIRMWARE_BYTES)
            return USB_STALL;
        this.download_bytes += data.length;
        if(this.download_bytes >= this.download_size) this.download_state = FW_RUNNABLE;
        return 0;
    }

    queue_frame(frame)
    {
        if(!(frame instanceof Uint8Array) || frame.length < 14 || frame.length > MAX_ETHERNET_FRAME ||
            this.receive_queue.length >= MAX_QUEUED_FRAMES) return;
        const packet = new Uint8Array(HSIC_HEADER_BYTES + BDC_HEADER_BYTES + frame.length);
        write_hsic_header(packet, DATA_TAG, this.receive_sequence++);
        packet[HSIC_HEADER_BYTES] = 0x20; // BDC version 2, interface 0, no checksum offload.
        packet.set(frame, HSIC_HEADER_BYTES + BDC_HEADER_BYTES);
        this.receive_queue.push(packet);
    }

    // The bulk data endpoint has no connected radio peer.
    transmit(data) { return 0; }

    send_command(data)
    {
        if(!data || data.length < CDC_HEADER_BYTES) return USB_STALL;
        const input = new DataView(data.buffer, data.byteOffset, data.byteLength);
        const tag = input.getUint16(0, true);
        const framed = (tag & 0x8000) && input.getUint16(4, true) === data.length && hsic_checksum(input) === 0;
        const offset = framed ? HSIC_HEADER_BYTES : 0;
        const payload = this.firmware.command(data.subarray(offset), MAX_CONTROL_TRANSFER - offset);
        if(!payload) return USB_STALL;
        const reply = new Uint8Array(offset + payload.length);
        if(framed) write_hsic_header(reply, tag, this.version_probe_done ? this.control_sequence++ : 0);
        reply.set(payload, offset);
        this.control_reply = reply;
        this.control_interrupt = true;
        return new Uint8Array(0);
    }

    data_in(endpoint, max_length)
    {
        if(endpoint === (DATA_IN & 15))
        {
            const packet = this.receive_queue[0];
            if(!packet || this.control_reply) return USB_NAK;
            const chunk = packet.subarray(this.receive_offset, this.receive_offset + max_length);
            this.receive_offset += chunk.length;
            if(this.receive_offset === packet.length && chunk.length < USB_BULK_PACKET_BYTES)
            {
                this.receive_queue.shift();
                this.receive_offset = 0;
            }
            return chunk;
        }
        if(endpoint !== (INTERRUPT_IN & 15) || !this.control_interrupt) return USB_NAK;
        this.control_interrupt = false;
        // Boot firmware uses a single response-ready flag before HSIC framing is enabled.
        if(!this.version_probe_done) return Uint8Array.of(1).subarray(0, max_length);
        const notification = new Uint8Array(HSIC_HEADER_BYTES);
        write_hsic_header(notification, 0x9001, this.interrupt_sequence++);
        return notification.subarray(0, max_length);
    }

    status()
    {
        return { "usb_configured": this.configuration !== 0, "firmware_bytes": this.download_bytes,
            "firmware_running": this.running, "radio_enabled": this.firmware.up && !this.firmware.radio_disabled,
            "scan_found": false, "associated": false,
            "control_replies": this.control_sequence, "receive_sequence": this.receive_sequence };
    }

    get_state()
    {
        return [super.get_state(), this.running, this.download_state, this.download_size, this.download_bytes,
            this.control_reply, this.control_interrupt, this.version_probe_done, this.control_sequence, this.interrupt_sequence,
            this.firmware.up, this.firmware.radio_disabled, this.firmware.country, Array.from(this.firmware.variables.entries()), false, false,
            this.receive_queue, this.receive_offset, this.receive_sequence, this.transmit_packet, this.transmit_offset, 1];
    }

    set_state(state)
    {
        super.set_state(state[0]);
        this.running = state[1];
        this.download_state = state[2];
        this.download_size = state[3];
        this.download_bytes = state[4];
        this.control_reply = state[5];
        this.control_interrupt = state[6];
        this.version_probe_done = state[7] ?? false;
        this.control_sequence = state[8] ?? 1;
        this.interrupt_sequence = state[9] ?? 1;
        this.firmware.reset();
        if(state[12] && state[13]) this.firmware.set_state([state[10], state[11], state[12], state[13]]);
        this.receive_queue = state[21] === 1 ? state[16] || [] : [];
        this.receive_offset = state[21] === 1 ? state[17] ?? 0 : 0;
        this.receive_sequence = state[18] ?? 1;
        this.transmit_packet = null;
        this.transmit_offset = 0;
    }
}
