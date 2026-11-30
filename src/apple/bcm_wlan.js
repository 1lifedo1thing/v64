// Broadcom fullmac control plane for the offline BCM4329/BCM4330 cards.
// No access point, packet forwarding, or browser network-bus subscriptions.
const CDC_HEADER_BYTES = 16;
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
const WLC_GET_ROAM_TRIGGER = 54;
const WLC_SET_ROAM_TRIGGER = 55;
const WLC_GET_ROAM_DELTA = 56;
const WLC_SET_ROAM_DELTA = 57;
const WLC_GET_COUNTRY = 83;
const WLC_GET_PM = 85;
const WLC_SET_PM = 86;
const WLC_GET_RSSI = 127;
const WLC_GET_BSS_INFO = 136;
const WLC_GET_VALID_CHANNELS = 217;
const WLC_GET_VAR = 262;
const WLC_SET_VAR = 263;
const BCME_UNSUPPORTED = -23;
const BCME_BADARG = -2;
const BCME_BADBAND = -13;
const BCME_NOTASSOCIATED = -28;
const WLC_E_SET_SSID = 0;
const WLC_E_LINK = 16;
const WLC_E_SCAN_COMPLETE = 26;
const WLC_E_ESCAN_RESULT = 69;
const WLC_E_STATUS_SUCCESS = 0;
const WLC_E_STATUS_NO_NETWORKS = 3;
const WLC_E_STATUS_ABORT = 4;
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
const CHANNELS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const CHANSPEC_2G_20 = 0x1000;
function words_le(...values)
{
    const bytes = new Uint8Array(values.length * 4), view = new DataView(bytes.buffer);
    values.forEach((value, i) => view.setUint32(i * 4, value, true));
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

export class BCMWLANControl
{
    constructor(mac, version, phy, emit)
    {
        this.mac = mac;
        this.version = version;
        this.phy = phy;
        this.emit = emit;
        /** @type {boolean} */ this.up;
        /** @type {number} */ this.radio_disabled;
        /** @type {boolean} */ this.associated;
        /** @type {boolean} */ this.scan_found;
        /** @type {!Uint8Array} */ this.country;
        /** @type {!Map<string, !Uint8Array>} */ this.variables;
        /** @type {number} */ this.roam_trigger;
        /** @type {number} */ this.roam_delta;
        this.reset();
    }

    reset()
    {
        this.up = false;
        this.radio_disabled = 0;
        this.associated = this.scan_found = false;
        this.country = Uint8Array.of(88, 88, 0, 0);
        this.variables = new Map([["scan_home_away_time", words_le(100)]]);
        this.roam_trigger = -75;
        this.roam_delta = 20;
    }

    get_state() { return [this.up, this.radio_disabled, this.country.slice(), Array.from(this.variables.entries()), this.roam_trigger, this.roam_delta]; }
    set_state(state)
    {
        this.reset();
        this.up = !!state[0];
        this.radio_disabled = state[1];
        this.country = state[2].slice();
        this.variables = new Map(state[3]);
        this.roam_trigger = state[4] ?? -75;
        this.roam_delta = state[5] ?? 20;
    }

    firmware_event(type, status, flags = 0, payload = new Uint8Array(0))
    {
        // Broadcom firmware appends two zero bytes after the event data.
        const frame = new Uint8Array(72 + payload.length + 2), view = new DataView(frame.buffer);
        frame.set(this.mac);
        frame.set(this.mac, 6);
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
        // No associated peer or infrastructure BSSID.

        frame.set(encoder.encode("wl0"), 54);
        frame.set(payload, 72);
        this.emit(frame);
    }

    scan(body, extended)
    {
        const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
        const params = extended ? 8 : 0;
        if(body.length < params + 36) return false;
        this.scan_found = false; // Hardware is present; no access points are emulated.
        if(extended)
        {
            const sync_id = view.getUint16(6, true);
            const aborted = view.getUint16(4, true) === 3;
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
        this.disassociate();
        this.firmware_event(WLC_E_SET_SSID, WLC_E_STATUS_NO_NETWORKS);
        return true;
    }

    disassociate() { this.associated = false; }

    command(data, maximum = 4096)
    {
        if(!data || data.length < CDC_HEADER_BYTES) return null;
        const input = new DataView(data.buffer, data.byteOffset, data.byteLength);
        const offset = 0;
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
        if(command === WLC_GET_PHYTYPE) payload = words_le(this.phy);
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
        // Fullmac direct-dBm roam settings use {value, band} little-endian
        // words. This offline radio exposes only its existing 2.4 GHz band.
        if(command >= WLC_GET_ROAM_TRIGGER && command <= WLC_SET_ROAM_DELTA)
        {
            const set = command === WLC_SET_ROAM_TRIGGER || command === WLC_SET_ROAM_DELTA;
            const trigger = command === WLC_GET_ROAM_TRIGGER || command === WLC_SET_ROAM_TRIGGER;
            const band = body.length >= 8 ? input.getUint32(CDC_HEADER_BYTES + 4, true) : 0;
            if(body.length < (set ? 4 : 0)) error = BCME_BADARG;
            else if(band !== 0 && band !== 2 && band !== 3) error = BCME_BADBAND;
            else
            {
                const value = set ? input.getInt32(CDC_HEADER_BYTES, true) : trigger ? this.roam_trigger : this.roam_delta;
                if(set && (trigger ? value < -100 || value >= 0 : value < 0 || value > 100)) error = BCME_BADARG;
                else
                {
                    if(set)
                    {
                        if(trigger) this.roam_trigger = value;
                        else this.roam_delta = value;
                    }
                    payload = set ? new Uint8Array(0) : words_le(value, band);
                }
            }
        }
        if(command === WLC_GET_VALID_CHANNELS) payload = words_le(CHANNELS.length, ...CHANNELS);
        if(command === WLC_SCAN && this.scan(body, false)) payload = new Uint8Array(0);
        if(command === WLC_SCAN_RESULTS) payload = scan_results(null, null);
        if(command === WLC_GET_VAR && variable === "iscanresults")
            payload = Uint8Array.of(...words_le(0), ...scan_results(null, null)); // SUCCESS, zero BSS entries
        if(command === WLC_SET_VAR && variable === "iscan" && body.length >= end + 1 + 8 + 36 &&
            this.scan(body.subarray(end + 1 + 8), false)) payload = new Uint8Array(0);
        if(command === WLC_SET_VAR && variable === "escan" && this.scan(body.subarray(end + 1), true)) payload = new Uint8Array(0);
        if(command === WLC_SET_SSID && this.join(body)) payload = new Uint8Array(0);
        if(command === WLC_SET_VAR && (variable === "join" || variable === "bsscfg:join") &&
            this.join(body.subarray(end + 1 + (variable === "bsscfg:join" ? 4 : 0)))) payload = new Uint8Array(0);
        if(command === WLC_DISASSOC)
        {
            this.disassociate();
            payload = new Uint8Array(0);
        }
        if(command === WLC_GET_BSSID) payload = new Uint8Array(6);
        if(command === WLC_GET_SSID)
        {
            payload = new Uint8Array(36);
        }
        if(command === WLC_GET_RSSI || command === WLC_GET_BSS_INFO)
        {
            error = BCME_NOTASSOCIATED;
        }

        if(command === WLC_GET_VAR && variable === "chanspec") payload = words_le(0);
        if(command === WLC_GET_VAR && variable === "chanspecs")
            payload = words_le(CHANNELS.length, ...CHANNELS.map(channel => CHANSPEC_2G_20 | channel));
        if(command === WLC_GET_PM) payload = this.variables.get("pm") ?? words_le(0);
        if(command === WLC_SET_PM && body.length === 4)
        {
            this.variables.set("pm", body.slice());
            payload = new Uint8Array(0);
        }
        if(command === WLC_GET_VAR && variable === "ver") payload = encoder.encode(this.version + "\0");
        if(command === WLC_GET_VAR && variable === "cap") payload = encoder.encode("sta 11n\0");
        if(command === WLC_GET_VAR && variable === "cur_etheraddr") payload = this.mac;
        if(variable === "allmulti")
        {
            if(command === WLC_GET_VAR) payload = this.variables.get(variable) ?? words_le(0);
            else if(body.length < end + 5 || input.getUint32(CDC_HEADER_BYTES + end + 1, true) > 1) error = BCME_BADARG;
            else
            {
                this.variables.set(variable, body.slice(end + 1, end + 5));
                payload = new Uint8Array(0);
            }
        }
        if(variable === "mpc_dur" || variable === "pm_dur")
        {
            // No AP or firmware power-save/MPC sleep is entered by this
            // model. Its accumulated sleep duration is therefore zero;
            // the documented SET operation clears that accumulator.
            if(command === WLC_GET_VAR) payload = words_le(0);
            else if(body.length < end + 5) error = BCME_BADARG;
            else payload = new Uint8Array(0);
        }
        if(command === WLC_GET_VAR && this.variables.has(variable)) payload = this.variables.get(variable);
        if(command === WLC_SET_VAR && CONFIG_VARIABLES.has(variable) && end >= 0)
        {
            this.variables.set(variable, body.slice(end + 1));
            payload = new Uint8Array(0);
        }
        if(variable === "mcast_list")
        {
            // wl_maclist: a little-endian count followed by six bytes per
            // address. Preserve only the list, excluding transfer padding.
            if(command === WLC_GET_VAR) payload = this.variables.get(variable) ?? words_le(0);
            else if(body.length < end + 5) error = BCME_BADARG;
            else
            {
                const size = 4 + input.getUint32(CDC_HEADER_BYTES + end + 1, true) * 6;
                if(size > body.length - end - 1) error = BCME_BADARG;
                else
                {
                    this.variables.set(variable, body.slice(end + 1, end + 1 + size));
                    payload = new Uint8Array(0);
                }
            }
        }
        const success = payload !== null;
        const result = new Uint8Array(success ? Math.min(length, maximum - CDC_HEADER_BYTES) : 0);
        if(payload) result.set(payload.subarray(0, result.length));
        const header = words_le(command, result.length, success ? flags & ~1 : flags | 1, success ? 0 : error);
        const reply = new Uint8Array(header.length + result.length);
        reply.set(header);
        reply.set(result, header.length);
        return reply;
    }
}
