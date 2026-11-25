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
const WLC_GET_MAGIC = 0;
const WLC_GET_VERSION = 1;
const WLC_UP = 2;
const WLC_DOWN = 3;
const WLC_GET_BSSID = 23;
const WLC_GET_SSID = 25;
const WLC_SET_SSID = 26;
const WLC_GET_RADIO = 37;
const WLC_SET_RADIO = 38;
const WLC_GET_PHYTYPE = 39;
const WLC_SCAN = 50;
const WLC_SCAN_RESULTS = 51;
const WLC_DISASSOC = 52;
const WLC_GET_COUNTRY = 83;
const WLC_GET_PM = 85;
const WLC_SET_PM = 86;
const WLC_GET_RSSI = 127;
const WLC_GET_BSS_INFO = 136;
const WLC_GET_VALID_CHANNELS = 217;
const WLC_GET_VAR = 262;
const WLC_SET_VAR = 263;
const BCME_UNSUPPORTED = -23;
const BCME_NOTASSOCIATED = -28;
const WLC_E_SET_SSID = 0;
const WLC_E_LINK = 16;
const WLC_E_SCAN_COMPLETE = 26;
const WLC_E_ESCAN_RESULT = 69;
const WLC_E_STATUS_SUCCESS = 0;
const WLC_E_STATUS_NO_NETWORKS = 3;
const WLC_E_STATUS_ABORT = 4;
const WLC_E_STATUS_PARTIAL = 8;
const CONFIG_VARIABLES = new Set([
    "bus:fl_prio_map", "bus:h2dindx_w_d2hdma", "bus:txglom", "rte_timesync", "pm2_refresh_badiv",
    "vlan_mode", "rssi_event", "chq_event", "event_msgs", "scan_passive_time", "bcn_timeout", "delta_stats_interval",
    "pm2_md_sleep_ext", "mpc", "bcn_li_bcn", "pm2_radio_shutoff_dly", "pm2_bcn_sleep_ret",
    "sleep_between_ps_resend", "roam_conf_aggressive", "sup_wpa",
    "sup_wpa2_eapver", "sup_m3sec_ok", "pkt_filter_mode", "assoc_listen", "assoc_retry_max", "rssi_win",
    "snr_win", "btc_params", "txfail_roamthresh", "pm2_sleep_ret", "scan_home_away_time",
]);
const decoder = new TextDecoder();
const encoder = new TextEncoder();
export const N94_WLAN_MAC = Uint8Array.of(0x52, 0x54, 0, 0x86, 0x94, 1);
const AP_BSSID = Uint8Array.of(0x52, 0x54, 0, 0x86, 0x94, 2);
const AP_SSID = encoder.encode("v86 Wi-Fi");
const AP_CHANNEL = 6;
const CHANSPEC_2G_20 = 0x1000; // Version 2 chanspec, 2.4 GHz, 20 MHz.
const AP_CHANSPEC = CHANSPEC_2G_20 | AP_CHANNEL;
const CHANNELS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const AP_RSSI = -45;
const AP_RATES = [0x82, 0x84, 0x8B, 0x96, 12, 18, 24, 36, 48, 72, 96, 108];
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

function access_point()
{
    const ies = [0, AP_SSID.length, ...AP_SSID, 1, 8, ...AP_RATES.slice(0, 8), 3, 1, AP_CHANNEL,
        50, AP_RATES.length - 8, ...AP_RATES.slice(8)];
    const ie_offset = 128;
    const bytes = new Uint8Array(ie_offset + ies.length), view = new DataView(bytes.buffer);
    view.setUint32(0, 109, true); // wl_bss_info version.
    view.setUint32(4, bytes.length, true);
    bytes.set(AP_BSSID, 8);
    view.setUint16(14, 100, true); // Beacon interval in TUs.
    view.setUint16(16, 1, true); // An infrastructure BSS with open authentication.
    bytes[18] = AP_SSID.length;
    bytes.set(AP_SSID, 19);
    view.setUint32(52, AP_RATES.length, true);
    bytes.set(AP_RATES, 56);
    view.setUint16(72, AP_CHANSPEC, true);
    bytes[76] = 1;
    view.setInt16(78, AP_RSSI, true);
    view.setInt8(80, -95);
    bytes[88] = AP_CHANNEL;
    view.setUint16(116, ie_offset, true);
    view.setUint32(120, ies.length, true);
    view.setInt16(124, 50, true);
    bytes.set(ies, ie_offset);
    return bytes;
}

function scan_results(sync_id, bss)
{
    const bytes = new Uint8Array(12 + (bss?.length || 0)), view = new DataView(bytes.buffer);
    view.setUint32(0, bytes.length, true);
    view.setUint32(4, 109, true);
    if(sync_id === null) view.setUint32(8, bss ? 1 : 0, true);
    else
    {
        view.setUint16(8, sync_id, true);
        view.setUint16(10, bss ? 1 : 0, true);
    }
    if(bss) bytes.set(bss, 12);
    return bytes;
}

// The 13G37 HSIC driver matches the Broadcom 4330 radio by VID/PID
// and binds interface zero of its first configuration.
export class N94WLAN extends USBDevice
{
    constructor(bus)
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
        this.bus = bus;
        /** @type {boolean} */ this.running;
        /** @type {number} */ this.download_state;
        /** @type {number} */ this.download_size;
        /** @type {number} */ this.download_bytes;
        /** @type {?Uint8Array} */ this.control_reply;
        /** @type {boolean} */ this.control_interrupt;
        /** @type {boolean} */ this.version_probe_done;
        /** @type {number} */ this.control_sequence;
        /** @type {number} */ this.interrupt_sequence;
        /** @type {boolean} */ this.up;
        /** @type {number} */ this.radio_disabled;
        /** @type {!Uint8Array} */ this.country;
        /** @type {!Map<string, !Uint8Array>} */ this.variables;
        /** @type {boolean} */ this.associated;
        /** @type {boolean} */ this.scan_found;
        /** @type {!Array<!Uint8Array>} */ this.receive_queue;
        /** @type {number} */ this.receive_offset;
        /** @type {number} */ this.receive_sequence;
        /** @type {?Uint8Array} */ this.transmit_packet;
        /** @type {number} */ this.transmit_offset;
        this.power_cycle();
        bus.register("net0-receive", frame => {
            if(this.associated && this.up && !this.radio_disabled) this.queue_frame(frame);
        }, this);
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
        this.up = false;
        this.radio_disabled = 0;
        this.associated = false;
        this.scan_found = false;
        this.receive_queue = [];
        this.receive_offset = 0;
        this.receive_sequence = 1;
        this.transmit_packet = null;
        this.transmit_offset = 0;
        this.country = Uint8Array.of(88, 88, 0, 0); // Worldwide regulatory domain.
        this.variables = new Map();
        this.variables.set("scan_home_away_time", words_le(100));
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
        if(this.download_state !== FW_RECEIVING || this.download_bytes + data.length > this.download_size)
            return USB_STALL;
        this.download_bytes += data.length;
        if(this.download_bytes === this.download_size) this.download_state = FW_RUNNABLE;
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

    firmware_event(type, status, flags = 0, payload = new Uint8Array(0))
    {
        // Broadcom firmware appends two zero bytes after the event data.
        const frame = new Uint8Array(72 + payload.length + 2), view = new DataView(frame.buffer);
        frame.set(N94_WLAN_MAC);
        frame.set(AP_BSSID, 6);
        view.setUint16(12, 0x886C);
        view.setUint16(14, 0x8001); // Broadcom long vendor subtype.
        view.setUint16(16, frame.length - 18);
        frame.set([0, 0x10, 0x18], 19);
        view.setUint16(22, 1); // wl_event_msg.
        view.setUint16(24, 2);
        view.setUint16(26, flags);
        view.setUint32(28, type);
        view.setUint32(32, status);
        view.setUint32(44, payload.length);
        frame.set(AP_BSSID, 48);
        frame.set(encoder.encode("wl0"), 54);
        frame.set(payload, 72);
        this.queue_frame(frame);
    }

    scan(body, extended)
    {
        const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
        const params = extended ? 8 : 0;
        if(body.length < params + 36) return false;
        const ssid_length = view.getUint32(params, true);
        const ssid = decoder.decode(body.subarray(params + 4, params + 4 + Math.min(ssid_length, 32)));
        let channel_count = body.length >= params + 64 ? view.getUint16(params + 60, true) : 0;
        channel_count = Math.min(channel_count, Math.max(0, (body.length - params - 64) >>> 1));
        let scans_channel = !channel_count;
        for(let i = 0; !scans_channel && i < channel_count; i++)
            scans_channel = body[params + 64 + i * 2] === AP_CHANNEL;
        this.scan_found = this.up && !this.radio_disabled && scans_channel && (!ssid_length || ssid === "v86 Wi-Fi");
        if(extended)
        {
            const sync_id = view.getUint16(6, true);
            const aborted = view.getUint16(4, true) === 3;
            if(this.scan_found && !aborted)
                this.firmware_event(WLC_E_ESCAN_RESULT, WLC_E_STATUS_PARTIAL, 0, scan_results(sync_id, access_point()));
            this.firmware_event(WLC_E_ESCAN_RESULT, aborted ? WLC_E_STATUS_ABORT : WLC_E_STATUS_SUCCESS, 0, scan_results(sync_id, null));
        }
        else this.firmware_event(WLC_E_SCAN_COMPLETE, WLC_E_STATUS_SUCCESS);
        return true;
    }

    join(body)
    {
        if(body.length < 36) return false;
        const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
        const ssid_length = view.getUint32(0, true);
        if(!ssid_length) { this.disassociate(); return true; }
        const matches = ssid_length === AP_SSID.length && AP_SSID.every((byte, i) => body[i + 4] === byte);
        if(!matches || !this.up || this.radio_disabled)
        {
            this.firmware_event(WLC_E_SET_SSID, WLC_E_STATUS_NO_NETWORKS);
            return true;
        }
        this.associated = true;
        this.bus.send("net0-mac", "52:54:00:86:94:01");
        this.firmware_event(WLC_E_LINK, WLC_E_STATUS_SUCCESS, 1);
        this.firmware_event(WLC_E_SET_SSID, WLC_E_STATUS_SUCCESS);
        return true;
    }

    disassociate()
    {
        if(!this.associated) return;
        this.associated = false;
        this.receive_queue.length = 0;
        this.receive_offset = 0;
        this.transmit_packet = null;
        this.firmware_event(WLC_E_LINK, WLC_E_STATUS_SUCCESS);
    }

    transmit(data)
    {
        if(!data.length) return 0;
        if(!this.transmit_packet)
        {
            if(data.length < HSIC_HEADER_BYTES) return 0;
            const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
            const length = view.getUint16(4, true);
            if(view.getUint16(0, true) !== DATA_TAG || hsic_checksum(view) !== 0 ||
                length < HSIC_HEADER_BYTES + BDC_HEADER_BYTES + 14 ||
                length > HSIC_HEADER_BYTES + BDC_HEADER_BYTES + MAX_ETHERNET_FRAME) return 0;
            this.transmit_packet = new Uint8Array(length);
            this.transmit_offset = 0;
        }
        const packet = this.transmit_packet;
        const count = Math.min(data.length, packet.length - this.transmit_offset);
        packet.set(data.subarray(0, count), this.transmit_offset);
        this.transmit_offset += count;
        if(this.transmit_offset !== packet.length)
        {
            if(data.length < USB_BULK_PACKET_BYTES) this.transmit_packet = null;
            return 0;
        }
        this.transmit_packet = null;
        const header = packet.subarray(HSIC_HEADER_BYTES, HSIC_HEADER_BYTES + BDC_HEADER_BYTES);
        const offset = HSIC_HEADER_BYTES + BDC_HEADER_BYTES + header[3] * 4;
        if(this.associated && this.up && !this.radio_disabled && header[0] >>> 4 === 2 &&
            (header[2] & 15) === 0 && packet.length >= offset + 14)
        {
            this.bus.send("net0-send", packet.subarray(offset));
        }
        return 0;
    }

    send_command(data)
    {
        if(!data || data.length < CDC_HEADER_BYTES) return USB_STALL;
        const input = new DataView(data.buffer, data.byteOffset, data.byteLength);
        const tag = input.getUint16(0, true);
        const framed = (tag & 0x8000) && input.getUint16(4, true) === data.length && hsic_checksum(input) === 0;
        const offset = framed ? HSIC_HEADER_BYTES : 0;
        if(data.length < offset + CDC_HEADER_BYTES) return USB_STALL;
        const command = input.getUint32(offset, true);
        const length = input.getUint32(offset + 4, true) & 0xFFFF;
        const flags = input.getUint32(offset + 8, true);
        const body = data.subarray(offset + CDC_HEADER_BYTES);
        const end = body.indexOf(0);
        const variable = end >= 0 && (command === WLC_GET_VAR || command === WLC_SET_VAR) ? decoder.decode(body.subarray(0, end)) : "";
        let payload = null;
        let error = BCME_UNSUPPORTED;
        if(command === WLC_GET_MAGIC) payload = words_le(0x14E46C77);
        if(command === WLC_GET_VERSION) payload = words_le(2);
        if(command === WLC_GET_PHYTYPE) payload = words_le(7); // 802.11n single-stream LCN PHY.
        if(command === WLC_GET_RADIO) payload = words_le(this.radio_disabled);
        if(command === WLC_SET_RADIO && body.length >= 4)
        {
            const setting = input.getUint32(offset + CDC_HEADER_BYTES, true);
            const mask = setting >>> 16;
            this.radio_disabled = (this.radio_disabled & ~mask) | (setting & mask);
            if(this.radio_disabled) this.disassociate();
            payload = new Uint8Array(0);
        }
        if(command === WLC_UP || command === WLC_DOWN)
        {
            this.up = command === WLC_UP;
            if(!this.up) this.disassociate();
            payload = new Uint8Array(0);
        }
        if(command === WLC_GET_COUNTRY) payload = this.country;
        if(command === WLC_GET_VALID_CHANNELS) payload = words_le(CHANNELS.length, ...CHANNELS);
        if(command === WLC_SCAN && this.scan(body, false)) payload = new Uint8Array(0);
        if(command === WLC_SCAN_RESULTS) payload = scan_results(null, this.scan_found ? access_point() : null);
        if(command === WLC_SET_VAR && variable === "escan" && this.scan(body.subarray(end + 1), true)) payload = new Uint8Array(0);
        if(command === WLC_SET_SSID && this.join(body)) payload = new Uint8Array(0);
        if(command === WLC_SET_VAR && (variable === "join" || variable === "bsscfg:join") &&
            this.join(body.subarray(end + 1 + (variable === "bsscfg:join" ? 4 : 0)))) payload = new Uint8Array(0);
        if(command === WLC_DISASSOC)
        {
            this.disassociate();
            payload = new Uint8Array(0);
        }
        if(command === WLC_GET_BSSID) payload = this.associated ? AP_BSSID : new Uint8Array(6);
        if(command === WLC_GET_SSID)
        {
            payload = new Uint8Array(36);
            if(this.associated) { payload[0] = AP_SSID.length; payload.set(AP_SSID, 4); }
        }
        if(command === WLC_GET_RSSI || command === WLC_GET_BSS_INFO)
        {
            error = BCME_NOTASSOCIATED;
            if(this.associated)
            {
                payload = command === WLC_GET_RSSI ? words_le(AP_RSSI) : new Uint8Array(4 + access_point().length);
                if(command === WLC_GET_BSS_INFO)
                {
                    payload.set(words_le(length));
                    payload.set(access_point(), 4);
                }
            }
        }
        if(command === WLC_GET_VAR && variable === "chanspec") payload = words_le(AP_CHANSPEC);
        if(command === WLC_GET_VAR && variable === "chanspecs")
            payload = words_le(CHANNELS.length, ...CHANNELS.map(channel => CHANSPEC_2G_20 | channel));
        if(command === WLC_GET_PM) payload = this.variables.get("pm") ?? words_le(0);
        if(command === WLC_SET_PM && body.length === 4)
        {
            this.variables.set("pm", body.slice());
            payload = new Uint8Array(0);
        }
        if(command === WLC_GET_VAR && variable === "ver") payload = encoder.encode("wl0: version 5.90.0 (v86 BCM4330)\0");
        if(command === WLC_GET_VAR && variable === "cap") payload = encoder.encode("sta 11n\0");
        if(command === WLC_GET_VAR && variable === "cur_etheraddr") payload = N94_WLAN_MAC;
        if(command === WLC_GET_VAR && this.variables.has(variable)) payload = this.variables.get(variable);
        if(command === WLC_SET_VAR && CONFIG_VARIABLES.has(variable) && end >= 0)
        {
            this.variables.set(variable, body.slice(end + 1));
            payload = new Uint8Array(0);
        }
        const success = payload !== null;
        const result = new Uint8Array(success ? Math.min(length, MAX_CONTROL_TRANSFER - offset - CDC_HEADER_BYTES) : 0);
        if(payload) result.set(payload.subarray(0, result.length));
        const header = words_le(command, result.length, success ? flags & ~1 : flags | 1, success ? 0 : error);
        const reply = new Uint8Array(offset + header.length + result.length);
        if(framed) write_hsic_header(reply, tag, this.version_probe_done ? this.control_sequence++ : 0);
        reply.set(header, offset);
        reply.set(result, offset + header.length);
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
            "firmware_running": this.running, "radio_enabled": this.up && !this.radio_disabled,
            "scan_found": this.scan_found, "associated": this.associated,
            "control_replies": this.control_sequence, "receive_sequence": this.receive_sequence };
    }

    get_state()
    {
        return [super.get_state(), this.running, this.download_state, this.download_size, this.download_bytes,
            this.control_reply, this.control_interrupt, this.version_probe_done, this.control_sequence, this.interrupt_sequence,
            this.up, this.radio_disabled, this.country, Array.from(this.variables.entries()), this.associated, this.scan_found,
            this.receive_queue, this.receive_offset, this.receive_sequence, this.transmit_packet, this.transmit_offset];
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
        this.up = state[10] ?? false;
        this.radio_disabled = state[11] ?? 0;
        if(state[12]) this.country = state[12];
        if(state[13]) this.variables = new Map(state[13]);
        this.associated = state[14] ?? false;
        this.scan_found = state[15] ?? false;
        this.receive_queue = state[16] || [];
        this.receive_offset = state[17] ?? 0;
        this.receive_sequence = state[18] ?? 1;
        this.transmit_packet = state[19] || null;
        this.transmit_offset = state[20] ?? 0;
        if(this.associated) this.bus.send("net0-mac", "52:54:00:86:94:01");
    }
}
