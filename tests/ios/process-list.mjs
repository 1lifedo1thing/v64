import { STATE_OFFSETS } from "../../src/arm/state_layout.js";

function xnu_memory(cpu, ram)
{
    const state = new DataView(cpu.wasm_memory.buffer, cpu.state_base);
    const memory = new DataView(cpu.mem8.buffer, cpu.mem8.byteOffset, cpu.mem8.length);
    const phys = a => a >= ram && a - ram <= memory.byteLength - 4 ? memory.getUint32(a - ram, true) : 0;
    const n = state.getUint32(STATE_OFFSETS.a32_ttbcr, true) & 7;
    function translate(a)
    {
        const ttbr1 = n !== 0 && a >>> (32 - n) !== 0;
        const ttbr = state.getUint32(ttbr1 ? STATE_OFFSETS.ttbr1_el1 : STATE_OFFSETS.ttbr0_el1, true);
        const table_bits = ttbr1 ? 14 : 14 - n;
        const section = phys(((ttbr & -(1 << table_bits)) >>> 0) + (a >>> 20) * 4);
        if((section & 3) === 2) return ((section & 0xFFF00000) | (a & 0xFFFFF)) >>> 0;
        if((section & 3) !== 1) return 0;
        const page = phys(((section & 0xFFFFFC00) >>> 0) + (a >>> 12 & 255) * 4);
        return page & 2 ? ((page & 0xFFFFF000) | a & 4095) >>> 0 : 0;
    }
    return {
        word: a => phys(translate(a)),
        string(address, limit) {
            let value = "";
            for(let i = 0; i < limit; i++)
            {
                const at = translate(address + i) - ram;
                if(at < 0 || at >= memory.byteLength) return "";
                const byte = memory.getUint8(at);
                if(byte === 0) break;
                if(byte < 32 || byte > 126) return "";
                value += String.fromCharCode(byte);
            }
            return value;
        },
    };
}

// Read a stopped application core's XNU process list. Starting at the
// kernel process, follow the BSD LIST_ENTRY predecessor links.
export function process_list(cpu, { ram = 0x40000000, kernproc = 0x8033CBB8, name_offset = 0x170 } = {})
{
    const { word, string } = xnu_memory(cpu, ram), list = [], seen = new Set();
    let p = word(kernproc);
    while(p >= 0x80000000 && !seen.has(p) && seen.size < 2048)
    {
        seen.add(p);
        const name = string(p + name_offset, 32);
        if(!name) break;
        list.push({ pid: word(p + 8), name });
        const prev = word(p + 4);
        if(!prev || word(prev) !== p) break;
        p = prev;
    }
    return list;
}
