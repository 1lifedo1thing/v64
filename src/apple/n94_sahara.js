import { SHA256 } from "../image/sha256.js";

const SAHARA_HELLO = 1;
const SAHARA_HELLO_RESPONSE = 2;
const SAHARA_READ_DATA = 3;
const SAHARA_END_IMAGE = 4;
const SAHARA_DONE = 5;
const SAHARA_DONE_RESPONSE = 6;
const SAHARA_IMAGE_PENDING = 0;
const SAHARA_IMAGE_COMPLETE = 1;
const SAHARA_INVALID_IMAGE = 0x25;
const CHUNK_SIZE = 32 * 1024;
const WAIT_HELLO = 0;
const RECEIVE_IMAGE = 1;
const WAIT_DONE = 2;
const COMPLETE = 3;
const FAILED = 4;

// OSBL and AMSS from the original Trek bundles. The DBL received from
// the guest selects the matching release before this protocol starts.
const IMAGES = {
    "10B329": [
        { id: 11, size: 450640, hash: "7c60bf866b17fa29b40741eafc705b3551620c49fe1622378d9ac9d7889a1c2d" },
        { id: 2, size: 19759104, hash: "3cc457788fa994957e70970487a202d9839c8d162e839c6ec06331724ed6c826" },
    ],
    "13G37": [
        { id: 11, size: 451664, hash: "927c223e90295875616ce819003dd319cc03924de73906ae012a40f1ef2079e4" },
        { id: 2, size: 19775488, hash: "e7760e16aecc5bc3d302750462099ec65030ad537c2f4c69dfa0877678da314b" },
    ],
};

function packet(opcode, ...fields)
{
    const bytes = new Uint8Array(8 + fields.length * 4), view = new DataView(bytes.buffer);
    view.setUint32(0, opcode, true);
    view.setUint32(4, bytes.length, true);
    for(let i = 0; i < fields.length; i++) view.setUint32(8 + i * 4, fields[i], true);
    return bytes;
}

export class N94Sahara
{
    constructor(build)
    {
        this.build = build;
        this.images = IMAGES[build];
        this.phase = WAIT_HELLO;
        this.image_index = 0;
        this.offset = 0;
        this.remaining = 0;
        /** @type {?SHA256} */ this.hash = null;
    }

    hello()
    {
        return packet(SAHARA_HELLO, 2, 1, 1024, SAHARA_IMAGE_PENDING, 0, 0, 0, 0, 0, 0);
    }

    /** @param {function(!Uint8Array):void} reply */
    receive(bytes, reply)
    {
        if(this.phase === RECEIVE_IMAGE)
        {
            if(bytes.length > this.remaining) return;
            this.hash.update(bytes);
            this.remaining -= bytes.length;
            this.offset += bytes.length;
            if(!this.remaining) reply(this.next_chunk());
            return;
        }
        if(bytes.length < 8) return;
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const opcode = view.getUint32(0, true), length = view.getUint32(4, true);
        if(length !== bytes.length) return;
        if(this.phase === WAIT_HELLO && opcode === SAHARA_HELLO_RESPONSE && length === 48)
        {
            if(view.getUint32(16, true) || view.getUint32(20, true) !== SAHARA_IMAGE_PENDING) return;
            this.hash = new SHA256();
            this.offset = 0;
            this.phase = RECEIVE_IMAGE;
            reply(this.next_chunk());
        }
        else if(this.phase === WAIT_DONE && opcode === SAHARA_DONE && length === 8)
        {
            const complete = ++this.image_index === this.images.length;
            this.phase = complete ? COMPLETE : WAIT_HELLO;
            reply(packet(SAHARA_DONE_RESPONSE, complete ? SAHARA_IMAGE_COMPLETE : SAHARA_IMAGE_PENDING));
            if(!complete) reply(this.hello());
        }
    }

    next_chunk()
    {
        const { id, size, hash } = this.images[this.image_index];
        if(this.offset === size)
        {
            const valid = this.hash.hex() === hash;
            this.hash = null;
            this.phase = valid ? WAIT_DONE : FAILED;
            return packet(SAHARA_END_IMAGE, id, valid ? 0 : SAHARA_INVALID_IMAGE);
        }
        this.remaining = Math.min(CHUNK_SIZE, size - this.offset);
        return packet(SAHARA_READ_DATA, id, this.offset, this.remaining);
    }

    ready() { return this.phase === COMPLETE; }

    get_state()
    {
        return [this.build, this.phase, this.image_index, this.offset, this.remaining, this.hash?.get_state() ?? null];
    }

    set_state(state)
    {
        this.phase = state[1];
        this.image_index = state[2];
        this.offset = state[3];
        this.remaining = state[4];
        if(state[5])
        {
            this.hash = new SHA256();
            this.hash.set_state(state[5]);
        }
        else this.hash = null;
    }
}
