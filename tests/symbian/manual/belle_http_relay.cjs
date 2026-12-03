// Optional local acceptance fixture. Requires Node and the ws package.
// The virtual SIM sees a single HTTP origin at 192.0.2.1.
"use strict";
const { randomInt: random_int } = require("node:crypto");
const { WebSocketServer } = require("ws");
const marker = "N8 " + random_int(100000, 1000000);
const server = new WebSocketServer({ host: "127.0.0.1", port: Number(process.argv[2] || 19496), maxPayload: 65536 });
server.on("listening", () => console.log("Guest URL http://192.0.2.1/  Expected " + marker));
server.on("connection", ws => {
    const streams = new Map();
    const send = (type, id, data) => {
        const header = Buffer.alloc(5);
        header[0] = type;
        header.writeUInt32LE(id, 1);
        ws.send(Buffer.concat([header, data]));
    };
    send(3, 0, Buffer.from([64, 0, 0, 0]));
    ws.on("message", packet => {
        if(packet.length < 5) return ws.close(1002);
        const id = packet.readUInt32LE(1);
        if(packet[0] === 1)
        {
            if(packet.length >= 8 && packet[5] === 1 && packet.readUInt16LE(6) === 80 &&
                packet.toString("ascii", 8) === "192.0.2.1" && streams.size < 16) streams.set(id, "");
            else send(4, id, Buffer.from([0x47]));
            return;
        }
        if(packet[0] === 4) { streams.delete(id); return; }
        if(packet[0] !== 2 || !streams.has(id)) return;
        const request = streams.get(id) + packet.toString("latin1", 5);
        if(request.length > 8192) return ws.close(1009);
        if(!request.includes("\r\n\r\n")) { streams.set(id, request); return; }
        const ok = /^GET \/ HTTP\/1\.[01]\r\n/.test(request);
        const body = ok ? "<html><head><title>v86 Belle</title></head><body><h1>" + marker + "</h1></body></html>" : "";
        const headers = ["HTTP/1.0 " + (ok ? "200 OK" : "404 Not Found"), "Content-Type: text/html",
            "Cache-Control: no-store", "Connection: close", "Content-Length: " + body.length, "", ""].join("\r\n");
        console.log(request.split("\r\n")[0], request.match(/^User-Agent: (.+)$/im)?.[1], ok ? marker : "");
        send(2, id, Buffer.from(headers + body));
        send(4, id, Buffer.from([2]));
        streams.delete(id);
    });
});
