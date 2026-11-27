// Legacy install metadata omitted the N90 model. New targets always carry it.
import { n90_kernel_hashes, n90_trust_kernel, N90_TRUST_CAPACITY } from "./guest_load.js";
import { n94_kernel_hashes, n94_trust_kernel, n94_trust_layout } from "./n94_trust.js";

export function install_target(state = {})
{
    if(!state || typeof state !== "object") throw new Error("Unsupported iPhone installation target");
    const model = state.model === undefined ? "iPhone3,1" : state.model, build = state.build === undefined ? "10B329" : state.build;
    if(model === "iPhone3,1" && build === "10B329") return { model, build, capacity: N90_TRUST_CAPACITY,
        head_physical: 0x40423B3C, static_head: 0x80424120, physical_min: 0x40400000, physical_end: 0x60000000, virtual_delta: 0x40000000 };
    if(model === "iPhone4,1" && ["10B329", "13G37"].includes(build))
    {
        const layout = n94_trust_layout(build);
        return { model, build, capacity: layout.capacity, head_physical: layout.head, static_head: layout.address,
            physical_min: 0x80400000, physical_end: 0xA0000000, virtual_delta: 0 };
    }
    throw new Error("Unsupported iPhone installation target");
}

export function install_kernel_hashes(kernel, state)
{
    const target = install_target(state);
    return target.model === "iPhone4,1" ? n94_kernel_hashes(kernel, target.build) : n90_kernel_hashes(kernel);
}

export function trust_install_kernel(kernel, hashes, state)
{
    const target = install_target(state);
    return target.model === "iPhone4,1" ? n94_trust_kernel(kernel, hashes, target.build) : n90_trust_kernel(kernel, hashes);
}
