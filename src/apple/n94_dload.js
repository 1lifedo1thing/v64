import { sha256_hex } from "../image/sha256.js";
import { N94Sahara } from "./n94_sahara.js";

const WRITE_BASE = 0x20012000;
const MAX_CHUNK = 1024;
const MAX_IMAGE = 128 * 1024;
const MAX_FRAME = 7 + MAX_CHUNK + 2;
const BOOT_VERSION = new TextEncoder().encode("PBL_1.0");

// Original DBL and RestoreDBL binaries from the supported 10B329 and 13G37
// Trek bundles. The model accepts their downloads without running ARM firmware.
const TREK_BOOTLOADERS = new Map([
    ["e1d4b3fbe1786a4cc05a2e4d3528765d158752a500fb0f0d92913d39d63ca446", "10B329"],
    ["1dcef3523edc6c2c36805fb79b6f8258839c391bc298cb4af2ee9626af0cfb96", "10B329"],
    ["832e242bb097f7a418f84605f969baaf782238910d189fcae2720052835a28b8", "13G37"],
    ["9c3cae0ebfcaa47ee225a824a7e2964d94a86ffe8f106620be0f47cadd7aff68", "13G37"],
]);

// The Qualcomm bootloader uses HDLC with the reflected CRC-16/X.25 FCS.
function dload_crc(bytes)
{
    let crc = 0xFFFF;
    for(const byte of bytes)
    {
        crc ^= byte;
        for(let bit = 0; bit < 8; bit++) crc = crc >>> 1 ^ (crc & 1 ? 0x8408 : 0);
    }
    return crc ^ 0xFFFF;
}

function dload_frame(payload)
{
    const crc = dload_crc(payload);
    const frame = [0x7E];
    for(const value of [...payload, crc & 0xFF, crc >>> 8])
    {
        if(value === 0x7D || value === 0x7E) frame.push(0x7D, value ^ 0x20);
        else frame.push(value);
    }
    frame.push(0x7E);
    return Uint8Array.from(frame);
}

export class N94Dload
{
    constructor()
    {
        /** @type {?Array<number>} */ this.frame = null;
        this.escaped = false;
        /** @type {?Uint8Array} */ this.image = null;
        /** @type {?N94Sahara} */ this.sahara = null;
        this.image_size = 0;
    }

    reset()
    {
        this.reset_transfer();
        this.image = null;
        this.sahara = null;
        this.image_size = 0;
    }

    reset_transfer()
    {
        this.frame = null;
        this.escaped = false;
    }

    /** @param {function(!Uint8Array):void} reply */
    receive(bytes, reply)
    {
        if(this.sahara) return this.sahara.receive(bytes, reply);
        for(const byte of bytes)
        {
            if(byte === 0x7E)
            {
                if(this.frame && this.frame.length >= 3 && !this.escaped)
                {
                    const payload = Uint8Array.from(this.frame.slice(0, -2));
                    const checksum = this.frame.at(-2) | this.frame.at(-1) << 8;
                    if(dload_crc(payload) === checksum)
                    {
                        const response = this.command(payload);
                        if(response) reply(dload_frame(response));
                        if(this.sahara)
                        {
                            reply(this.sahara.hello());
                            return;
                        }
                    }
                }
                this.frame = [];
                this.escaped = false;
            }
            else if(this.frame)
            {
                if(this.escaped) this.frame.push(byte ^ 0x20);
                else if(byte !== 0x7D) this.frame.push(byte);
                this.escaped = !this.escaped && byte === 0x7D;
                if(this.frame.length > MAX_FRAME) this.frame = null;
            }
        }
    }

    command(payload)
    {
        const opcode = payload[0];
        if(payload.length === 1 && opcode === 0x07) return [0x08, 3, 1, MAX_CHUNK >>> 8, 0, 0, 0, 0];
        if(payload.length === 1 && opcode === 0x0C) return [0x0D, BOOT_VERSION.length, ...BOOT_VERSION];
        // A newly created virtual baseband has no device-specific fuses.
        if(payload.length === 2 && opcode === 0x14 && payload[1] === 0xDD) return [0x14, 32, 0, 0, 0, 0];
        if(opcode === 0x0F && payload.length >= 7) return this.write(payload);
        if(opcode === 0x05 && payload.length === 5)
        {
            const address = new DataView(payload.buffer).getUint32(1);
            if(address !== WRITE_BASE && address !== WRITE_BASE + 40) return [0x03, 0, 2];
            const build = this.image && TREK_BOOTLOADERS.get(sha256_hex(this.image.subarray(0, this.image_size)));
            if(!build) return [0x03, 0, 7];
            this.image = null;
            this.image_size = 0;
            this.sahara = new N94Sahara(build);
            return [0x02];
        }
        return null;
    }

    write(payload)
    {
        const view = new DataView(payload.buffer);
        const offset = view.getUint32(1) - WRITE_BASE, length = view.getUint16(5);
        if(!length || length > MAX_CHUNK || length !== payload.length - 7) return [0x03, 0, 3];
        if(offset < 0 || offset > this.image_size || offset + length > MAX_IMAGE) return [0x03, 0, 2];
        if(!this.image) this.image = new Uint8Array(MAX_IMAGE);
        this.image.set(payload.subarray(7), offset);
        this.image_size = Math.max(this.image_size, offset + length);
        return [0x02];
    }

    get_state()
    {
        return [this.frame?.slice() ?? null, this.escaped, this.image?.slice(0, this.image_size) ?? null,
            this.sahara?.get_state() ?? null];
    }

    set_state(state)
    {
        this.reset();
        if(!state) return;
        this.frame = state[0]?.slice() ?? null;
        this.escaped = state[1];
        if(state[2])
        {
            this.image = new Uint8Array(MAX_IMAGE);
            this.image.set(state[2]);
            this.image_size = state[2].length;
        }
        if(state[3])
        {
            this.sahara = new N94Sahara(state[3][0]);
            this.sahara.set_state(state[3]);
        }
    }
}
