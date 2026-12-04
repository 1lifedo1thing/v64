import { USBDevice } from "../usb/usb_device.js";
import {
    ENDPOINT_BULK, ENDPOINT_INTERRUPT, SPEED_HIGH, USB_NAK, USB_STALL, configuration_descriptor,
    device_descriptor, endpoint_descriptor, interface_descriptor,
} from "../usb/usb.js";
import { cellular_ipv4_frame, cellular_ipv4_length, cellular_ipv4_receive } from "./cellular_ipv4.js";
import { N94Dload } from "./n94_dload.js";
import { N94_PRIMARY_QMUX, N94QMI } from "./n94_qmi.js";

const PDP_INTERFACES = [4, 6, 8, 10];
const PDP_ENDPOINTS = PDP_INTERFACES.map(number => number + 1);
// TelephonyCapabilities maps qmux1 through qmux5 to these Mav2 HSIC interfaces.
const QMUX_INTERFACES = [N94_PRIMARY_QMUX, 5, 7, 9, 11];
const QMUX_ENDPOINTS = [4, 6, 8, 10, 13];
const QMI_NOTIFICATION_ENDPOINT = 12;
const DLOAD_ENDPOINT = 1;
const QMUX_IDLE_INTERVAL = 50;
const CDC_INTERFACE_OUT = 0x21;
const CDC_INTERFACE_IN = 0xA1;
const CDC_SEND_COMMAND = 0;
const CDC_GET_RESPONSE = 1;
const CDC_SET_CONTROL_LINE = 0x22;
const CDC_RESPONSE_AVAILABLE = 1;
const MODEM_NOTIFICATION_BYTES = 12;
const USB_PACKET_BYTES = 512;
const MAX_QMUX_MESSAGE = 0x10000;
const MAX_QUEUED_PACKETS = 64;
const GUEST_MAC = Uint8Array.of(0x52, 0x54, 0, 0x86, 0x94, 3);

// Before AMSS is loaded, the iOS 6 updater opens the Qualcomm download
// device. Publishing the composite modem here lets CommCenter open QMI
// clients and reset the chip while the updater is still looking for it.
const DOWNLOAD_USB = {
    device: device_descriptor({ usb: 0x0200, class: 0, subclass: 0, protocol: 0, max_packet0: 64,
        vendor: 0x05C6, product: 0x9008, release: 0, manufacturer: 1, product_string: 2, serial: 0, configurations: 1 }),
    configurations: [configuration_descriptor({ value: 1, attributes: 0x80, max_power: 50, interfaces: 1 }, [
        interface_descriptor({ number: 0, alternate: 0, endpoints: 2, class: 0xFF, subclass: 0xFF, protocol: 0xFF }),
        ...[DLOAD_ENDPOINT, 0x80 | DLOAD_ENDPOINT].map(address =>
            endpoint_descriptor({ address, type: ENDPOINT_BULK, max_packet: USB_PACKET_BYTES, interval: 0 })),
    ])],
    strings: ["Qualcomm, Incorporated", "QHSUSB_DLOAD"],
    endpoints: [DLOAD_ENDPOINT, 0x80 | DLOAD_ENDPOINT],
};

// Both N94 kernels match the Qualcomm composite device and bind one raw-IP
// PDP driver to each of these four interfaces.
export class N94Baseband extends USBDevice
{
    /**
     * @param {function():number=} wall_time
     * @param {function():number=} monotonic_time
     */
    constructor(bus, cdc_qmux = false, wall_time = Date.now, monotonic_time = wall_time)
    {
        const parts = [], endpoints = [];
        const notify_links = new Map();
        const interfaces = cdc_qmux ? 13 : QMUX_INTERFACES.at(-1) + 1;
        for(let number = 0; number < interfaces; number++)
        {
            const qmux = QMUX_ENDPOINTS[QMUX_INTERFACES.indexOf(number)];
            const cdc = cdc_qmux && qmux !== undefined;
            const data = cdc_qmux && (PDP_INTERFACES.includes(number) || number === 12);
            const bulk = number === 12 ? 14 : qmux || number + 1;
            const interrupt = cdc ? qmux : number === N94_PRIMARY_QMUX || cdc_qmux && number === 2 ? QMI_NOTIFICATION_ENDPOINT : 0;
            parts.push(interface_descriptor({ number, alternate: 0, endpoints: (cdc ? 0 : 2) + +!!interrupt,
                class: data ? 0x0A : 0xFF, subclass: data ? 0 : 0xFF, protocol: data ? 0 : 0xFF }));
            if(interrupt)
            {
                const address = 0x80 | interrupt;
                endpoints.push(address);
                parts.push(endpoint_descriptor({ address, type: ENDPOINT_INTERRUPT, max_packet: cdc ? 64 : 8, interval: 8 }));
                if(qmux !== undefined) notify_links.set(interrupt, number);
            }
            if(cdc) continue;
            for(const address of [bulk, 0x80 | bulk])
            {
                endpoints.push(address);
                parts.push(endpoint_descriptor({ address, type: ENDPOINT_BULK, max_packet: USB_PACKET_BYTES, interval: 0 }));
            }
        }
        super({
            name: "N94 MDM6610",
            speeds: [SPEED_HIGH],
            device: device_descriptor({ usb: 0x0200, class: 0, subclass: 0, protocol: 0, max_packet0: 64,
                vendor: 0x05C6, product: 0x9001, release: cdc_qmux ? 0 : 0x0100, manufacturer: cdc_qmux ? 3 : 1, product_string: 2, serial: 0,
                configurations: 1 }),
            configurations: [configuration_descriptor({
                value: 1, attributes: 0xC0, max_power: cdc_qmux ? 25 : 125, interfaces, string_index: cdc_qmux ? 1 : 3,
            }, parts)],
            // The names used by the MDM6610 HSIC firmware's USB configuration.
            strings: cdc_qmux ? ["Qualcomm Configuration", "Qualcomm CDMA Technologies MSM", "Qualcomm, Incorporated"] :
                ["Qualcomm, Incorporated", "Qualcomm CDMA Technologies MSM", "Qualcomm Configuration"],
            endpoints,
        });
        this.bus = bus;
        this.monotonic_time = monotonic_time;
        this.dload = new N94Dload();
        this.qmi = new N94QMI(wall_time, () => this.dload.sahara?.build === "13G37" ? "6.7.00" : "3.4.03");
        this.cdc_qmux = cdc_qmux;
        this.runtime_usb = this.descriptors;
        this.download_usb = { ...this.runtime_usb, ...DOWNLOAD_USB };
        this.select_usb_mode(cdc_qmux);
        this.notify_links = notify_links;
        this.sent = this.received = 0;
        /** @type {!Map<number, !Array<!Uint8Array>>} */ this.output;
        /** @type {!Map<number, !Uint8Array>} */ this.pending;
        /** @type {number} */ this.pdp_endpoint;
        /** @type {!Map<number, !Array<!Uint8Array>>} */ this.control_responses;
        /** @type {!Map<number, number>} */ this.notifications;
        /** @type {!Map<number, number>} */ this.notification_sequences;
        /** @type {!Map<number, number>} */ this.qmux_idle_at;
        bus.register("net0-receive", frame => this.receive_frame(frame));
    }

    select_usb_mode(download)
    {
        this.descriptors = download ? this.download_usb : this.runtime_usb;
        this.endpoint_addresses = this.descriptors.endpoints;
    }

    finish_download()
    {
        // The final Sahara DONE response must reach the updater on endpoint
        // 1 before the HSIC port disconnects the bootloader.
        if(this.descriptors !== this.download_usb || !this.dload.sahara?.ready() ||
            this.output.get(DLOAD_ENDPOINT)?.length) return false;
        this.select_usb_mode(false);
        return true;
    }

    reset()
    {
        super.reset();
        this.dload?.reset_transfer();
        this.output = new Map();
        this.pending = new Map();
        this.pdp_endpoint = 0;
        this.control_responses = new Map();
        this.notifications = new Map();
        this.notification_sequences = new Map();
        this.qmux_idle_at = new Map();
    }

    power_cycle()
    {
        // A USB port reset only re-enumerates the interface. RESET_BB_PMU_L
        // also restarts the modem firmware and clears its radio sessions.
        this.reset();
        this.qmi.reset();
        this.dload.reset();
        this.select_usb_mode(this.cdc_qmux);
        this.sent = this.received = 0;
    }

    receive_frame(frame)
    {
        if(!this.qmi.data_client || !this.configuration) return;
        const ip = cellular_ipv4_receive(frame);
        const paired = PDP_ENDPOINTS[QMUX_INTERFACES.indexOf(this.qmi.pdp_link())] || PDP_ENDPOINTS[0];
        if(ip && this.enqueue(this.pdp_endpoint || paired, ip)) this.received++;
    }

    send_packet(endpoint, ip)
    {
        if(!this.qmi.data_client) return;
        if(this.pdp_endpoint && this.pdp_endpoint !== endpoint) return;
        const frame = cellular_ipv4_frame(GUEST_MAC, ip);
        if(!frame) return;
        this.pdp_endpoint = endpoint;
        this.sent++;
        this.bus.send("net0-send", frame);
    }

    enqueue(endpoint, bytes)
    {
        let queue = this.output.get(endpoint);
        if(!queue) this.output.set(endpoint, queue = []);
        if(queue.length >= MAX_QUEUED_PACKETS) return false;
        queue.push(bytes);
        return true;
    }

    data_in(endpoint, length)
    {
        const link = this.notify_links.get(endpoint);
        if(link !== undefined)
        {
            const count = this.notifications.get(link) || 0;
            if(!count || length < (this.cdc_qmux ? MODEM_NOTIFICATION_BYTES : 8)) return USB_NAK;
            this.notifications.set(link, count - 1);
            if(!this.cdc_qmux) return Uint8Array.of(CDC_INTERFACE_IN, CDC_RESPONSE_AVAILABLE, 0, 0, link, 0, 0, 0);
            // Mav2 includes a little-endian sequence after the CDC header.
            // The native driver uses it to detect lost notifications.
            const sequence = ((this.notification_sequences.get(link) || 0) + 1) >>> 0;
            this.notification_sequences.set(link, sequence);
            const report = Uint8Array.of(CDC_INTERFACE_IN, CDC_RESPONSE_AVAILABLE, 0, 0, link, 0, 4, 0, 0, 0, 0, 0);
            new DataView(report.buffer).setUint32(8, sequence, true);
            return report;
        }
        const queue = this.output.get(endpoint);
        if(!this.cdc_qmux && this.dload.sahara?.ready() && QMUX_ENDPOINTS.includes(endpoint))
        {
            if(this.qmux_idle_completion(endpoint, !!queue?.length)) return new Uint8Array(0);
        }
        if(!queue?.length) return USB_NAK;
        const head = queue[0], bytes = head.subarray(0, Math.min(length, USB_PACKET_BYTES));
        if(bytes.length < head.length || bytes.length === USB_PACKET_BYTES) queue[0] = head.subarray(bytes.length);
        else queue.shift();
        return bytes;
    }

    qmux_idle_completion(endpoint, pending)
    {
        // Complete idle bulk reads before the native driver's queued reads
        // expire too. No QMI message is supplied, and a queued response wins.
        const now = this.monotonic_time(), deadline = this.qmux_idle_at.get(endpoint);
        if(pending || deadline === undefined)
        {
            this.qmux_idle_at.set(endpoint, now + QMUX_IDLE_INTERVAL);
            return false;
        }
        if(now < deadline) return false;
        this.qmux_idle_at.set(endpoint, now + QMUX_IDLE_INTERVAL);
        return true;
    }

    data_out(endpoint, data)
    {
        if(!data.length) return 0;
        if(endpoint === DLOAD_ENDPOINT)
        {
            this.dload.receive(data, response => { this.enqueue(endpoint, response); });
            return 0;
        }
        const pdp = PDP_ENDPOINTS.includes(endpoint);
        const qmux = QMUX_INTERFACES[QMUX_ENDPOINTS.indexOf(endpoint)];
        if(!pdp && (this.cdc_qmux || qmux === undefined)) return 0;
        if(pdp && !this.qmi.data_client) return 0;
        let bytes = data;
        const prior = this.pending.get(endpoint);
        this.pending.delete(endpoint);
        if(prior)
        {
            bytes = new Uint8Array(prior.length + data.length);
            bytes.set(prior);
            bytes.set(data, prior.length);
        }
        const header = pdp ? 20 : 3;
        for(let offset = 0; offset < bytes.length;)
        {
            const rest = bytes.subarray(offset);
            if(rest.length < header) { this.pending.set(endpoint, rest.slice()); break; }
            const length = pdp ? cellular_ipv4_length(rest) : rest[0] === 1 ? (rest[1] | rest[2] << 8) + 1 : 0;
            if(!length || !pdp && (length < 12 || length > MAX_QMUX_MESSAGE)) break;
            if(length > rest.length) { this.pending.set(endpoint, rest.slice()); break; }
            const packet = rest.subarray(0, length);
            if(pdp) this.send_packet(endpoint, packet);
            else this.qmi_request(packet, qmux, endpoint);
            offset += length;
        }
        return 0;
    }

    class_request(setup, data)
    {
        const link = setup.index;
        if(this.descriptors === this.download_usb || !this.configuration || !QMUX_INTERFACES.includes(link) ||
            !this.cdc_qmux && link !== N94_PRIMARY_QMUX)
            return USB_STALL;
        const queue = this.control_responses.get(link);
        if(setup.type === CDC_INTERFACE_OUT)
        {
            if(setup.request === CDC_SET_CONTROL_LINE && !setup.length) return new Uint8Array(0);
            if(setup.request !== CDC_SEND_COMMAND || setup.value || !data || data.length !== setup.length ||
                queue && queue.length >= MAX_QUEUED_PACKETS) return USB_STALL;
            return this.qmi_request(data, link, -link) ? new Uint8Array(0) : USB_STALL;
        }
        if(setup.type === CDC_INTERFACE_IN && setup.request === CDC_GET_RESPONSE && !setup.value)
        {
            // A poll can race the notification. An empty CDC reply has no QMUX header.
            if(!queue?.length) return new Uint8Array(0);
            this.notifications.set(link, Math.min(this.notifications.get(link) || 0, queue.length - 1));
            return queue.shift();
        }
        return USB_STALL;
    }

    queue_qmi(transport, packet)
    {
        if(transport > 0) return this.enqueue(transport, packet);
        const link = -transport || N94_PRIMARY_QMUX;
        let queue = this.control_responses.get(link);
        if(!queue) this.control_responses.set(link, queue = []);
        if(queue.length >= MAX_QUEUED_PACKETS) return false;
        queue.push(packet);
        this.notifications.set(link, (this.notifications.get(link) || 0) + 1);
        return true;
    }

    qmi_request(packet, link, transport)
    {
        const previous = this.qmi.data_client, registered = this.qmi.registered(), mode = this.qmi.mode;
        const reply = this.qmi.request(packet, link, transport);
        if(!reply) return false;
        if(previous !== this.qmi.data_client)
        {
            for(const port of PDP_ENDPOINTS) { this.output.delete(port); this.pending.delete(port); }
            this.pdp_endpoint = 0;
            if(this.qmi.data_client) this.bus.send("net0-mac", "52:54:00:86:94:03");
        }
        const queued = this.queue_qmi(transport, reply);
        if(previous !== this.qmi.data_client)
            for(const [port, report] of this.qmi.bearer_indications(previous)) this.queue_qmi(port, report);
        const xtra = this.qmi.xtra_request_indication();
        if(queued && xtra && this.queue_qmi(xtra[0], xtra[1])) this.qmi.xtra_pending = false;
        const signal_report = this.qmi.signal_subscription_indication(reply);
        if(signal_report) this.queue_qmi(signal_report[0], signal_report[1]);
        if(mode !== this.qmi.mode)
            for(const [port, report] of this.qmi.operating_mode_indications()) this.queue_qmi(port, report);
        if(registered !== this.qmi.registered() || this.qmi.network_selection_completed(reply))
            for(const [port, report] of this.qmi.registration_indications()) this.queue_qmi(port, report);
        return queued;
    }

    has_pending_host_traffic()
    {
        if(!this.configuration) return false;
        for(const count of this.notifications.values()) if(count) return true;
        for(const [endpoint, packets] of this.output) if(endpoint !== DLOAD_ENDPOINT && packets.length) return true;
        return false;
    }

    status()
    {
        return { "configured": this.configuration === 1, "mode": this.qmi.mode,
            "data_active": !!this.qmi.data_client, "sent": this.sent, "received": this.received };
    }

    get_state()
    {
        return [super.get_state(), this.qmi.get_state(), Array.from(this.output, ([ep, queue]) => [ep, queue.map(p => p.slice())]),
            Array.from(this.pending, ([ep, bytes]) => [ep, bytes.slice()]), this.pdp_endpoint, this.sent, this.received,
            Array.from(this.control_responses, ([link, queue]) => [link, queue.map(packet => packet.slice())]),
            Array.from(this.notifications), Array.from(this.notification_sequences), this.dload.get_state(),
            Array.from(this.qmux_idle_at, ([endpoint, at]) => [endpoint, at - this.monotonic_time()]),
            this.descriptors === this.download_usb];
    }

    set_state(state)
    {
        // Older snapshots enumerated the composite device from power-on.
        this.select_usb_mode(state[12] === true);
        super.set_state(state[0]);
        this.qmi.set_state(state[1]);
        this.dload.set_state(state[10]);
        const now = this.monotonic_time();
        this.qmux_idle_at = new Map((state[11] || []).map(([endpoint, delay]) => [endpoint, now + delay]));
        this.notification_sequences = new Map(state[9]);
        this.output = new Map(state[2]);
        this.pending = new Map(state[3]);
        this.pdp_endpoint = state[4]; this.sent = state[5]; this.received = state[6];
        if(Array.isArray(state[8]))
        {
            this.control_responses = new Map(state[7]);
            this.notifications = new Map(state[8]);
        }
        else
        {
            this.control_responses = new Map([[N94_PRIMARY_QMUX, state[7]?.map(packet => packet.slice()) || []]]);
            this.notifications = new Map([[N94_PRIMARY_QMUX, state[8] || 0]]);
        }
        if(this.qmi.data_client) this.bus.send("net0-mac", "52:54:00:86:94:03");
    }
}
