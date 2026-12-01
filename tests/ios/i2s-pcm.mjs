import assert from "node:assert/strict";
import { AppleCDMA } from "../../src/apple/cdma.js";
import { AppleI2S } from "../../src/apple/audio.js";

let now = 0;
const mem8 = new Uint8Array(65536), events = [], signals = [], ports = new Map();
const cpu = {
    mem8, clock:{now:()=>now}, devices:{apple_timer:{regs:new Uint32Array(0x6000/4)}},
    io:{register_mmio:(base,size,port)=>ports.set(base,port)},
    ram_offset:(at,n)=>at>=0x40000000&&at+n<=0x40010000?at-0x40000000:-1,
    read_blob_physical:(at,n)=>mem8.slice(at-0x40000000,at-0x40000000+n),
};
const dma = new AppleCDMA(cpu,(n,level)=>signals.push([n,level]));
const i2s = new AppleI2S(cpu,0,{send:(name,value)=>events.push([name,value])},dma);
const v = new DataView(mem8.buffer), count = 441 * 4;
[0,0x103,0x40001000,count].forEach((w,i)=>v.setUint32(0x100+4*i,w,true));
for(let i=0;i<441;i++){v.setInt16(0x1000+4*i,8192,true);v.setInt16(0x1002+4*i,-16384,true);}
cpu.devices.apple_timer.regs[0x104/4]=44100*64;
i2s.write(0,1);
const base=26*4096;
dma.write(base+8,0x84500410);dma.write(base+12,count);dma.write(base+20,0x40000100);dma.write(base,0x19);
i2s.poll();assert.equal(i2s.frames,0,"PCM cannot play without elapsed hardware time");
now=5;i2s.poll();
assert.equal(i2s.frames,220);assert.equal(dma.channel[26*8+3],count-220*4);
assert.equal(dma.channel[26*8+4],0x40001000+220*4,"native position follows actual consumed PCM");
assert.equal(dma.channel[26*8+5],0x40000100);
assert.equal(signals.some(([,on])=>on),false,"no early completion");
now=10;i2s.poll();
assert.equal(i2s.frames,441);assert.ok(dma.channel[26*8]&0x80000);
const data=events.filter(([name])=>name==="dac-send-data");
assert.equal(data.reduce((n,[,channels])=>n+channels[0].length,0),441);
assert.equal(data[0][1][0][0],0.25);assert.equal(data[0][1][1][0],-0.5);
assert.ok(signals.some(([n,on])=>n===26&&on));

const arm = frames => {
    now=0;i2s.reset();dma.reset();events.length=0;signals.length=0;
    [0,0x103,0x40001000,frames*4].forEach((word,i)=>v.setUint32(0x100+4*i,word,true));
    for(let i=0;i<frames;i++)
    {
        v.setInt16(0x1000+4*i,(i%61-30)*512,true);
        v.setInt16(0x1002+4*i,(i*29%101-50)*256,true);
    }
    cpu.devices.apple_timer.regs[0x104/4]=8000*64;
    i2s.write(0,1);
    dma.write(base+8,0x84500410);dma.write(base+12,frames*4);
    dma.write(base+20,0x40000100);dma.write(base,0x19);
};
const packets = () => events.filter(([name])=>name==="dac-send-data").map(([,channels])=>channels);
arm(512);
for(let frame=1;frame<=512;frame++)
{
    now=frame/8;i2s.poll();
    assert.equal(i2s.frames,frame,"batching host packets does not delay native DMA progress");
}
assert.equal(packets().length,4,"tiny polling intervals coalesce into 128-frame host packets");
for(const channel of [0,1])
    assert.deepEqual(packets().flatMap(packet=>[...packet[channel]]),Array.from({length:512},(_,i)=>
        v.getInt16(0x1000+4*i+2*channel,true)/32768),"every stereo sample is delivered exactly once and in order");

arm(512);now=1;i2s.poll();
assert.equal(i2s.frames,8);assert.equal(packets().length,0,"short live tail waits for the host packet");
i2s.write(0,0);
assert.equal(packets().length,1);assert.equal(packets()[0][0].length,8,"serial clock stop flushes its valid tail");
assert.equal(dma.channel[26*8+3],(512-8)*4,"host flush cannot consume extra DMA");

arm(512);now=2.5;i2s.poll();
const saved_i2s=i2s.get_state(),saved_dma=dma.get_state();
now=16;i2s.poll();const expected_packet=packets().map(packet=>packet.map(samples=>[...samples]));
now=2.5;dma.set_state(saved_dma);i2s.set_state(saved_i2s);events.length=0;
now=16;i2s.poll();
assert.deepEqual(packets().map(packet=>packet.map(samples=>[...samples])),expected_packet,"snapshot restores the unpresented tail with the DMA cursor");
assert.equal(i2s.frames,128);
i2s.set_state(saved_i2s.slice(0,4));
assert.equal(i2s.get_state()[4].length,0,"old snapshots have no unpresented host tail");

arm(512);now=2.5;i2s.poll();
cpu.devices.apple_timer.regs[0x104/4]=16000*64;
now=2.5625;i2s.poll();i2s.write(0,0);
assert.deepEqual(packets().map(packet=>packet[0].length),[20,1],"a rate change flushes old-rate samples before the new-rate tail");
const old_tail=events.findIndex(([name])=>name==="dac-send-data"),new_rate=events.findIndex(([name,value])=>name==="dac-tell-sampling-rate"&&value===16000);
assert.ok(old_tail<new_rate,"the receiver sees the old tail before changing its sample clock");
console.log("PASS: clock-paced I2S DMA, bounded host packets, exact stereo samples, stop/rate tails and snapshot restoration");
