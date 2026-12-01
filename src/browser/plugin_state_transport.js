// Blob parts are immutable across structured clone. The GPU archive's byte
// arrays travel as these parts, and each side materializes them one at a time.
function pack(value)
{
    if(value instanceof Uint8Array) return new Blob([value]);
    if(Array.isArray(value)) return value.map(pack);
    return value;
}

async function unpack(value)
{
    if(value instanceof Blob) return new Uint8Array(await value.arrayBuffer());
    if(!Array.isArray(value)) return value;
    const result = [];
    for(const child of value) result.push(await unpack(child));
    return result;
}

export function pack_plugin_states(states)
{
    return Object.entries(states).map(([name, state]) => [name, pack(state)]);
}

export async function unpack_plugin_states(entries)
{
    const states = Object.create(null);
    for(const [name, state] of entries) states[name] = await unpack(state);
    return states;
}

export function send_plugin_preflight(port, states)
{
    return new Promise((resolve, reject) => {
        port.onmessage = event => {
            if(event.data["error"])
            {
                const error = new Error(event.data["error"]);
                error.name = event.data["name"] || "Error";
                reject(error);
            }
            else resolve();
        };
        port.onmessageerror = () => reject(new Error("Invalid snapshot preflight response"));
        port.postMessage(pack_plugin_states(states));
    });
}

export function receive_plugin_preflight(port, prepare)
{
    let states = Object.create(null);
    port.onmessage = async event => {
        try
        {
            states = await unpack_plugin_states(event.data);
            await prepare(states);
            port.postMessage({});
        }
        catch(error) { port.postMessage({ "error": String(error?.message || error), "name": error?.name }); }
    };
    port.onmessageerror = () => port.postMessage({ "error": "Invalid snapshot host state message" });
    return () => states;
}
