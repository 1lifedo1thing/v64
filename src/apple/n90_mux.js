// 3GPP TS 27.010 basic mode. IFX carries a stream of these frames; its
// packet boundaries do not delimit the underlying serial channels.
const FLAG = 0xF9;
const PF = 0x10, SABM = 0x2F, UA = 0x63, DISC = 0x43, DM = 0x0F, UIH = 0xEF;
const PN = 0x81, MSC = 0xE1, TEST = 0x21;
const MAX_FRAME = 1500;
const MAX_REPLY = 8192;

function fcs(header)
{
    let value = 0xFF;
    for(const byte of header)
    {
        value ^= byte;
        for(let bit = 0; bit < 8; bit++) value = value >>> 1 ^ (value & 1 ? 0xE0 : 0);
    }
    return 0xFF - value;
}

function encode(address, control, payload)
{
    const size = payload.length;
    const length = size < 128 ? [size << 1 | 1] : [(size & 127) << 1, size >>> 7];
    const header = [address, control, ...length];
    return Uint8Array.of(FLAG, ...header, ...payload, fcs(header), FLAG);
}

export class N90Mux
{
    constructor(command)
    {
        this.command = command;
        this.channels = new Set();
        this.pending = new Uint8Array(0);
    }

    receive(input)
    {
        const bytes = new Uint8Array(this.pending.length + input.length);
        bytes.set(this.pending);
        bytes.set(input, this.pending.length);
        this.pending = new Uint8Array(0);
        const replies = [];
        for(let cursor = 0; cursor < bytes.length;)
        {
            const start = bytes.indexOf(FLAG, cursor);
            if(start < 0) break;
            if(start + 4 > bytes.length) { this.pending = bytes.slice(start); break; }
            cursor = start + 1;
            const address = bytes[start + 1], control = bytes[start + 2], length = bytes[start + 3];
            if(address === FLAG || !(address & 1)) continue;
            const short = !!(length & 1);
            if(!short && start + 5 > bytes.length) { this.pending = bytes.slice(start); break; }
            const data = start + (short ? 4 : 5), size = (length >>> 1) + (short ? 0 : bytes[start + 4] << 7);
            if(size > MAX_FRAME) continue;
            const end = data + size;
            if(end + 2 > bytes.length) { this.pending = bytes.slice(start); break; }
            if(bytes[end + 1] !== FLAG || bytes[end] !== fcs(bytes.subarray(start + 1, data))) continue;
            const reply = this.frame(address, control, bytes.subarray(data, end));
            if(reply && replies.length + reply.length <= MAX_REPLY) replies.push(...reply);
            cursor = end + 1;
        }
        return Uint8Array.from(replies);
    }

    frame(address, control, payload)
    {
        const channel = address >>> 2;
        const type = control & ~PF;
        const command = !!(address & 2);
        const response = channel << 2 | 3;
        if(type === SABM && command)
        {
            if(channel && !this.channels.has(0)) return encode(response, DM | PF, []);
            const opened = this.channels.has(channel);
            this.channels.add(channel);
            const reply = encode(response, UA | PF, []);
            if(!channel || opened) return reply;
            // After opening a data link, advertise RTC, RTR and DV on DLCI 0
            // before sending data. The address uses the responder's command bit.
            const status = this.modem_status(channel, true);
            return Uint8Array.of(...reply, ...status);
        }
        if(type === DISC && command)
        {
            if(!this.channels.delete(channel)) return encode(response, DM | PF, []);
            if(channel === 0) this.channels.clear();
            return encode(response, UA | PF, []);
        }
        if(type !== UIH || !this.channels.has(channel)) return null;
        if(channel)
        {
            return this.send(channel, this.command(channel, payload));
        }
        if(payload.length < 2 || (payload[0] & 3) !== 3 || payload[1] !== ((payload.length - 2) << 1 | 1)) return null;
        const message = payload[0] & ~2;
        if(message !== TEST && (message !== PN || payload.length !== 10) && (message !== MSC || payload.length < 4))
            return encode(response, UIH, [0x11, 3, payload[0]]);
        const result = payload.slice();
        result[0] = message;
        if(message === PN)
        {
            result[3] = 0; // Basic mode, with flow control at the IFX layer.
            const requested = result[6] | result[7] << 8, granted = Math.min(requested, MAX_FRAME);
            result[6] = granted & 255;
            result[7] = granted >>> 8;
            result[9] = 0;
        }
        return encode(response, UIH, result);
    }

    modem_status(channel, carrier)
    {
        if(!this.channels.has(channel)) return null;
        return this.send(0, Uint8Array.of(MSC | 2, 5, channel << 2 | 3, carrier ? 0x8D : 0x0D), true);
    }

    send(channel, payload, unsolicited = false)
    {
        if(!this.channels.has(channel) || !payload.length || payload.length > MAX_FRAME) return null;
        return encode(channel << 2 | (unsolicited ? 1 : 3), UIH, payload);
    }

    reset() { this.channels.clear(); this.pending = new Uint8Array(0); }
    get_state() { return [[...this.channels], this.pending.slice()]; }
    set_state(state) { this.channels = new Set(state[0]); this.pending = state[1].slice(); }
}
