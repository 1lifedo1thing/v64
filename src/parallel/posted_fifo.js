// One producer (a vCPU), one consumer (the devices' thread). Every access is
// retained in order. This is host transport, emptied before a core parks;
// it is not guest state and never replaces a device's command parser.
const CAPACITY = 64;
const READ = 0, WRITE = 1, WAKE = 2, DATA = 3;
const WORDS = 5; // packed owner/width, offset low/high, value low/high

export class PostedFIFO
{
    constructor(buffer = new SharedArrayBuffer((DATA + CAPACITY * WORDS) * 4))
    {
        this.buffer = buffer;
        this.words = new Int32Array(buffer);
    }

    reserve(shutdown)
    {
        const words = this.words;
        const write = Atomics.load(words, WRITE);
        for(;;)
        {
            const read = Atomics.load(words, READ);
            if((write - read >>> 0) < CAPACITY) break;
            if(shutdown()) throw new Error("machine shut down during posted I/O");
            Atomics.wait(words, READ, read, 1000);
        }
        return write;
    }

    publish(write, wake)
    {
        Atomics.store(this.words, WRITE, write + 1);
        // One notification covers the pending batch. The consumer rearms
        // it after draining, with a second queue check to close the race.
        if(Atomics.compareExchange(this.words, WAKE, 0, 1) === 0) wake();
    }

    post_mmio(address, offset_low, offset_high, value_low, value_high, wake, shutdown)
    {
        const write = this.reserve(shutdown), at = DATA + (write >>> 0) % CAPACITY * WORDS;
        this.words[at] = address;
        this.words[at + 1] = offset_low; this.words[at + 2] = offset_high;
        this.words[at + 3] = value_low; this.words[at + 4] = value_high;
        this.publish(write, wake);
    }

    flush(shutdown)
    {
        const words = this.words, write = Atomics.load(words, WRITE);
        for(;;)
        {
            const read = Atomics.load(words, READ);
            if(read === write) return;
            if(shutdown()) throw new Error("machine shut down during posted I/O");
            Atomics.wait(words, READ, read, 1000);
        }
    }

    // A bounded batch: a busy producer cannot starve the machine's core,
    // timers or other devices. Publish the slot release after consumption.
    drain_mmio(consume, wake = () => {})
    {
        const words = this.words, end = Atomics.load(words, WRITE);
        let read = Atomics.load(words, READ), count = 0;
        while(read !== end)
        {
            const at = DATA + (read >>> 0) % CAPACITY * WORDS;
            consume(words[at], words[at + 1], words[at + 2], words[at + 3], words[at + 4]);
            read = read + 1 | 0;
            count++;
        }
        if(count)
        {
            Atomics.store(words, READ, read);
            Atomics.notify(words, READ);
        }
        Atomics.store(words, WAKE, 0);
        // A producer may have published after our WRITE snapshot but before
        // rearming. It saw WAKE=1 and did not notify; wake the owner here.
        // If it published after rearming, its CAS already supplied the wake.
        if(Atomics.load(words, WRITE) !== read && Atomics.compareExchange(words, WAKE, 0, 1) === 0) wake();
        return count;
    }
}
