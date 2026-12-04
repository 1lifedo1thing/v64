import { PDP_ADDRESS, PDP_GATEWAY, PDP_MTU } from "./cellular_ipv4.js";
import { TEST_ICCID, TEST_IMEI, TEST_IMSI, TEST_OPERATOR, TEST_PLMN, TEST_SIM_FILES } from "./cellular_sim.js";

export const N94_PRIMARY_QMUX = 3;

// QMUX control, Device Management, Network Access and Wireless Data
// messages for the N94 virtual UMTS modem. TLVs follow libqmi's service
// definitions. UE addresses in WDS messages are little-endian integers.

const CTL = 0, WDS = 1, DMS = 2, NAS = 3, QOS = 4, WMS = 5, PDS = 6, VOICE = 9, CAT = 10, UIM = 0x0B, PBM = 0x0C;
const AUDIO = 0xE1, BSP = 0xE2, AWD = 0xE4;
// Stock CommCenter opens these services as part of its bring-up. Each
// service still reports unsupported commands individually.
const ADDITIONAL_CLIENT_SERVICES = new Set([QOS, WMS, VOICE, CAT, PBM, AUDIO, BSP, AWD]);
const PDS_VERSION = [1, 0];
const DEFAULT_XTRA_OPTIONS = [[0x10, [0, 0, 0]], [0x14, [0, 0]]];
const VERSIONS = [[CTL, 1, 5], [WDS, 1, 4], [DMS, 1, 3], [NAS, 1, 8], [PDS, ...PDS_VERSION], [UIM, 1, 0]];
const ONLINE = 0, LOW_POWER = 1, OFFLINE = 3, SHUTTING_DOWN = 5, PERSISTENT_LOW_POWER = 6, MODE_ONLY_LOW_POWER = 7;
const INVALID_ARGUMENT = 48, INVALID_CLIENT = 7, UNSUPPORTED = 94, NO_NETWORK = 13, OUT_OF_CALL = 15, NOT_PROVISIONED = 16, NO_FREE_CLIENT = 5;
const RAW_IP = 2, IPV4 = 4, UMTS = 5;
// WCDMA has separate enumerations for NAS radio interfaces and data capabilities.
const NAS_WCDMA_CAPABILITY = 5, NAS_WCDMA_PREFERENCE = 1 << 3;
const NAS_SCAN_UMTS = 1 << 1;
const NAS_NETWORK_HOME_PREFERRED = 0x65; // Serving, home, allowed, and preferred.
const WCDMA_RSSI = 62, WCDMA_ECIO = 12; // Absolute dBm and half-dB units, respectively.
const SIERRA_MODE = new Map([[ONLINE, 5], [OFFLINE, 2], [SHUTTING_DOWN, 0]]);
const SIERRA_LOW_POWER = 6, SIERRA_WCDMA = 5;
const UIM_READY = 0, UIM_PIN_DISABLED = 3, UIM_CARD_STATUS_EVENTS = 1;
const WDS_3GPP = 2, WDS_WCDMA = 1 << 0, WDS_NO_BEARER = 1 << 15;
const MAX_CLIENT = 254;
const GPS_EPOCH = Date.UTC(1980, 0, 6);
const encoder = new TextEncoder();
const network_name = encoder.encode(TEST_OPERATOR);
const plmn = [1, 0, 1, 0, network_name.length, ...network_name]; // 001-01 test network.
const system_plmn = [...encoder.encode(TEST_PLMN), 255]; // A two-digit MNC ends in 0xff.
const usim_aid = [0xA0, 0, 0, 0, 0x87, 0x10, 0x02];
const uim_card = [
    0, 0, 255, 255, 255, 255, 255, 255, // First application is the primary GW subscription.
    1, 1, UIM_PIN_DISABLED, 3, 10, 0, 1, // One present card with one application.
    2, 7, 2, 0, 0, 0, usim_aid.length, ...usim_aid, // Ready USIM application.
    0, UIM_PIN_DISABLED, 3, 10, UIM_PIN_DISABLED, 3, 10,
];

function u32(value)
{
    return [value & 255, value >>> 8 & 255, value >>> 16 & 255, value >>> 24];
}

function wds_bearer(active)
{
    return [WDS_3GPP, ...u32(active ? WDS_WCDMA : WDS_NO_BEARER), ...u32(0)];
}

function uim_session(session)
{
    return session && session.length >= 2 && session[1] === session.length - 2;
}

function uim_file(fields, attributes)
{
    const file = fields.get(2);
    if(!uim_session(fields.get(1)) || !file || file.length < 3 || file[2] !== file.length - 3) return INVALID_ARGUMENT;
    if(fields.has(0x10)) return UNSUPPORTED;
    const read = fields.get(3);
    if(!attributes && read?.length !== 4) return INVALID_ARGUMENT;
    if(!attributes && fields.get(0x11)?.[0]) return UNSUPPORTED;
    const bytes = TEST_SIM_FILES.get(file[0] | file[1] << 8);
    if(!bytes) return [[0x10, [0x6A, 0x82]]];
    if(attributes)
    {
        // The supported test SIM files are transparent and read-only.
        return [[0x10, [0x90, 0]], [0x11, [bytes.length, 0, file[0], file[1], 0, 0, 0, 0, 0,
            0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0]]];
    }
    const offset = read[0] | read[1] << 8, count = (read[2] | read[3] << 8) || bytes.length - offset;
    if(offset >= bytes.length || offset + count > bytes.length) return [[0x10, [0x6B, 0]]];
    return [[0x10, [0x90, 0]], [0x11, [count, 0, ...bytes.subarray(offset, offset + count)]]];
}

function read_qmux(packet)
{
    if(packet.length < 12 || packet[0] !== 1 || packet[3] !== 0 || packet[6] !== 0) return null;
    const v = new DataView(packet.buffer, packet.byteOffset, packet.length);
    const service = packet[4], id_at = service === CTL ? 8 : 9;
    const start = id_at + 4;
    if(v.getUint16(1, true) + 1 !== packet.length || start > packet.length ||
        v.getUint16(id_at + 2, true) + start !== packet.length) return null;
    const fields = new Map();
    for(let at = start; at < packet.length;)
    {
        if(at + 3 > packet.length) return null;
        const type = packet[at], size = v.getUint16(at + 1, true);
        const end = at + 3 + size;
        if(end > packet.length || fields.has(type)) return null;
        fields.set(type, packet.subarray(at + 3, end));
        at = end;
    }
    const transaction = service === CTL ? packet[7] : v.getUint16(7, true);
    return { service, client: packet[5], transaction, id: v.getUint16(id_at, true), fields };
}

function write_qmux(service, client, transaction, id, values, indication = false)
{
    const size = values.reduce((sum, [, value]) => sum + 3 + value.length, 0);
    const id_at = service === CTL ? 8 : 9, start = id_at + 4;
    const out = new Uint8Array(start + size), v = new DataView(out.buffer);
    out[0] = 1;
    v.setUint16(1, out.length - 1, true);
    out.set([0x80, service, client, indication ? 4 : service === CTL ? 1 : 2], 3);
    out[7] = transaction & 255;
    if(service !== CTL) out[8] = transaction >>> 8;
    v.setUint16(id_at, id, true);
    v.setUint16(id_at + 2, size, true);
    let at = start;
    for(const [type, value] of values)
    {
        out[at] = type;
        v.setUint16(at + 1, value.length, true);
        out.set(value, at + 3);
        at += 3 + value.length;
    }
    return out;
}

export class N94QMI
{
    /**
     * @param {function():number=} wall_time
     * @param {function():string=} firmware_revision
     */
    constructor(wall_time = Date.now, firmware_revision = () => "3.4.03")
    {
        this.wall_time = wall_time;
        this.firmware_revision = firmware_revision;
        /** @type {!Map<number, number>} */ this.clients;
        /** @type {!Map<number, number>} */ this.serving_reports;
        /** @type {!Map<number, number>} */ this.system_reports;
        /** @type {!Map<number, number>} */ this.mode_reports;
        /** @type {!Map<number, !Array<number>>} */ this.signal_reports;
        /** @type {!Map<number, !Array<number>>} */ this.bearer_reports;
        /** @type {boolean} */ this.manual_network_selection;
        /** @type {number} */ this.mode;
        /** @type {number} */ this.power_save_mode;
        /** @type {number} */ this.data_client;
        /** @type {number} */ this.pds_enabled;
        /** @type {!Array<number>} */ this.pds_nmea;
        /** @type {number} */ this.pds_auto_tracking;
        /** @type {!Map<number, number>} */ this.xtra_clients;
        /** @type {boolean} */ this.xtra_pending;
        /** @type {!Map<number, !Array<number>>} */ this.xtra_options;
        /** @type {!Map<number, !Array<number>>} */ this.navigation_options;
        /** @type {number} */ this.dpo_default = 0;
        /** @type {number} */ this.dpo;
        this.reset();
    }

    reset()
    {
        this.clients = new Map();
        this.serving_reports = new Map();
        this.system_reports = new Map();
        this.mode_reports = new Map();
        this.signal_reports = new Map();
        this.bearer_reports = new Map();
        if(this.mode !== PERSISTENT_LOW_POWER) this.mode = OFFLINE;
        this.power_save_mode = 0;
        this.manual_network_selection = false;
        this.data_client = 0;
        this.pds_enabled = 0;
        this.pds_nmea = [0, 0, 0];
        this.pds_auto_tracking = 0;
        this.xtra_clients = new Map();
        this.xtra_pending = false;
        this.xtra_options = new Map(DEFAULT_XTRA_OPTIONS);
        this.navigation_options = new Map();
        this.dpo = this.dpo_default;
    }

    request(packet, link = N94_PRIMARY_QMUX, transport = 0)
    {
        const request = read_qmux(packet);
        if(!request) return null;
        const { service, client, id, transaction, fields } = request;
        const values = service === CTL && !client ? this.control(id, fields, link, transport) :
            this.clients.get(service << 8 | client) === link ? this.service(service, client, id, fields, transport) : INVALID_CLIENT;
        const error = typeof values === "number" ? values : 0;
        const response = [[2, [error ? 1 : 0, 0, error & 255, error >>> 8]], ...(error ? [] : values)];
        return write_qmux(service, client, transaction, id, response);
    }

    control(id, fields, link, transport)
    {
        const argument = fields.get(1);
        switch(id)
        {
            case 0x20: return argument?.length === 1 ? [[1, [argument[0], 0]]] : INVALID_ARGUMENT;
            case 0x21: return [[1, [VERSIONS.length, ...VERSIONS.flatMap(([service, major, minor]) => [service, major, 0, minor, 0])]]];
            case 0x22:
            {
                const service = argument?.[0];
                if(argument?.length !== 1 || !service || !(ADDITIONAL_CLIENT_SERVICES.has(service) || VERSIONS.some(entry => entry[0] === service)))
                    return UNSUPPORTED;
                for(let client = 1; client <= MAX_CLIENT; client++)
                {
                    const key = service << 8 | client;
                    if(this.clients.has(key)) continue;
                    this.clients.set(key, link);
                    // NAS serves registration changes by default until the client opts out.
                    if(service === NAS) this.serving_reports.set(client, transport);
                    return [[1, [service, client]]];
                }
                return NO_FREE_CLIENT;
            }
            case 0x23:
            {
                if(argument?.length !== 2) return INVALID_ARGUMENT;
                const key = argument[0] << 8 | argument[1];
                if(this.clients.get(key) !== link) return INVALID_CLIENT;
                this.clients.delete(key);
                if(argument[0] === NAS) this.clear_nas_reports(argument[1]);
                if(argument[0] === DMS) this.mode_reports.delete(argument[1]);
                if(argument[0] === PDS) this.xtra_clients.delete(argument[1]);
                if(argument[0] === WDS)
                {
                    this.bearer_reports.delete(argument[1]);
                    if(this.data_client === argument[1]) this.data_client = 0;
                }
                return [[1, argument]];
            }
            case 0x26:
                return fields.get(0x10)?.[0] === 1 ? UNSUPPORTED : [[0x10, [RAW_IP, 0]]];
            case 0x27:
                if(this.pdp_link() === link) this.data_client = 0;
                for(const [key, client_link] of this.clients)
                {
                    if(client_link !== link) continue;
                    this.clients.delete(key);
                    if(key >>> 8 === NAS) this.clear_nas_reports(key & 255);
                    if(key >>> 8 === PDS) this.xtra_clients.delete(key & 255);
                    if(key >>> 8 === DMS) this.mode_reports.delete(key & 255);
                    if(key >>> 8 === WDS) this.bearer_reports.delete(key & 255);
                }
                return [];
            case 0x2A:
                if(argument?.length !== 4) return INVALID_ARGUMENT;
                // The QMUX power-save policy is independent of DMS RF power.
                this.power_save_mode = new DataView(argument.buffer, argument.byteOffset, 4).getUint32(0, true);
                return [];
            case 0x2B: return [[1, u32(this.power_save_mode)]];
            default: return UNSUPPORTED;
        }
    }

    service(service, client, id, fields, transport)
    {
        const online = this.mode === ONLINE;
        if(service === BSP && !fields.size)
        {
            // Release Reset Detect is idempotent. The virtual modem already
            // released the line when its hardware boot interval elapsed.
            if(id === 0x8802) return [];
            // BSP puts the serial number before the chip ID. CommCenter
            // reverses the first word into BasebandSerialNumber, then reads
            // the second as BasebandChipID. Keep the empty DLOAD serial fuse
            // and use the MDM6610 chip ID from the Trek manifest.
            if(id === 0xB001) return [[1, [...u32(0), ...u32(0x5A00E1)]]];
        }
        if(service === PDS) return this.position_service(client, id, fields, transport);
        if(service === UIM)
        {
            switch(id)
            {
                case 0x20: return uim_file(fields, false);
                case 0x24: return uim_file(fields, true);
                case 0x2A:
                {
                    const info = fields.get(2);
                    if(!uim_session(fields.get(1)) || !info || info.length < 4 || info[0] > 1 || info[1] > 1)
                        return INVALID_ARGUMENT;
                    const files = info[2] | info[3] << 8;
                    let at = 4;
                    for(let i = 0; i < files; i++)
                    {
                        if(at + 3 > info.length) return INVALID_ARGUMENT;
                        at += 3 + info[at + 2];
                    }
                    // The read-only card has no file refresh to report.
                    return at === info.length ? [] : INVALID_ARGUMENT;
                }
                case 0x2E:
                {
                    const mask = fields.get(1);
                    if(mask?.length !== 4) return INVALID_ARGUMENT;
                    // The virtual SIM is fixed and has no SAP or secondary slots.
                    return [[0x10, u32(mask[0] & UIM_CARD_STATUS_EVENTS)]];
                }
                case 0x2F: return [[0x10, uim_card]];
                default: return UNSUPPORTED;
            }
        }
        if(service === DMS)
        {
            switch(id)
            {
                case 0x00:
                    this.mode_reports.delete(client);
                    return [];
                case 0x01:
                {
                    const report = fields.get(0x14);
                    if(!report) return [];
                    if(report.length !== 1 || report[0] > 1) return INVALID_ARGUMENT;
                    if(report[0]) this.mode_reports.set(client, transport);
                    else this.mode_reports.delete(client);
                    return [];
                }
                case 0x20: return [[1, [...u32(384000), ...u32(2000000), 2, 1, 1, UMTS]]];
                case 0x21: return [[1, encoder.encode("Qualcomm")]];
                case 0x22: return [[1, encoder.encode("MDM6610")]];
                case 0x23: return [[1, encoder.encode(this.firmware_revision())]];
                case 0x24: return NOT_PROVISIONED; // The local test SIM has no telephone number.
                case 0x25: return [[0x11, encoder.encode(TEST_IMEI)]];
                case 0x2B: return [[0x11, [UIM_PIN_DISABLED, 3, 10]], [0x12, [UIM_PIN_DISABLED, 3, 10]]];
                case 0x2D: return [[1, [this.mode]]];
                case 0x2E:
                {
                    const mode = fields.get(1)?.[0];
                    if(fields.get(1)?.length !== 1 ||
                        ![ONLINE, LOW_POWER, OFFLINE, SHUTTING_DOWN, PERSISTENT_LOW_POWER, MODE_ONLY_LOW_POWER].includes(mode))
                        return INVALID_ARGUMENT;
                    this.mode = mode;
                    if(mode !== ONLINE) this.data_client = 0;
                    return [];
                }
                case 0x2F:
                {
                    // QMI device time uses six bytes of 1.25 ms ticks and a
                    // two-byte clock source. The optional system time is in ms.
                    const elapsed = Math.max(0, Math.floor(this.wall_time() - GPS_EPOCH));
                    const ticks = Math.floor(elapsed / 1.25);
                    const device_time = [...u32(ticks), ...u32(Math.floor(ticks / 0x100000000)).slice(0, 2), 0, 0];
                    return [[1, device_time], [0x10, [...u32(elapsed), ...u32(Math.floor(elapsed / 0x100000000))]]];
                }
                case 0x3C: return [[1, encoder.encode(TEST_ICCID)]];
                case 0x43: return [[1, encoder.encode(TEST_IMSI)]];
                case 0x44: return [[1, [UIM_READY]]];
                case 0x555A:
                    // Exit No Service State is separate from DMS Set Operating Mode.
                    // The local modem has no separate no-service state to clear.
                    return fields.size ? INVALID_ARGUMENT : [];
                default: return UNSUPPORTED;
            }
        }
        if(service === NAS)
        {
            switch(id)
            {
                case 0x00:
                    this.clear_nas_reports(client);
                    this.serving_reports.set(client, transport);
                    return [];
                case 0x02:
                {
                    const thresholds = fields.get(0x10), rssi = fields.get(0x13);
                    if(thresholds && (thresholds.length < 2 || thresholds[0] > 1 || thresholds[1] !== thresholds.length - 2) ||
                        rssi && (rssi.length !== 2 || rssi[0] > 1)) return INVALID_ARGUMENT;
                    if(!thresholds && !rssi) return [];
                    const previous = this.signal_reports.get(client);
                    const report_signal = thresholds?.[0] ?? previous?.[1] ?? 0;
                    const report_rssi = rssi?.[0] ?? previous?.[2] ?? 0;
                    if(report_signal || report_rssi) this.signal_reports.set(client, [transport, report_signal, report_rssi]);
                    else this.signal_reports.delete(client);
                    return [];
                }
                case 0x03:
                {
                    const serving = fields.get(0x13), system = fields.get(0x18);
                    if(serving && (serving.length !== 1 || serving[0] > 1) ||
                        system && (system.length !== 1 || system[0] > 1)) return INVALID_ARGUMENT;
                    if(serving?.[0]) this.serving_reports.set(client, transport);
                    else if(serving) this.serving_reports.delete(client);
                    if(system?.[0]) this.system_reports.set(client, transport);
                    else if(system) this.system_reports.delete(client);
                    return [];
                }
                case 0x20:
                {
                    if(!online) return NO_NETWORK;
                    const requested = fields.get(0x10);
                    if(requested && requested.length !== 2) return INVALID_ARGUMENT;
                    const mask = requested?.[0] ?? 0, values = [[1, [256 - WCDMA_RSSI, UMTS]]];
                    if(mask & 1) values.push([0x11, [1, 0, WCDMA_RSSI, UMTS]]);
                    if(mask & 2) values.push([0x12, [1, 0, WCDMA_ECIO, UMTS]]);
                    return values;
                }
                case 0x21:
                {
                    const scan = fields.get(0x10);
                    if(scan && scan.length !== 1) return INVALID_ARGUMENT;
                    if(!online) return NO_NETWORK;
                    if(scan?.[0] && !(scan[0] & NAS_SCAN_UMTS)) return [[0x10, [0, 0]]];
                    const entry = [1, 0, ...plmn.slice(0, 4)];
                    return [[0x10, [...entry, NAS_NETWORK_HOME_PREFERRED, network_name.length, ...network_name]],
                        [0x11, [...entry, UMTS]], [0x12, [...entry, 0]]];
                }
                case 0x22:
                {
                    const action = fields.get(1), selection = fields.get(0x10), pcs = fields.get(0x12);
                    if(action?.length !== 1 || ![1, 2].includes(action[0]) ||
                        pcs && (pcs.length !== 1 || pcs[0] > 1)) return INVALID_ARGUMENT;
                    const manual = action[0] === 2;
                    if(manual && selection?.length !== 5) return INVALID_ARGUMENT;
                    if(!online || manual && (pcs?.[0] || plmn.slice(0, 4).some((byte, i) => byte !== selection[i]) ||
                        ![UMTS, 0xFF].includes(selection[4]))) return NO_NETWORK;
                    this.manual_network_selection = manual;
                    return [];
                }
                case 0x24: return this.serving_system();
                case 0x25: return [[1, plmn], [0x12, [1, 0]]]; // 3GPP home network, two-digit MNC.
                case 0x34:
                    // WCDMA, current network selection, CS and PS services.
                    return [[0x10, [0]], [0x11, [NAS_WCDMA_PREFERENCE, 0]],
                        [0x16, [Number(this.manual_network_selection)]], [0x18, u32(2)]];
                case 0x39: return online ? [[0x13, network_name]] : NO_NETWORK;
                case 0x4D: return this.system_info();
                case 0x5556:
                {
                    // Sierra's mode and RAT values differ from the standard DMS and NAS enums.
                    const mode = SIERRA_MODE.get(this.mode) ?? SIERRA_LOW_POWER;
                    return [[1, [25, mode, online ? SIERRA_WCDMA : 0, 0, online ? 0 : 1]]];
                }
                case 0x555B:
                {
                    const report = fields.get(0xB0);
                    return fields.size === 1 && report?.length === 1 && report[0] <= 1 ? [] : INVALID_ARGUMENT;
                }
                default: return UNSUPPORTED;
            }
        }
        if(service === WDS)
        {
            const active = this.data_client === client;
            switch(id)
            {
                case 0x00:
                    this.bearer_reports.delete(client);
                    if(active) this.data_client = 0;
                    return [];
                case 0x01:
                {
                    const dormancy = fields.get(0x13), bearer = fields.get(0x15);
                    if(dormancy && (dormancy.length !== 1 || dormancy[0] > 1) || bearer && (bearer.length !== 1 || bearer[0] > 1))
                        return INVALID_ARGUMENT;
                    const previous = this.bearer_reports.get(client);
                    const report_dormancy = dormancy?.[0] ?? previous?.[1] ?? 0;
                    const report_bearer = bearer?.[0] ?? previous?.[2] ?? 0;
                    if(report_dormancy || report_bearer) this.bearer_reports.set(client, [transport, report_dormancy, report_bearer]);
                    else this.bearer_reports.delete(client);
                    return [];
                }
                case 0x20:
                    if(!online || this.data_client && !active) return NO_NETWORK;
                    if(fields.has(0x19) && fields.get(0x19)[0] !== IPV4) return UNSUPPORTED;
                    this.data_client = client;
                    return [[1, u32(client)]];
                case 0x21:
                    if(!active || fields.get(1)?.length !== 4 || !u32(client).every((b, i) => fields.get(1)[i] === b))
                        return INVALID_ARGUMENT;
                    this.data_client = 0;
                    return [];
                case 0x22: return [[1, [active ? 2 : 1]]];
                case 0x2D:
                    return active ? [[0x15, PDP_GATEWAY.slice().reverse()], [0x1E, PDP_ADDRESS.slice().reverse()],
                        [0x20, PDP_GATEWAY.slice().reverse()], [0x21, [0, 255, 255, 255]], [0x29, u32(PDP_MTU)], [0x2B, [IPV4]]] : NO_NETWORK;
                case 0x30: return active ? [[1, [2]]] : OUT_OF_CALL;
                case 0x44: return active ? [[1, wds_bearer(true)]] : OUT_OF_CALL;
                case 0x4D: return fields.get(1)?.[0] === IPV4 ? [] : UNSUPPORTED;
                default: return UNSUPPORTED;
            }
        }
        return UNSUPPORTED;
    }

    clear_nas_reports(client)
    {
        this.serving_reports.delete(client);
        this.system_reports.delete(client);
        this.signal_reports.delete(client);
    }

    registered() { return this.mode === ONLINE; }
    serving_system()
    {
        return this.registered() ?
            [[1, [1, 1, 1, 2, 1, UMTS]], [0x10, [1]], [0x11, [1, NAS_WCDMA_CAPABILITY]], [0x12, plmn],
                [0x29, [...plmn.slice(0, 4), 0]]] : [[1, [0, 2, 2, 0, 0]]];
    }

    system_info()
    {
        if(!this.registered()) return [[0x13, [0, 0, 0]]];
        return [[0x13, [2, 2, 1]], [0x18, [
            1, 3, 1, 3, 1, 0, 1, 0, // CS and PS available, home, not forbidden.
            1, 1, 0, 1, ...u32(1), // Local test LAC and cell ID.
            0, 0, 0, 1, ...system_plmn,
            0, 0, 0, 0, 0, 0, 0, // Optional HSPA and scrambling code absent.
        ]]];
    }

    *registration_indications()
    {
        const fields = this.serving_system();
        for(const [client, transport] of this.serving_reports)
            yield [transport, write_qmux(NAS, client, 0, 0x24, fields, true)];
        const system = this.system_info();
        for(const [client, transport] of this.system_reports)
            yield [transport, write_qmux(NAS, client, 0, 0x4E, system, true)];
        if(this.registered())
            for(const [client, report] of this.signal_reports) yield this.signal_indication(client, report);
    }

    network_selection_completed(response)
    {
        // Result TLV of a successful NAS Initiate Network Register response.
        return response[4] === NAS && response[9] === 0x22 && response[10] === 0 && response[16] === 0;
    }

    signal_indication(client, [transport, signal, rssi])
    {
        const fields = [];
        if(signal) fields.push([0x10, [256 - WCDMA_RSSI, UMTS]]);
        if(rssi) fields.push([0x13, [WCDMA_RSSI, UMTS]]);
        return [transport, write_qmux(NAS, client, 0, 0x02, fields, true)];
    }

    signal_subscription_indication(response)
    {
        // Result TLV of a successful NAS Set Event Report response.
        if(!this.registered() || response[4] !== NAS || response[9] !== 0x02 || response[10] || response[16] || response[17])
            return null;
        const client = response[5], report = this.signal_reports.get(client);
        return report ? this.signal_indication(client, report) : null;
    }

    *operating_mode_indications()
    {
        for(const [client, transport] of this.mode_reports)
            yield [transport, write_qmux(DMS, client, 0, 0x01, [[0x14, [this.mode]]], true)];
    }

    *bearer_indications(previous_client)
    {
        for(const client of [previous_client, this.data_client])
        {
            const report = this.bearer_reports.get(client);
            if(!report) continue;
            const [transport, dormancy, bearer] = report;
            const active = client === this.data_client;
            const fields = [];
            if(dormancy) fields.push([0x18, [active ? 2 : 1]]);
            if(bearer) fields.push([0x1D, wds_bearer(active)]);
            yield [transport, write_qmux(WDS, client, 0, 0x01, fields, true)];
            yield [transport, write_qmux(WDS, client, 0, 0x22, [[1, [active ? 2 : 1, 0]], [0x12, [IPV4]]], true)];
        }
    }

    position_service(client, id, fields, transport)
    {
        switch(id)
        {
            case 0x00:
                this.xtra_clients.delete(client);
                return [];
            case 0x01:
                // The idle receiver has no fixes or satellite events to report.
                // 10B329 also sends vendor-specific optional TLVs.
                for(const [type, flag] of fields)
                    if(type < 0x10 || type <= 0x2B && (flag.length !== 1 || flag[0] > 1)) return INVALID_ARGUMENT;
                if(fields.has(0x13))
                {
                    if(fields.get(0x13)[0]) this.xtra_clients.set(client, transport);
                    else this.xtra_clients.delete(client);
                }
                return [];
            case 0x20: return [[1, [this.pds_enabled, 1]]]; // No active tracking session.
            case 0x21:
            case 0x31:
            {
                const state = fields.get(1);
                if(state?.length !== 1 || state[0] > 1) return INVALID_ARGUMENT;
                if(id === 0x21) this.pds_enabled = state[0];
                else this.pds_auto_tracking = state[0];
                return [];
            }
            case 0x26: return [[1, this.pds_nmea]];
            case 0x27:
            {
                const nmea = fields.get(1);
                if(fields.size !== 1 || nmea?.length !== 3 || nmea[1] > 4 || nmea[2] > 1) return INVALID_ARGUMENT;
                this.pds_nmea = Array.from(nmea);
                return [];
            }
            case 0x2B:
                // No assistance data has been injected. Report an empty validity interval.
                return [...this.xtra_options, [0x13, [0, 0, 0, 0, 0, 0]]];
            case 0x2C:
                for(const [type, bytes] of fields)
                {
                    if(type === 0x10 && bytes.length === 3 && bytes[0] <= 1) continue;
                    if(type === 0x11 && bytes.length === bytes[0] + 1 && bytes.subarray(1).every(medium => medium === 0)) continue;
                    if(type === 0x12 && bytes.length === 1 && bytes[0] <= 2) continue;
                    if(type === 0x14 && bytes.length === 2 && bytes.every(flag => flag <= 1)) continue;
                    return INVALID_ARGUMENT;
                }
                for(const [type, bytes] of fields) this.xtra_options.set(type, Array.from(bytes));
                return [];
            case 0x2D:
                if(fields.size) return INVALID_ARGUMENT;
                // Acceptance starts an asynchronous refresh. An external client can
                // subscribe after this command, before any assistance is available.
                this.xtra_pending = true;
                return [];
            case 0x30: return [[1, [this.pds_auto_tracking]]];
            // locationd performs this query even with GPS disabled.
            // Its recovery path resets the whole modem on an error.
            case 0x36: return fields.size ? INVALID_ARGUMENT : [[1, PDS_VERSION]];
            case 0x34:
                // Both satellite and cell assistance caches are empty at startup.
                for(const [type, mask] of fields)
                    if((type !== 0x10 && type !== 0x11) || mask.length !== 4) return INVALID_ARGUMENT;
                return [];
            case 0x3F: return [[0x10, [this.dpo]]];
            case 0x40:
            {
                const config = fields.get(0x10);
                if(config?.length !== 1 || ![0, 1, 240, 241].includes(config[0])) return INVALID_ARGUMENT;
                this.dpo = config[0] & 1;
                if(config[0] < 2) this.dpo_default = this.dpo;
                return [];
            }
            case 0x49:
            {
                // Force Receiver Off overrides tracking. The virtual
                // receiver is idle with and without the override.
                const force = fields.get(1);
                return force?.length === 1 && force[0] <= 1 ? [] : INVALID_ARGUMENT;
            }
            case 0x56: return [...this.navigation_options];
            case 0x57:
                for(const [type, bytes] of fields)
                {
                    // Heading filter and cross-check thresholds are bytes.
                    // The vehicle sensor mask is 64 bits. Other parameters are words.
                    const size = type === 0x1E ? 8 : [0x13, 0x1C, 0x1D].includes(type) ? 1 : 4;
                    if(type < 0x10 || type > 0x24 || bytes.length !== size) return INVALID_ARGUMENT;
                }
                for(const [type, bytes] of fields) this.navigation_options.set(type, Array.from(bytes));
                return [];
            case 0x5F:
            {
                // Storage policy for position and time records in the idle cell database.
                const mask = fields.get(0x10);
                return mask?.length === 4 && mask[0] <= 3 && !mask.subarray(1).some(Boolean) ? [] : INVALID_ARGUMENT;
            }
            default: return UNSUPPORTED;
        }
    }

    xtra_request_indication()
    {
        if(!this.xtra_pending || !this.xtra_clients.size) return null;
        const [client, port] = this.xtra_clients.entries().next().value;
        // No provisioned server URLs. The external client can use its own source.
        return [port, write_qmux(PDS, client, 0, 1, [[0x14, [255, 255, 0]]], true)];
    }

    pdp_link() { return this.clients.get(WDS << 8 | this.data_client); }
    get_state()
    {
        return [this.mode, this.data_client, [...this.clients], [...this.serving_reports], this.power_save_mode,
            [...this.mode_reports], [...this.signal_reports], [...this.bearer_reports], [...this.system_reports], this.manual_network_selection,
            this.pds_enabled, this.pds_nmea.slice(), this.pds_auto_tracking,
            [...this.xtra_clients], this.xtra_pending, [...this.xtra_options], [...this.navigation_options], this.dpo_default, this.dpo];
    }
    set_state(state)
    {
        this.mode = state[0]; this.data_client = state[1];
        this.clients = new Map(state[2].map(entry => typeof entry === "number" ? [entry, N94_PRIMARY_QMUX] : entry));
        this.serving_reports = new Map(state[3]);
        this.power_save_mode = state[4] ?? 0;
        this.mode_reports = new Map(state[5]);
        this.signal_reports = new Map(state[6]);
        this.bearer_reports = new Map(state[7]);
        this.system_reports = new Map(state[8]);
        this.manual_network_selection = state[9] ?? false;
        this.pds_enabled = state[10] ?? 0;
        this.pds_nmea = state[11]?.slice() ?? [0, 0, 0];
        this.pds_auto_tracking = state[12] ?? 0;
        this.xtra_clients = new Map(state[13]);
        this.xtra_pending = state[14] ?? false;
        this.xtra_options = new Map(state[15] ?? DEFAULT_XTRA_OPTIONS);
        this.navigation_options = new Map(state[16]);
        this.dpo_default = state[17] ?? 0;
        this.dpo = state[18] ?? this.dpo_default;
    }
}
