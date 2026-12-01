import assert from "node:assert/strict";
import { Worker } from "node:worker_threads";
import { PostedFIFO } from "../../src/parallel/posted_fifo.js";

// Force both the signed counter wrap and repeated full/empty transitions.
for(const start of [0, 0x7FFFFFF0, -16])
{
    const fifo = new PostedFIFO();
    fifo.words[0] = fifo.words[1] = start;
    const worker = new Worker(`
        const {parentPort, workerData} = require('node:worker_threads');
        (async()=>{
            const {PostedFIFO} = await import(workerData.module);
            const fifo = new PostedFIFO(workerData.buffer);
            for(let i=0;i<4096;i++) fifo.post_mmio(i ^ 0x87654321, 0, 0, 0, 0, ()=>{}, ()=>false);
            fifo.flush(()=>false);
            parentPort.postMessage('flushed');
        })().catch(e=>{throw e});
    `, { eval: true, workerData: { buffer: fifo.buffer,
        module: new URL("../../src/parallel/posted_fifo.js", import.meta.url).href } });
    let finished = false, failed;
    worker.on("message", message => { assert.equal(message, "flushed");finished = true; });
    worker.on("error", error => { failed = error; });
    const values = [], deadline = Date.now() + 10000;
    try
    {
        while(!finished)
        {
            if(failed) throw failed;
            assert.ok(Date.now() < deadline, "producer flush must finish");
            const count = fifo.drain_mmio(value => values.push(value));
            assert.ok(count <= 64, "a batch cannot starve other devices");
            await new Promise(resolve => setTimeout(resolve, 0));
        }
        assert.equal(values.length, 4096);
        assert.deepEqual(values, Array.from({length:4096}, (_, i) => i ^ 0x87654321));
        assert.equal(fifo.drain_mmio(() => assert.fail("no duplicated word")), 0);
        fifo.flush(() => assert.fail("an empty queue does not wait"));
    }
    finally { await worker.terminate(); }
}
const full = new PostedFIFO();
full.words[1] = 64;
assert.throws(() => full.post_mmio(1, 0, 0, 0, 0, () => assert.fail("no write after shutdown"), () => true), /shut down/);
assert.throws(() => full.flush(() => true), /shut down/);
// Packet fields must survive independently: in particular a 64-bit value
// or offset cannot lose its high half while batching nearby registers.
const packets = new PostedFIFO();
packets.words[0] = packets.words[1] = -20;
const writer = new Worker(`
    const {parentPort,workerData}=require('node:worker_threads');
    (async()=>{
        const {PostedFIFO}=await import(workerData.module),fifo=new PostedFIFO(workerData.buffer);
        for(let i=0;i<4096;i++)fifo.post_mmio((i&4095)|[1,2,4,8][i&3]<<24,i*0x10203|0,i^0x87654321,~i,i*17,()=>{},()=>false);
        fifo.flush(()=>false);parentPort.postMessage('done');
    })().catch(e=>{throw e});
`,{eval:true,workerData:{buffer:packets.buffer,module:new URL("../../src/parallel/posted_fifo.js",import.meta.url).href}});
let finished=false,error,index=0;
writer.on("message",()=>finished=true);writer.on("error",e=>error=e);
const deadline=Date.now()+10000;
try {
    while(!finished) {
        if(error) throw error;
        assert.ok(Date.now()<deadline);
        const count=packets.drain_mmio((...actual)=>{
            const i=index++;
            assert.deepEqual(actual,[(i&4095)|[1,2,4,8][i&3]<<24,i*0x10203|0,i^0x87654321,~i,i*17]);
        });
        assert.ok(count<=64);
        await new Promise(r=>setTimeout(r,0));
    }
    assert.equal(index,4096);packets.flush(()=>assert.fail("empty packet queue"));
} finally { await writer.terminate(); }
// A burst wakes the owner once. Publishing during consumption must rearm
// the wake even though that publication was outside the WRITE snapshot.
const raced = new PostedFIFO();
let wakes = 0;
const wake = () => wakes++;
for(let i = 0; i < 3; i++) raced.post_mmio(i, 0, 0, 0, 0, wake, () => false);
assert.equal(wakes, 1);
const seen = [];
assert.equal(raced.drain_mmio(value => {
    seen.push(value);
    if(value === 0) raced.post_mmio(3, 0, 0, 0, 0, wake, () => false);
}, wake), 3);
assert.equal(wakes, 2, "the consumer supplies the wake skipped by a racing producer");
assert.equal(raced.drain_mmio(value => seen.push(value), wake), 1);
assert.deepEqual(seen, [0, 1, 2, 3]);
raced.post_mmio(4, 0, 0, 0, 0, wake, () => false);
assert.equal(wakes, 3, "an empty queue is rearmed");
raced.drain_mmio(() => {}, wake);

// No periodic polling: make real progress using only the coalesced wakes,
// including publications racing the consumer's batch completion.
const notified = new PostedFIFO(), delivered = [];
const notifying = new Worker(`
    const {parentPort,workerData}=require('node:worker_threads');
    (async()=>{
        const {PostedFIFO}=await import(workerData.module),fifo=new PostedFIFO(workerData.buffer);
        for(let i=0;i<4096;i++)fifo.post_mmio(i,0,0,0,0,()=>parentPort.postMessage('wake'),()=>false);
        fifo.flush(()=>false);parentPort.postMessage('done');
    })().catch(e=>{throw e});
`, {eval:true,workerData:{buffer:notified.buffer,module:new URL("../../src/parallel/posted_fifo.js",import.meta.url).href}});
try
{
    await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(Error("coalesced wake lost; owner does not poll")), 10000);
        const consume = () => {
            try { assert.ok(notified.drain_mmio(value => delivered.push(value), schedule) <= 64); }
            catch(error) { clearTimeout(timeout);reject(error); }
        };
        const schedule = () => setImmediate(consume);
        notifying.on("error", error => { clearTimeout(timeout);reject(error); });
        notifying.on("message", message => {
            if(message === "wake") schedule();
            else { clearTimeout(timeout);resolve(); }
        });
    });
    assert.deepEqual(delivered, Array.from({length:4096}, (_, i) => i));
}
finally { await notifying.terminate(); }
console.log("PASS: posted FIFO preserves every word, bounded backpressure, flush, shutdown, counter wrap and coalesced wake races");
