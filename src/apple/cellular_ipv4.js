export const PDP_ADDRESS = [192, 168, 86, 100];
export const PDP_GATEWAY = [192, 168, 86, 1];
export const PDP_MTU = 1500;

const ROUTER_MAC = Uint8Array.of(0x52, 0x54, 0, 1, 2, 3);
const ETHERNET_HEADER = 14;

export function cellular_ipv4_length(packet)
{
    if(packet.length < 20 || packet[0] >>> 4 !== 4) return 0;
    const header = (packet[0] & 15) * 4, size = packet[2] << 8 | packet[3];
    return header >= 20 && size >= header && size <= PDP_MTU ? size : 0;
}

export function cellular_ipv4_receive(frame)
{
    if(frame[12] !== 8 || frame[13] !== 0) return null;
    const ip = frame.subarray(ETHERNET_HEADER), length = cellular_ipv4_length(ip);
    return length && length <= ip.length && PDP_ADDRESS.every((byte, i) => ip[16 + i] === byte) ? ip.slice(0, length) : null;
}

export function cellular_ipv4_frame(mac, ip)
{
    if(cellular_ipv4_length(ip) !== ip.length || !PDP_ADDRESS.every((byte, i) => ip[12 + i] === byte)) return null;
    const frame = new Uint8Array(ETHERNET_HEADER + ip.length);
    frame.set(ROUTER_MAC);
    frame.set(mac, 6);
    frame[12] = 8;
    frame.set(ip, ETHERNET_HEADER);
    return frame;
}
