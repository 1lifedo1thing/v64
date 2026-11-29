import { N90Mux } from "./n90_mux.js";
import { cellular_ipv4_frame, cellular_ipv4_length, cellular_ipv4_receive, PDP_ADDRESS, PDP_GATEWAY } from "./cellular_ipv4.js";
import { TEST_ICCID, TEST_IMEI, TEST_IMSI, TEST_OPERATOR, TEST_PLMN, TEST_SIM_FILES } from "./cellular_sim.js";

const MRDY = 6 * 8 + 5;
const SRDY = 1 * 8 + 4;
const HEADER_BYTES = 4;
const PAYLOAD_BYTES = 0x7FC;
const FRAME_CREDITS = 16;
const MAX_REPLY = 8192;
const REGISTRATION_DELAY_MS = 400;
const NETWORK_SEARCH_MS = 1900;
const PACKET_ATTACH_MS = 4200;
const READY_RETRY_MS = 2;
const FULL_FUNCTIONALITY = 1;
const MINIMUM_FUNCTIONALITY = 0;
const RADIO_DISABLED = 4;
const SIM_READY = 2;
const UTRAN = 2;
const XREG_WCDMA = 3;
const GUEST_MAC = Uint8Array.of(0x52, 0x54, 0, 0x86, 0x90, 3);
const GUEST_MAC_STRING = "52:54:00:86:90:03";
const PDP_IP = PDP_ADDRESS.join(".");
const DNS_IP = PDP_GATEWAY.join(".");
const REGISTRATION = ["CREG", "CGREG", "XREG"];
const EMPTY = new Uint8Array(0);
const decoder = new TextDecoder();
const encoder = new TextEncoder();
const NO_CARRIER = encoder.encode("\r\nNO CARRIER\r\n");
// ICE3 encodes UTRAN RSCP as dBm + 116 and Ec/No as dB + 49.
const WCDMA_SIGNAL = encoder.encode("\r\n+XSIGSTR: 2,54,39\r\n");
// ICE3 reports the RF sensor index followed by filtered and raw readings
// in centidegrees Celsius. The virtual modem stays at room temperature.
const MODEM_TEMPERATURE_CENTIDEGREES = 2500;
const MODEM_TEMPERATURE = encoder.encode(
    `\r\n+XDRVI: 5,17,0,0,${MODEM_TEMPERATURE_CENTIDEGREES},${MODEM_TEMPERATURE_CENTIDEGREES}\r\n`);
function sim_read(values)
{
    const [, instruction, id, high, low, count] = values.map(Number);
    const file = TEST_SIM_FILES.get(id);
    if(!file) return "+CRSM: 106,130";
    const offset = (high || 0) * 256 + (low || 0);
    if(instruction === 176 && (!count || offset + count > file.length)) return "+CRSM: 103,0";
    const data = instruction === 192 ? Uint8Array.of(0, 0, 0, file.length, id >>> 8, id & 255,
        4, 0, 0, 0xFF, 0xFF, 1, 2, 0, 0) : file.subarray(offset, offset + count);
    return '+CRSM: 144,0,"' + Array.from(data, byte => byte.toString(16).padStart(2, "0")).join("").toUpperCase() + '"';
}

// The application processor clocks the IFX v2 link after the modem answers
// its MRDY assertion on the SRDY interrupt pin.
export class N90Baseband
{
    constructor(gpio, bus)
    {
        this.gpio = gpio;
        this.bus = bus;
        /** @type {boolean} */ this.master_ready;
        /** @type {boolean} */ this.clocked;
        /** @type {number} */ this.ready_at;
        /** @type {number} */ this.release_at;
        /** @type {number} */ this.ready_retry_at;
        /** @type {boolean} */ this.ready;
        /** @type {number} */ this.offset;
        /** @type {number} */ this.credits;
        /** @type {boolean} */ this.probe_after_credit_request;
        /** @type {number} */ this.error_reporting;
        /** @type {number} */ this.functionality;
        /** @type {number} */ this.sim_toolkit;
        /** @type {number} */ this.sim_report_channel;
        /** @type {boolean} */ this.sim_report_pending;
        /** @type {number} */ this.signal_report_channel;
        /** @type {number} */ this.signal_due;
        /** @type {number} */ this.thermal_channel;
        /** @type {number} */ this.thermal_interval;
        /** @type {number} */ this.thermal_due;
        /** @type {number} */ this.operator_format;
        /** @type {boolean} */ this.automatic_selection;
        /** @type {number} */ this.radio_access;
        /** @type {number} */ this.preferred_access;
        /** @type {!Map<number, number>} */ this.registration_reports;
        /** @type {number} */ this.registration_due;
        /** @type {number} */ this.packet_attach_at;
        /** @type {!Map<number, string>} */ this.contexts;
        /** @type {!Set<number>} */ this.dns_contexts;
        /** @type {number} */ this.data_context;
        /** @type {number} */ this.data_channel;
        /** @type {!Uint8Array} */ this.data_pending;
        /** @type {number} */ this.sent;
        /** @type {number} */ this.received;
        /** @type {boolean} */ this.multiplexed;
        /** @type {!Uint8Array} */ this.input;
        /** @type {!Uint8Array} */ this.output;
        /** @type {!Uint8Array} */ this.reply;
        this.mux = new N90Mux((channel, payload) => this.channel_data(channel, payload));
        this.reset();
        bus?.register("net0-receive", frame => this.receive_packet(frame));
        gpio.inputs.set(SRDY, () => this.ready);
        gpio.outputs.set(MRDY, level => {
            this.master_ready = level;
            this.clocked = false;
            // A queued modem notification can raise SRDY before the host
            // arms its SPI transfer. Give the host time to use that edge,
            // then send a fresh edge if its MRDY is still waiting.
            this.ready_retry_at = level && this.ready ? gpio.clock.now() + READY_RETRY_MS : Infinity;
            if(!level)
            {
                this.ready = false;
                this.ready_at = Infinity;
                this.release_at = Infinity;
            }
        });
    }

    timer(now)
    {
        if(now >= this.registration_due)
        {
            this.registration_due = Infinity;
            this.report_registration();
        }
        if(now >= this.packet_attach_at)
        {
            this.packet_attach_at = Infinity;
            if(this.registered()) this.report_registration(1);
        }
        if(now >= this.thermal_due)
        {
            this.enqueue(this.mux.send(this.thermal_channel, MODEM_TEMPERATURE, true));
            this.thermal_due = now + this.thermal_interval;
        }
        if(now >= this.signal_due)
        {
            this.signal_due = Infinity;
            if(this.signal_report_channel && this.registered())
                this.enqueue(this.mux.send(this.signal_report_channel, WCDMA_SIGNAL, true));
        }
        if(now >= this.ready_retry_at)
        {
            this.ready_retry_at = Infinity;
            this.ready = false;
            this.ready_at = now + 1;
            this.release_at = Infinity;
        }
        if(this.ready && Number.isFinite(this.release_at))
        {
            if(now < this.release_at) return this.release_at - now;
            this.ready = false;
            this.ready_at = Infinity;
            this.release_at = Infinity;
        }
        if(!this.ready && (this.master_ready && !this.clocked || this.reply.length || this.credits === FRAME_CREDITS))
        {
            if(!Number.isFinite(this.ready_at)) this.ready_at = now + 1;
            if(now < this.ready_at) return this.ready_at - now;
            this.ready = true;
            this.gpio.pulse(SRDY);
        }
        return Math.min(100, this.registration_due - now, this.packet_attach_at - now, this.thermal_due - now,
            this.signal_due - now, this.ready_retry_at - now);
    }

    exchange(byte, first, length)
    {
        if(first)
        {
            this.ready_retry_at = Infinity;
            this.offset = 0;
            this.input = new Uint8Array(Math.min(length, PAYLOAD_BYTES + HEADER_BYTES));
            this.output = this.reply.subarray(0, Math.max(0, this.input.length - HEADER_BYTES));
            this.reply = this.reply.subarray(this.output.length);
        }
        const offset = this.offset++;
        if(offset < this.input.length) this.input[offset] = byte;
        // Apple IFX v2 puts the payload length in bits 0–11 and new frame
        // credits in bits 16–27. The application processor applies credits
        // as a delta, including credits carried by empty control frames.
        const result = offset === 0 ? this.output.length & 0xFF :
            offset === 1 ? (this.output.length >>> 8) | (this.reply.length ? 0x10 : 0) :
            offset === 2 ? this.credits : offset === 3 ? 0 : this.output[offset - HEADER_BYTES] || 0;
        if(offset === length - 1)
        {
            this.receive_frame();
            this.clocked = true;
            this.release_at = this.gpio.clock.now() + 1;
        }
        return result;
    }

    receive_frame()
    {
        this.credits = 0;
        if(this.input.length < HEADER_BYTES) return;
        if(this.input[1] & 0x40)
        {
            this.credits = FRAME_CREDITS;
            this.probe_after_credit_request = true;
        }
        const length = this.input[0] | (this.input[1] & 15) << 8;
        if(!length || length > this.input.length - HEADER_BYTES) return;
        if(!this.credits) this.credits = 1;
        const payload = this.input.subarray(HEADER_BYTES, HEADER_BYTES + length);
        // When the native driver restarts the link, it requests fresh IFX
        // credits and probes the plain AT port before negotiating CMUX again.
        if(this.probe_after_credit_request && this.multiplexed && payload.length === 3 &&
            (payload[0] | 0x20) === 0x61 && (payload[1] | 0x20) === 0x74 && payload[2] === 13)
        {
            this.reset_mux();
        }
        this.probe_after_credit_request = false;
        const registered = this.registered(), sim_state = this.sim_state(), data_channel = this.data_channel;
        const response = this.multiplexed ? this.mux.receive(payload) : this.at_reply(payload);
        this.enqueue(response);
        if(this.data_channel && !this.mux.channels.has(this.data_channel)) this.disconnect();
        if(data_channel !== this.data_channel)
        {
            if(data_channel)
            {
                this.enqueue(this.mux.send(data_channel, NO_CARRIER, true));
                this.enqueue(this.mux.modem_status(data_channel, false));
            }
            if(this.data_channel) this.enqueue(this.mux.modem_status(this.data_channel, true));
        }
        if(this.sim_report_channel && sim_state !== this.sim_state())
        {
            this.sim_report_pending = true;
            this.schedule_registration();
        }
        if(registered !== this.registered())
        {
            this.schedule_network_status();
        }
    }

    enqueue(response)
    {
        if(!response?.length || this.reply.length + response.length > MAX_REPLY) return false;
        const reply = new Uint8Array(this.reply.length + response.length);
        reply.set(this.reply);
        reply.set(response, this.reply.length);
        this.reply = reply;
        return true;
    }

    channel_data(channel, payload)
    {
        if(channel !== this.data_channel) return this.at_reply(payload, channel);
        let bytes = payload;
        if(this.data_pending.length)
        {
            bytes = new Uint8Array(this.data_pending.length + payload.length);
            bytes.set(this.data_pending);
            bytes.set(payload, this.data_pending.length);
            this.data_pending = EMPTY;
        }
        for(let offset = 0; offset < bytes.length;)
        {
            const rest = bytes.subarray(offset);
            if(rest[0] >>> 4 !== 4) break;
            const length = cellular_ipv4_length(rest);
            if(rest.length < 20 || length > rest.length) { this.data_pending = rest.slice(); break; }
            if(!length) break;
            const frame = cellular_ipv4_frame(GUEST_MAC, rest.subarray(0, length));
            if(frame && this.bus)
            {
                this.sent++;
                this.bus.send("net0-send", frame);
            }
            offset += length;
        }
        return EMPTY;
    }

    receive_packet(frame)
    {
        if(!this.data_channel) return;
        const ip = cellular_ipv4_receive(frame);
        if(ip && this.enqueue(this.mux.send(this.data_channel, ip))) this.received++;
    }

    disconnect()
    {
        this.data_channel = 0;
        this.data_context = 0;
        this.data_pending = EMPTY;
    }

    activate(context)
    {
        if(!this.packet_registered() || !this.contexts.has(context) || this.data_context && this.data_context !== context) return false;
        this.data_context = context;
        return true;
    }

    registered() { return this.functionality === FULL_FUNCTIONALITY && this.automatic_selection && this.radio_access !== 0; }
    packet_registered() { return this.registered() && !Number.isFinite(this.packet_attach_at); }
    sim_state() { return this.functionality === MINIMUM_FUNCTIONALITY ? 0 : SIM_READY; }

    schedule_registration()
    {
        this.registration_due = this.gpio.clock.now() + REGISTRATION_DELAY_MS;
    }

    schedule_network_status()
    {
        this.registration_due = this.gpio.clock.now() + (this.registered() ? NETWORK_SEARCH_MS : REGISTRATION_DELAY_MS);
        if(this.signal_report_channel) this.signal_due = this.registration_due;
    }

    /** @param {number=} only */
    report_registration(only)
    {
        if(only === undefined && this.sim_report_pending)
        {
            this.sim_report_pending = false;
            this.enqueue(this.mux.send(this.sim_report_channel, encoder.encode("\r\n+XSIM: " + this.sim_state() + "\r\n"), true));
        }
        for(const [key, mode] of this.registration_reports)
        {
            const kind = key & 3;
            if(only !== undefined && kind !== only) continue;
            const value = this.registration_value(kind, mode);
            const reply = encoder.encode("\r\n+" + REGISTRATION[kind] + ": " + value + "\r\n");
            this.enqueue(this.mux.send(key >>> 2, reply, true));
        }
    }

    registration_value(kind, mode)
    {
        if(!this.registered()) return "0";
        if(kind === 1 && !this.packet_registered()) return "2";
        if(kind === 2) return String(XREG_WCDMA);
        return mode === 2 ? '1,"0001","0001",' + UTRAN : "1";
    }

    at_reply(payload, channel = 0)
    {
        const command = decoder.decode(payload).trim().toUpperCase();
        if(!command.startsWith("AT")) return EMPTY;
        const result = this.command(command, channel);
        if(result === "CONNECT") return encoder.encode("\r\nCONNECT\r\n");
        if(result !== null) return encoder.encode(result ? "\r\n" + result + "\r\nOK\r\n" : "\r\nOK\r\n");
        return encoder.encode(this.error_reporting === 1 ? "\r\n+CME ERROR: 4\r\n" :
            this.error_reporting === 2 ? "\r\n+CME ERROR: operation not supported\r\n" : "\r\nERROR\r\n");
    }

    command(command, channel)
    {
        const cmee = /^AT\+CMEE=([012])$/.exec(command);
        if(cmee) { this.error_reporting = Number(cmee[1]); return ""; }
        const cfun = /^AT\+CFUN=([014678])(?:,0)?$/.exec(command);
        if(cfun)
        {
            const value = Number(cfun[1]);
            // ICE3 uses CFUN 6–8 for SIM Toolkit, independently of RF power.
            if(value > RADIO_DISABLED) this.sim_toolkit = value;
            else
            {
                if(value === FULL_FUNCTIONALITY && this.functionality !== value && this.sim_report_channel)
                {
                    this.sim_report_pending = true;
                    this.schedule_registration();
                }
                this.functionality = value;
            }
            if(!this.registered())
            {
                this.packet_attach_at = Infinity;
                this.disconnect();
            }
            return "";
        }
        const cops_format = /^AT\+COPS=3,([012])$/.exec(command);
        if(cops_format) { this.operator_format = Number(cops_format[1]); return ""; }
        const crsm = /^AT\+CRSM=(192|176),(\d{1,5})(?:,(\d{1,2}),(\d{1,3}),(\d{1,3}))?$/.exec(command);
        if(crsm) return this.functionality === MINIMUM_FUNCTIONALITY ? null : sim_read(crsm);
        if(command === "AT+XSIMSTATE=0")
        {
            this.sim_report_channel = 0;
            this.sim_report_pending = false;
            return "";
        }
        if(command === "AT+XSIMSTATE=1")
        {
            if(channel && this.sim_report_channel !== channel)
            {
                this.sim_report_channel = channel;
                this.sim_report_pending = true;
                this.schedule_registration();
            }
            return "";
        }
        if(command === "AT+XSIGSTR=0" || command === "AT+XSIGSTR=1")
        {
            const target = command.endsWith("1") ? channel : 0;
            if(target && target !== this.signal_report_channel) this.signal_due = this.gpio.clock.now() + REGISTRATION_DELAY_MS;
            if(!target) this.signal_due = Infinity;
            this.signal_report_channel = target;
            return "";
        }
        const temperature = /^AT\+XDRV=5,16,(\d{1,3})$/.exec(command);
        if(temperature)
        {
            this.thermal_channel = channel;
            this.thermal_interval = Number(temperature[1]) * 1000;
            this.thermal_due = this.thermal_interval ? this.gpio.clock.now() + 100 : Infinity;
            return "";
        }
        const sensor = /^AT\+XDRV=5,9,([0-5])$/.exec(command);
        if(sensor)
        {
            return `+XDRV: 5,9,0,${sensor[1]},${MODEM_TEMPERATURE_CENTIDEGREES},${MODEM_TEMPERATURE_CENTIDEGREES}`;
        }
        // These commands write charging state and transmitter settings.
        // The virtual transmitter has no RF output to limit.
        if(/^AT\+XDRV=(?:5,4,\d{1,3},\d{1,3}|14,1,\d{1,3}|14,4,[01])$/.test(command)) return "";
        const access = /^AT\+(?:XACT|XRAT)=([012]),([02])(?:,\d{1,4}){0,16}$/.exec(command);
        if(access)
        {
            this.radio_access = Number(access[1]);
            this.preferred_access = Number(access[2]);
            if(!this.registered())
            {
                this.packet_attach_at = Infinity;
                this.disconnect();
            }
            return "";
        }
        if(command === "AT+CMUX=0,0,0,1500" && !this.multiplexed)
        {
            this.multiplexed = true;
            return "";
        }
        const registration = /^AT\+(CREG|CGREG|XREG)(\?|=([012]))$/.exec(command);
        if(registration)
        {
            const kind = REGISTRATION.indexOf(registration[1]), key = channel << 2 | kind;
            if(registration[2] === "?")
            {
                const mode = this.registration_reports.get(key) || 0;
                return "+" + registration[1] + ": " + mode + "," + this.registration_value(kind, mode);
            }
            const mode = Number(registration[3]);
            if(kind === 2 && mode === 2) return null;
            if(mode)
            {
                if(this.registration_reports.get(key) !== mode) this.schedule_registration();
                this.registration_reports.set(key, mode);
            }
            else this.registration_reports.delete(key);
            return "";
        }
        const registered = this.registered();
        switch(command)
        {
            case "AT":
            case "ATE0":
            case "ATH":
            case "AT+XMER=0":
            case "AT+XMER=1":
            case "AT+CNMI=1,2,2,1":
            case "AT+CLIP=1":
            case "AT+CCWA=1":
            case "AT+CNUM":
            case "AT+XCTMS=0":
            case 'AT+CSCS="HEX"':
            case 'AT+XL1SET="PSVON"':
            case 'AT+CSCB=0,""':
                return "";
            case "AT+XSIMSTATE?":
                return "+XSIMSTATE: " + +!!this.sim_report_channel;
            case "AT+CMEE?":
                return "+CMEE: " + this.error_reporting;
            case "AT+CFUN?":
                return "+CFUN: " + this.functionality + "," + this.sim_toolkit;
            case "AT+CFUN=?":
                return "+CFUN: (0,1,4,6,7,8),(0)";
            case "AT+CPIN?":
                return this.functionality === MINIMUM_FUNCTIONALITY ? null : "+CPIN: READY";
            case "AT+CIMI":
                return this.functionality === MINIMUM_FUNCTIONALITY ? null : TEST_IMSI;
            case "AT+CGSN":
                return TEST_IMEI;
            case "AT+CCID":
                return this.functionality === MINIMUM_FUNCTIONALITY ? null : "+CCID: " + TEST_ICCID;
            case "AT+XPINCNT":
                return this.functionality === MINIMUM_FUNCTIONALITY ? null : "+XPINCNT: 3,10,3,10";
            case "AT+XCFC":
                return this.functionality === MINIMUM_FUNCTIONALITY ? null : "+XCFC: 0";
            case "AT+CSVM?":
                return "+CSVM: 0";
            case 'AT+CLCK="FD",2':
                return this.functionality === MINIMUM_FUNCTIONALITY ? null : "+CLCK: 0";
            case "AT+COPS=0":
                this.automatic_selection = true;
                // The guest starts a fresh search even when it reselects the same operator.
                if(this.registered())
                {
                    // Circuit registration and packet attach complete separately.
                    if(!this.data_channel) this.packet_attach_at = this.gpio.clock.now() + PACKET_ATTACH_MS;
                    this.schedule_network_status();
                }
                return "";
            case "AT+COPS=2":
                this.automatic_selection = false;
                this.packet_attach_at = Infinity;
                this.disconnect();
                return "";
            case "AT+COPS?":
                if(!registered) return "+COPS: " + (this.automatic_selection ? 0 : 2);
                return "+COPS: 0," + this.operator_format + ',"' +
                    (this.operator_format === 2 ? TEST_PLMN : TEST_OPERATOR) + '",' + UTRAN;
            case "AT+CSQ":
                return registered ? "+CSQ: 25,99" : "+CSQ: 99,99";
            case "AT+XRAT?":
                return "+XRAT: " + this.radio_access + "," + this.preferred_access;
            case "AT+XACT?":
                return "+XACT: " + this.radio_access + "," + this.preferred_access + ",0";
            case "AT+XCOPS=7":
                return '+XCOPS: 7,""';
            case 'AT+XCOPS=8,"00101","0001"':
                return registered ? '+XCOPS: 8,"763836"' : null;
            case 'AT+XCOPS=9,"00101","0001"':
                return registered ? '+XCOPS: 9,"763836","763836"' : null;
            case "AT+CGATT?":
                return "+CGATT: " + +this.packet_registered();
            case "AT+XGENDATA":
                return '+XGENDATA: "","ICE3_MODEM_04.12.05_BL01","EEP_VERSION:0","EEP_REVISION:0","BOOTLOADER_VERSION:2.13",0,0';
            case "AT+XDRV=0,41,25":
                return "+XDRV: 0,41,1,0";
            case "AT+XDRV=10,2":
                return "+XDRV: 10,2,0";
            default: return this.packet_command(command, channel);
        }
    }

    packet_command(command, channel)
    {
        const define = /^AT\+CGDCONT=([1-9]\d?),"IP","([A-Z0-9.-]{0,100})"$/.exec(command);
        if(define) { this.contexts.set(Number(define[1]), define[2].toLowerCase()); return ""; }
        const undefine = /^AT\+CGDCONT=([1-9]\d?)$/.exec(command);
        if(undefine)
        {
            const context = Number(undefine[1]);
            if(context === this.data_context) this.disconnect();
            this.contexts.delete(context);
            this.dns_contexts.delete(context);
            return "";
        }
        if(command === "AT+CGDCONT?")
            return [...this.contexts].map(([id, apn]) => "+CGDCONT: " + id + ',"IP","' + apn + '","0.0.0.0",0,0').join("\r\n");
        const connect = /^AT\+CGDATA="M-RAW_IP",([1-9]\d?)$/.exec(command);
        if(connect)
        {
            const context = Number(connect[1]);
            if(!channel || this.data_channel || !this.activate(context)) return null;
            this.data_channel = channel;
            this.bus?.send("net0-mac", GUEST_MAC_STRING);
            return "CONNECT";
        }
        const activation = /^AT\+CGACT=([01]),([1-9]\d?)$/.exec(command);
        if(activation)
        {
            const context = Number(activation[2]);
            if(activation[1] === "1") return this.activate(context) ? "" : null;
            if(context === this.data_context) this.disconnect();
            return "";
        }
        if(command === "AT+CGACT?")
            return [...this.contexts.keys()].map(id => "+CGACT: " + id + "," + +(id === this.data_context)).join("\r\n");
        const address = /^AT\+CGPADDR=([1-9]\d?)$/.exec(command);
        if(address) return Number(address[1]) === this.data_context ? "+CGPADDR: " + this.data_context + ',"' + PDP_IP + '"' : null;
        const dns = /^AT\+XDNS=([1-9]\d?),([01])$/.exec(command);
        if(dns)
        {
            const context = Number(dns[1]);
            if(!this.contexts.has(context)) return null;
            if(dns[2] === "1") this.dns_contexts.add(context);
            else this.dns_contexts.delete(context);
            return "";
        }
        if(command === "AT+XDNS?")
            return this.dns_contexts.has(this.data_context) ? "+XDNS: " + this.data_context + ',"' + DNS_IP + '","0.0.0.0"' : "";
        if(/^AT\+XGAUTH=[1-9]\d?,[012],"[^"\r\n]{0,100}","[^"\r\n]{0,100}"$/.test(command)) return "";
        return null;
    }

    reset_mux()
    {
        this.error_reporting = 0;
        this.sim_report_channel = 0;
        this.sim_report_pending = false;
        this.signal_report_channel = 0;
        this.signal_due = Infinity;
        this.thermal_channel = 0;
        this.thermal_interval = 0;
        this.thermal_due = Infinity;
        this.operator_format = 0;
        this.registration_reports = new Map();
        this.registration_due = Infinity;
        this.packet_attach_at = Infinity;
        this.contexts = new Map();
        this.dns_contexts = new Set();
        this.disconnect();
        this.multiplexed = false;
        this.mux.reset();
        this.reply = EMPTY;
    }

    reset()
    {
        this.master_ready = false;
        this.clocked = false;
        this.ready_at = Infinity;
        this.release_at = Infinity;
        this.ready_retry_at = Infinity;
        this.ready = false;
        this.offset = 0;
        this.credits = 0;
        this.probe_after_credit_request = false;
        this.functionality = FULL_FUNCTIONALITY;
        this.sim_toolkit = 0;
        this.automatic_selection = true;
        this.radio_access = 1;
        this.preferred_access = 2;
        this.sent = this.received = 0;
        this.input = this.output = EMPTY;
        this.reset_mux();
    }

    status()
    {
        return { "configured": this.multiplexed && this.mux.channels.size > 1, "mode": this.functionality,
            "data_active": !!this.data_channel, "sent": this.sent, "received": this.received };
    }

    get_state()
    {
        const elapsed = this.gpio.clock.now();
        return [+this.ready, this.offset, this.credits, this.input.slice(), this.output.slice(), this.reply.slice(), +this.master_ready,
            Number.isFinite(this.ready_at) ? this.ready_at - elapsed : null, +this.clocked,
            Number.isFinite(this.release_at) ? this.release_at - elapsed : null, this.error_reporting,
            +this.multiplexed, this.mux.get_state(), this.functionality, this.operator_format, +this.automatic_selection,
            [...this.registration_reports], [...this.contexts], this.data_context, this.data_channel, this.data_pending.slice(),
            this.sent, this.received, this.radio_access, this.preferred_access, this.sim_toolkit,
            Number.isFinite(this.registration_due) ? this.registration_due - elapsed : null, [...this.dns_contexts],
            this.sim_report_channel, this.sim_report_pending, this.thermal_channel, this.thermal_interval,
            Number.isFinite(this.thermal_due) ? this.thermal_due - elapsed : null, this.signal_report_channel,
            Number.isFinite(this.signal_due) ? this.signal_due - elapsed : null,
            Number.isFinite(this.ready_retry_at) ? this.ready_retry_at - elapsed : null, this.probe_after_credit_request,
            Number.isFinite(this.packet_attach_at) ? this.packet_attach_at - elapsed : null];
    }
    set_state(state)
    {
        this.ready = !!state[0]; this.offset = state[1]; this.credits = state[2];
        this.input = state[3].slice(); this.output = state[4].slice(); this.reply = state[5].slice();
        this.master_ready = !!state[6]; this.ready_at = state[7] === null ? Infinity : this.gpio.clock.now() + state[7];
        this.clocked = !!state[8]; this.release_at = (state[9] === null || state[9] === undefined) ? Infinity : this.gpio.clock.now() + state[9];
        this.error_reporting = state[10] || 0;
        this.multiplexed = !!state[11];
        if(state[12]) this.mux.set_state(state[12]);
        else this.mux.reset();
        this.functionality = state[13] === 7 ? RADIO_DISABLED : state[13] ?? FULL_FUNCTIONALITY;
        this.operator_format = state[14] ?? 0;
        this.automatic_selection = state[15] === undefined || !!state[15];
        this.registration_reports = new Map(state[16]); this.contexts = new Map(state[17]);
        this.data_context = state[18] || 0; this.data_channel = state[19] || 0;
        this.data_pending = state[20]?.slice() || EMPTY;
        this.sent = state[21] || 0; this.received = state[22] || 0;
        this.radio_access = state[23] ?? 1; this.preferred_access = state[24] ?? 2;
        this.sim_toolkit = state[25] ?? 0;
        this.registration_due = (state[26] === null || state[26] === undefined) ? Infinity : this.gpio.clock.now() + state[26];
        this.dns_contexts = new Set(state[27]);
        this.sim_report_channel = state[28] || 0;
        this.sim_report_pending = !!state[29];
        this.thermal_channel = state[30] || 0;
        this.thermal_interval = state[31] || 0;
        this.thermal_due = (state[32] === null || state[32] === undefined) ? Infinity : this.gpio.clock.now() + state[32];
        this.signal_report_channel = state[33] || 0;
        this.signal_due = (state[34] === null || state[34] === undefined) ? Infinity : this.gpio.clock.now() + state[34];
        this.ready_retry_at = (state[35] === null || state[35] === undefined) ? Infinity : this.gpio.clock.now() + state[35];
        this.probe_after_credit_request = !!state[36];
        this.packet_attach_at = (state[37] === null || state[37] === undefined) ? Infinity : this.gpio.clock.now() + state[37];
        if(this.data_channel) this.bus?.send("net0-mac", GUEST_MAC_STRING);
    }
}
