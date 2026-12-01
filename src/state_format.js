export const STATE_MAGIC = 0x86768676;

/** @param {!Uint8Array} bytes */
export function is_state_stream(bytes)
{
    if(bytes.length < 8) return false;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return view.getUint32(0, true) === STATE_MAGIC && view.getUint32(4, true) % 2 === 1;
}
