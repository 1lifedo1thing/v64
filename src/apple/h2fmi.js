// The transfer FIFO, command sequencer and ECC of each controller.
// A5 also maps the PPN macro engine, program RAM and operand RAM.
import { NAND_DATA, NAND_PAGE } from "./nand.js";
import { PPN_CAUS, PPN_BLOCKS_PER_CAU, PPN_DATA, PPN_META, PPN_PAGE, PPN_MLC_PAGES, PPN_SLC_PAGES } from "./ppn_geometry.js";

const ERASED = new Uint8Array(NAND_PAGE).fill(255);
const PPN_FIRMWARE = new TextEncoder().encode("010900P_R010000\0");
const PPN_ID = Uint8Array.of(0x50, 0x50, 0x4E, 1, 0, 3, 0, 0);
const PPN_FACTORY_BBT = new Uint8Array(Math.ceil(PPN_BLOCKS_PER_CAU / 8)).fill(255);
const PPN_ERASED = new Uint8Array(PPN_PAGE).fill(255);
const PPN_SECTOR = 4096, PPN_SECTORS = PPN_DATA / PPN_SECTOR;
const PPN_SECTOR_META = PPN_META / PPN_SECTORS, PPN_COLUMN_STRIDE = PPN_SECTOR + PPN_SECTOR_META;
const PPN_COMMAND = 0x3000, PPN_OPERAND = 0x3014, PPN_EVENTS = 0x3020;

// Geometry of the virtual PPN 1.0.3 chip used for controller bring-up.
function ppn_parameters()
{
    const bytes = new Uint8Array(512), view = new DataView(bytes.buffer);
    const fields = (offset, words) => words.forEach((value, i) => view.setUint32(offset + 4 * i, value, true));
    bytes.set(new TextEncoder().encode("PPN Device Info"), 0);
    fields(0x10, [PPN_CAUS, 4, PPN_BLOCKS_PER_CAU, 11, PPN_MLC_PAGES, PPN_SLC_PAGES, 8, 1, 2, PPN_PAGE]);
    bytes.set([20, 12, 10, 5, 20, 5, 10, 0, 20, 10, 10], 0xA0);
    // PPN's prepare buffer holds page addresses, not page data. The 13G37
    // IOP checks this limit before queuing a multi-page program command.
    const prep_pages = (1 << 20) / PPN_DATA;
    fields(0xE0, [4, 2, 4, prep_pages, 10, 20, 100, 100]);
    return bytes;
}

export class AppleH2FMI
{
    constructor(cpu, base, bus = 0, nand = null, signal = level => {}, dma = null, wait_for_io = null, ppn = false)
    {
        this.base = base;
        this.dma = dma;
        this.wait_for_io = wait_for_io;
        this.nand = nand;
        this.ppn = ppn;
        this.bus = bus;
        this.signal = signal;
        this.page = null;
        this.read_stream = null;
        this.column = 0;
        this.program = null;
        this.program_address = null;
        this.pio_left = 0;
        this.fail = false;
        this.erased = true;
        this.fifo_offset = new Uint32Array(2);
        this.requests = 0;
        if(dma)
        {
            dma.ports.set(base + 0x14, () => this.drain(1));
            dma.ports.set(base + 0x18, () => this.drain(2));
        }
        const banks = ppn ? [0, 0x40000, 0x80000, 0xC0000, 0xC1000, 0xC2000] : [0, 0x40000, 0x80000];
        this.regs = new Uint32Array(banks.length * 1024);
        this.id_offset = 0;
        this.chips = new Map();
        this.cache = new Map();
        this.pending = new Map();
        this.failed_chips = new Set();
        this.page_chip = -1;
        this.ppn_data = null;
        this.ppn_offset = this.ppn_left = 0;
        this.ppn_status = 0x40;
        this.ppn_operands = [];
        this.ppn_pages = new Map();
        this.ppn_poll_chip = -1;
        this.ppn_chip_status = new Map();
        this.ppn_erase_rows = new Map();
        this.ppn_program_confirm = false;
        this.ppn_program_started = false;
        this.ppn_boot_program = false;
        this.ppn_read_started = false;
        this.ppn_address_list = null;
        this.ppn_immediate_register = 0;
        this.ppn_operand_register = 0;
        for(const [bank, offset] of banks.entries())
        {
            cpu.io.register_mmio(base + offset, 4096, {
                name: "h2fmi",
                read: offset => this.read(bank * 4096 + offset),
                write: (offset, width, value) => this.write(bank * 4096 + offset, Number(value)),
            });
        }
    }

    configure(ids, bus)
    {
        this.chips.clear();
        this.cache.clear();
        this.pending.clear();
        this.failed_chips.clear();
        this.ppn_erase_rows.clear();
        if(!ids || ids.length !== 256) return;
        for(let ce = 0; ce < 16; ce++)
        {
            const at = (bus * 16 + ce) * 8, id = ids.slice(at, at + 8);
            if(id[0] && id[0] !== 255) this.chips.set(ce, id);
        }
    }

    reset()
    {
        this.regs.fill(0);
        this.cache.clear();
        this.pending.clear();
        this.failed_chips.clear();
        this.page_chip = -1;
        this.id_offset = this.column = 0;
        this.page = this.read_stream = null;
        this.ppn_data = null;
        this.ppn_offset = this.ppn_left = 0;
        this.ppn_status = 0x40;
        this.ppn_operands.length = 0;
        this.ppn_pages.clear();
        this.ppn_poll_chip = -1;
        this.ppn_chip_status.clear();
        this.ppn_erase_rows.clear();
        this.ppn_program_confirm = false;
        this.ppn_program_started = false;
        this.ppn_boot_program = false;
        this.ppn_read_started = false;
        this.ppn_address_list = null;
        this.ppn_immediate_register = 0;
        this.ppn_operand_register = 0;
        this.requests = 0;
        this.program = null;
        this.program_address = null;
        this.pio_left = 0;
        this.erased = true;
        this.fail = false;
        this.update_irq();
    }

    update_irq()
    {
        this.signal(!!(this.regs[4] & this.read(0xC)));
    }

    chip()
    {
        const mask = this.regs[0x100C >>> 2];
        return 31 - Math.clz32(mask & -mask);
    }

    row()
    {
        return (this.regs[0x1018 >>> 2] >>> 16) + ((this.regs[0x101C >>> 2] & 255) << 16);
    }

    begin_operation(ce)
    {
        const token = {};
        this.pending.set(ce, token);
        this.failed_chips.delete(ce);
        return token;
    }

    complete_operation(ce, token, failed)
    {
        if(this.pending.get(ce) !== token) return false;
        this.pending.delete(ce);
        if(failed) this.failed_chips.add(ce);
        return true;
    }

    nand_status()
    {
        const ce = this.chip();
        const busy = this.pending.has(ce);
        if(busy) this.wait_for_io?.(this.pending);
        return 0x80 | (busy ? 0 : 0x40) | Number(this.failed_chips.has(ce));
    }

    commit(run, erase)
    {
        const ce = this.chip(), token = this.begin_operation(ce);
        const finish = failed => {
            if(this.complete_operation(ce, token, failed) && erase)
            {
                this.regs[0x1044 >>> 2] |= run & 15;
                this.update_irq();
            }
        };
        const page = this.program, address = this.program_address, pioComplete = !this.pio_left;
        this.pio_left = 0;
        this.program = this.program_address = null;
        // PROGRAM CONFIRM is a command phase; the IOP then polls chip
        // status. For erase, the native recovery path uses the sequencer
        // bit as its completion gate. Keep the next erase behind the one
        // the chip is still doing.
        if(!erase) this.regs[0x1044 >>> 2] |= run & 15;
        if(!this.nand || !this.chips.has(ce)) finish(true);
        else if(erase)
            this.nand.erase(this.bus, ce, this.regs[0x1018 >>> 2] & 0xFFFFFF, () => finish(false), () => finish(true));
        else if(page && address && ce === address[0] && pioComplete && !this.requests && !this.fail)
            this.nand.program(this.bus, ce, address[1], page, () => finish(false), () => finish(true));
        else finish(true);
        this.update_irq();
    }

    load_page(run)
    {
        const address = this.regs[0x1018 >>> 2], row = this.row(), ce = this.chip();
        const token = this.begin_operation(ce);
        this.cache.delete(ce);
        this.page_chip = ce;
        this.page = this.program = this.program_address = null;
        this.erased = true;
        this.pio_left = 0;
        if(!this.read_stream) this.requests = 0;
        this.fail = false;
        this.column = address & 65535;
        const complete = (page, failed) => {
            if(!this.complete_operation(ce, token, failed)) return;
            const entry = [page, address & 65535, !page || page.every(byte => byte === 255), failed];
            this.cache.set(ce, entry);
            if(ce === this.page_chip && !this.program)
                [this.page, this.column, this.erased, this.fail] = entry;
            this.regs[0x1044 >>> 2] |= run & 15;
            this.update_irq();
        };
        if(this.nand && this.chips.has(ce))
            this.nand.read(this.bus, ce, row, page => complete(page, false), () => complete(null, true));
        else complete(null, false);
    }

    // Each chip has its own read register. Scattered reads issue READ on
    // another chip before switching the bus back to drain the first chip.
    select_page()
    {
        this.page_chip = this.chip();
        [this.page, this.column, this.erased, this.fail] =
            this.cache.get(this.page_chip) || [null, 0, true, false];
    }

    drain(bit)
    {
        const list = this.ppn_address_list;
        if(bit === 1 && list?.requested && !list.status)
        {
            const bytes = list.bytes.subarray(list.offset);
            const remaining = this.dma.transfer(this.base + 0x14, bytes, false);
            if(remaining === null) return;
            if(remaining > 0) list.offset += bytes.length - remaining;
            else
            {
                list.status = remaining < 0 ? 0x51 : 0x40;
                if(list.confirm) this.ppn_confirm_addresses();
            }
            return;
        }
        if(!(this.requests & bit)) return;
        const page = this.read_stream ? this.read_stream[0] : this.program, meta = bit === 2;
        const column = this.read_stream ? this.read_stream[1] : this.column;
        const data_size = this.ppn ? PPN_DATA : NAND_DATA;
        const meta_size = this.ppn ? PPN_META : 12;
        const end = this.ppn_boot_program ? column + 512 : this.read_stream?.[2] ?? data_size;
        const source = meta ? page.subarray(this.read_stream?.[3] ?? data_size, this.read_stream?.[4] ?? data_size + meta_size) :
            page.subarray(column, end);
        const fifo = meta ? 1 : 0, remaining = source.subarray(this.fifo_offset[fifo]);
        const result = this.dma.transfer(this.base + (meta ? 0x18 : 0x14), remaining, !!this.read_stream);
        if(result !== null)
        {
            if(result > 0)
            {
                this.fifo_offset[fifo] += remaining.length - result;
                return;
            }
            if(result < 0) this.fail = true;
            this.requests &= ~bit;
            if(this.ppn_boot_program) this.column = end;
            if(!this.requests) this.read_stream = null;
            if(this.ppn && !this.requests && this.ppn_program_confirm) this.ppn_commit();
            if(!this.requests && (this.program || (this.regs[0] & 1)))
            {
                this.regs[3] |= 2;
                this.update_irq();
            }
        }
    }

    data_word()
    {
        if(this.page_chip !== this.chip()) this.select_page();
        let value = 0;
        for(let b = 0; b < 4; b++) value |= (this.page?.[this.column + b] ?? 255) << (8 * b);
        this.column += 4;
        return value >>> 0;
    }

    ppn_command(command, control)
    {
        if((command === 0x7D77 || command === 0x79 || command === 0x7D) && control === 0x50)
        {
            this.ppn_ready();
            return true;
        }
        if(command === 0x90 && control === 9)
        {
            const chip = this.chips.get(this.chip());
            const address = this.regs[0x1018 >>> 2] & 0xFF;
            this.ppn_data = chip && address === 0 ? PPN_ID : chip && address === 0x30 ? chip : null;
            this.ppn_offset = 0;
        }
        else if(command === 0xE7EE && control === 0xB)
        {
            const feature = this.regs[0x1018 >>> 2] & 0xFFFF;
            this.ppn_data = null;
            if(this.chips.has(this.chip()))
            {
                if(feature === 0x9080) this.ppn_data = PPN_FIRMWARE;
                if((feature & 255) === 0x84 && feature >>> 8 < PPN_CAUS) this.ppn_data = PPN_FACTORY_BBT;
            }
            this.ppn_offset = 0;
            this.ppn_status = this.ppn_data ? 0x40 : 0x41;
        }
        else if(command === 0x9792 && control === 0xB)
        {
            this.ppn_data = this.chips.has(this.chip()) ? ppn_parameters() : null;
            this.ppn_offset = 0;
            this.ppn_status = this.ppn_data ? 0x40 : 0x41;
        }
        else if(command === 0x370A && control === 0xB)
        {
            this.ppn_read();
        }
        else if(command === 0x8A && control === 9)
        {
            this.ppn_begin_program(this.regs[0x1018 >>> 2] & 0xFFFFFF, true);
        }
        else if(command === 0x17 && control === 1)
        {
            if(this.column !== 1536) this.fail = true;
            this.ppn_commit();
        }
        else if((command === 0xD767 || command === 0xD76A) && control === 0xB)
        {
            const ce = this.chip(), row = this.regs[0x1018 >>> 2] & 0xFFFFFF;
            // The native IOP stages the first CAU with 0x67 and starts
            // the erase of both CAUs with 0x6A.
            if(command === 0xD767) this.ppn_erase_rows.set(ce, row);
            else
            {
                const first = this.ppn_erase_rows.get(ce);
                this.ppn_erase_rows.delete(ce);
                this.ppn_mutate(ce, row, null, first);
            }
        }
        else if(![0xD767, 0x7D77, 0x79, 0x7D, 0x7A, 0x77].includes(command)) return false;
        if(command === 0x77) this.ppn_data = null;
        this.regs[0x1044 >>> 2] |= control & 0xF;
        return true;
    }

    ppn_ready()
    {
        const ce = this.chip();
        if(!this.chips.has(ce) || this.pending.has(ce)) return;
        this.regs[0x1048 >>> 2] = this.ppn_status;
        this.regs[0x1044 >>> 2] |= 0x20;
    }

    ppn_read()
    {
        const ce = this.chip(), token = this.begin_operation(ce);
        const address_bytes = Math.min(4, (this.regs[0x1020 >>> 2] & 7) + 1);
        const row = this.regs[0x1018 >>> 2] % (256 ** address_bytes);
        const complete = (page, failed) => {
            if(!this.complete_operation(ce, token, failed)) return;
            this.ppn_data = page;
            this.ppn_offset = 0;
            this.erased = !page || page.every(byte => byte === 255);
            this.ppn_status = failed ? 0x41 : this.erased ? 0x49 : 0x40;
            if(this.chip() === ce && this.regs[0x1014 >>> 2] === 0x7D77 && this.regs[0x1010 >>> 2] === 0x50)
            {
                this.ppn_ready();
                this.update_irq();
            }
        };
        if(this.nand && this.chips.has(ce)) this.nand.read(this.bus, ce, row, page => complete(page, false), () => complete(null, true));
        else complete(null, false);
    }

    ppn_mutate(ce, row, page, first_erase_row = undefined)
    {
        const token = this.begin_operation(ce);
        this.ppn_chip_status.delete(ce);
        const finish = failed => {
            if(!this.complete_operation(ce, token, failed)) return;
            this.ppn_status = failed ? 0x51 : 0x40;
            this.ppn_chip_status.set(ce, this.ppn_status);
            if(this.ppn_poll_chip === ce) this.ppn_poll(ce);
            if(this.chip() === ce && this.regs[0x1010 >>> 2] === 0x50)
            {
                this.ppn_ready();
                this.update_irq();
            }
        };
        if(this.chips.has(ce) && page && this.nand?.program && !this.fail)
            this.nand.program(this.bus, ce, row, page, () => finish(false), () => finish(true));
        else if(this.chips.has(ce) && !page && this.nand?.erase)
        {
            const rows = first_erase_row === undefined ? [row] : [first_erase_row, row];
            let remaining = rows.length, failed = false;
            const complete = error => {
                failed = failed || error;
                if(--remaining === 0) finish(failed);
            };
            for(const address of rows) this.nand.erase(this.bus, ce, address, () => complete(false), () => complete(true));
        }
        else finish(true);
    }

    ppn_commit()
    {
        if(!this.program_address) return;
        this.ppn_program_confirm = !!this.requests;
        if(this.requests) return;
        const [ce, row] = this.program_address, page = this.program;
        this.program = this.program_address = null;
        this.ppn_boot_program = false;
        this.ppn_mutate(ce, row, page);
    }

    ppn_begin_program(row, boot)
    {
        this.read_stream = null;
        this.program = PPN_ERASED.slice();
        this.program_address = [this.chip(), row];
        this.column = 0;
        this.fail = false;
        this.ppn_program_started = false;
        this.ppn_boot_program = boot;
    }

    ppn_poll(ce)
    {
        const entry = this.ppn_pages.get(ce)?.[0];
        if((entry && !entry.status) || this.pending.has(ce) || this.ppn_program_confirm || this.ppn_address_list?.confirm) return;
        this.ppn_poll_chip = -1;
        this.regs[0x1048 >>> 2] = entry?.status ?? this.ppn_chip_status.get(ce) ?? 0x51;
        this.regs[PPN_EVENTS >>> 2] |= 1;
    }

    ppn_queue_read(ce, row, transfer)
    {
        const pages = this.ppn_pages.get(ce) || [];
        const entry = { page: null, status: 0, transfer };
        pages.push(entry);
        this.ppn_pages.set(ce, pages);
        this.pending.set(entry, true);
        const complete = (page, failed) => {
            if(!this.pending.delete(entry)) return;
            entry.page = page;
            entry.status = failed ? 0x51 : !page || page.every(byte => byte === 255) ? 0x49 : 0x40;
            if(this.ppn_poll_chip === ce) this.ppn_poll(ce);
        };
        if(this.nand && this.chips.has(ce))
            this.nand.read(this.bus, ce, row, page => complete(page, false), () => complete(null, true));
        else complete(null, !this.chips.has(ce));
    }

    ppn_confirm_addresses()
    {
        const list = this.ppn_address_list;
        if(!list) return;
        list.confirm = true;
        if(!list.status) return;
        const rows = new DataView(list.bytes.buffer);
        let status = list.status;
        for(let at = 0; at < rows.byteLength; at += 4)
            if(rows.getUint32(at, true) > 0xFFFFFF) status = 0x51;
        this.ppn_chip_status.set(list.ce, status);
        this.ppn_address_list = null;
        if(this.ppn_poll_chip === list.ce) this.ppn_poll(list.ce);
    }

    ppn_sequence(command)
    {
        if(this.ppn_immediate_register)
        {
            this.regs[this.ppn_immediate_register >>> 2] = command;
            this.ppn_immediate_register = 0;
            return;
        }
        const opcode = command >>> 24, arg = command & 0xFFFFFF;
        if(opcode === 0x09) this.regs[0x100C >>> 2] = arg;
        else if(opcode === 0x0F && arg === 0x34) this.ppn_immediate_register = arg;
        else if(opcode === 0x10 && arg === 4)
        {
            if(this.ppn_operands.length) this.regs[1] = this.ppn_operands.shift();
            else this.ppn_operand_register = arg;
        }
        else if(opcode === 0x11)
        {
            // The firmware uploads the macros into program RAM. Recognize
            // their entry instructions so an uninitialized program cannot
            // issue a NAND transaction.
            const first = arg >>> 8 & 255, count = arg & 255;
            const entry = (0x4000 >>> 2) + first;
            const instruction = this.regs[entry];
            if(instruction === 0x10040020 && count === 12 && this.ppn_operands.length >= 4)
            {
                const [, transfer, row, nand_command] = this.ppn_operands.splice(0, 4);
                if(nand_command === 0x370A || nand_command === 0x3707)
                    this.ppn_queue_read(this.chip(), row, transfer);
            }
            else if(instruction === 0x10040018 && count === 9 && this.ppn_operands.length >= 2)
            {
                const [row, nand_command] = this.ppn_operands.splice(0, 2);
                if(nand_command === 0x8A || nand_command === 0x87)
                    this.ppn_begin_program(row, false);
            }
            else if(instruction === 0x0F040014 && this.regs[entry + 1] === 0xB0 && count === 12 && this.ppn_operands.length)
            {
                // B0/B8 brackets the DMA list of rows in a multi-page program.
                // The following program commands carry the data for each row.
                const count = this.ppn_operands.shift() >>> 8;
                if(count && count <= 256)
                    this.ppn_address_list = { ce: this.chip(), bytes: new Uint8Array(count * 4), offset: 0, status: 0,
                        requested: false, confirm: false };
            }
            else if(instruction === 0x08000077 || instruction === 0x08000079)
            {
                this.ppn_poll_chip = this.chip();
                this.ppn_poll(this.ppn_poll_chip);
            }
        }
        else if(opcode === 0x08 && arg === 0x17) this.ppn_commit();
        else if(opcode === 0x08 && arg === 0xB8) this.ppn_confirm_addresses();
        else if(opcode === 0x08 && arg === 0x7A) this.ppn_read_started = false;
        else if(opcode === 0x0B && this.dma && !this.requests)
        {
            if(this.ppn_address_list)
            {
                this.ppn_address_list.requested = true;
                this.drain(1);
                return;
            }
            // The program sequencer requests one transfer per logical sector.
            // The two CDMA lists carry the whole page, so consume them once.
            if(this.program && this.ppn_program_started) return;
            this.ppn_program_started = !!this.program;
            if(!this.program)
            {
                if(this.ppn_read_started) return;
                const ce = this.chip(), pages = this.ppn_pages.get(ce), entry = pages?.[0];
                if(!entry?.status) return;
                this.ppn_read_started = true;
                pages.shift();
                if(!pages.length) this.ppn_pages.delete(ce);
                this.ppn_status = entry.status;
                // Columns count interleaved data and OOB bytes on the wire.
                // The controller exposes separate data and metadata FIFOs.
                const first = (entry.transfer >>> 16) / PPN_COLUMN_STRIDE;
                const count = (entry.transfer & 0xFFFF) / PPN_COLUMN_STRIDE;
                const valid = Number.isInteger(first) && Number.isInteger(count) && count > 0 && first + count <= PPN_SECTORS;
                const start = valid ? first : 0, end = valid ? first + count : PPN_SECTORS;
                this.read_stream = [entry.page || PPN_ERASED, start * PPN_SECTOR, end * PPN_SECTOR,
                    PPN_DATA + start * PPN_SECTOR_META, PPN_DATA + end * PPN_SECTOR_META];
            }
            this.fifo_offset.fill(0);
            this.requests = 3;
            this.drain(1);
            this.drain(2);
        }
    }

    read(offset)
    {
        if(offset === 0x1044 && !this.regs[offset >>> 2] && this.pending.size)
            this.wait_for_io?.(this.pending);
        if(this.ppn && offset === PPN_EVENTS && this.ppn_poll_chip >= 0 && this.pending.size)
            this.wait_for_io?.(this.pending);
        if(this.ppn && offset === 0x3018) return this.ppn_operands.length;
        if(offset === 0x1C && (this.pio_left || this.ppn_left)) return 0x18;
        if(offset === 0x200C)
        {
            if(this.ppn) return this.ppn_status === 0x40 ? 0 : this.ppn_status === 0x49 ? 2 : 4;
            // The IOP releases CE after draining the boot page, then reads
            // the controller's ECC result for that transfer.
            const ce = this.chip();
            if(ce >= 0 && !this.program && this.page_chip !== ce) this.select_page();
            return this.fail ? 4 : this.erased ? 2 : 0;
        }
        if(offset === 0xC) return this.regs[3] | (this.regs[0x1040 >>> 2] & this.regs[0x1044 >>> 2] ? 0x100 : 0);
        const command = this.regs[0x1014 >>> 2];
        if(offset === 0x14 && this.ppn_left)
        {
            let word = 0;
            for(let byte = 0; byte < 4; byte++) word |= (this.ppn_data?.[this.ppn_offset++] ?? 255) << (byte * 8);
            this.ppn_left -= 4;
            return word >>> 0;
        }
        if(offset === 0x14 && command === 0x90)
        {
            const mask = this.regs[0x100C >>> 2];
            const chip = this.chips.get(31 - Math.clz32(mask & -mask));
            let word = 0;
            for(let byte = 0; byte < 4; byte++)
            {
                word |= (chip?.[this.id_offset] ?? 255) << (byte * 8);
                this.id_offset++;
            }
            return word >>> 0;
        }
        if((offset === 0x14 || offset === 0x1024) && [0x70, 0xF1, 0xF2].includes(command)) return this.nand_status();
        if(offset === 0x14 && (command === 0 || command === 0x3000)) return this.data_word();
        return this.regs[offset >>> 2] || 0;
    }

    write(offset, value)
    {
        const index = offset >>> 2;
        if(offset === 0x14 && this.program && this.pio_left)
        {
            const bytes = Math.min(this.pio_left, 4);
            for(let b = 0; b < bytes; b++) this.program[this.column++] = value >>> (8 * b);
            this.pio_left -= bytes;
            if(!this.pio_left)
            {
                this.regs[3] |= 2;
                this.update_irq();
            }
            return;
        }
        if(offset === 0xC || offset === 0x1044) { this.regs[index] &= ~value; this.update_irq(); return; }
        if(this.ppn)
        {
            if(offset === PPN_EVENTS) { this.regs[index] &= ~value; return; }
            if(offset === PPN_OPERAND)
            {
                if(this.ppn_operand_register)
                {
                    this.regs[this.ppn_operand_register >>> 2] = value;
                    this.ppn_operand_register = 0;
                }
                else if(this.ppn_operands.length < 32) this.ppn_operands.push(value);
                return;
            }
            if(offset === PPN_COMMAND) { this.ppn_sequence(value); return; }
        }
        this.regs[index] = value;

        // The IOP flushes both FIFOs between a boot-page read and a page
        // program. Unserved read requests must not drain the new DMA list.
        if(offset === 4 && value === 6)
        {
            this.read_stream = null;
            this.requests = 0;
            this.pio_left = 0;
            this.ppn_left = 0;
            this.ppn_operands.length = 0;
            this.ppn_program_confirm = false;
            this.ppn_read_started = false;
            this.ppn_address_list = null;
            this.ppn_immediate_register = 0;
            this.ppn_operand_register = 0;
            this.ppn_poll_chip = -1;
            for(const pages of this.ppn_pages.values())
                for(const entry of pages) this.pending.delete(entry);
            this.ppn_pages.clear();
        }
        if(offset === 0x1010)
        {
            const command = this.regs[0x1014 >>> 2];
            if(this.ppn && this.ppn_command(command, value))
            {
                this.update_irq();
                return;
            }
            if(command === 0x80)
            {
                this.read_stream = null;
                this.program = ERASED.slice();
                this.pio_left = 0;
                this.program_address = [this.chip(), this.row()];
                this.column = this.regs[0x1018 >>> 2] & 65535;
                this.requests = 0;
                this.fail = false;
                this.regs[0x1044 >>> 2] |= value & 15;
            }
            if(value && (command === 0xD060 || command === 0x1000))
            {
                this.commit(value, command === 0xD060);
                return;
            }
            if(command === 0x3000)
            {
                this.load_page(value);
                return;
            }
            if(value === 0x50 && [0x70, 0xF1, 0xF2].includes(command))
            {
                this.regs[0x1048 >>> 2] = this.nand_status();
                this.regs[0x1044 >>> 2] |= 0x20;
            }
            if([0, 0x70, 0xF1, 0xF2, 0x90, 0xFF].includes(command))
            {
                this.id_offset = command === 0x90 ? this.regs[0x1018 >>> 2] & 255 : 0;
                this.regs[0x1044 >>> 2] |= value & 15;
            }
        }
        if(this.ppn && offset === 4 && value === 3 && [0x7A, 0x90].includes(this.regs[0x1014 >>> 2]))
        {
            const config = this.regs[0x34 >>> 2];
            this.ppn_left = (config >>> 8 & 0x7FC) * (config & 0xFF);
        }
        // The boot-page writer feeds three 512-byte sectors through PIO.
        // Its CFG clears the DMA enable bit before arming each sector.
        if(offset === 4 && value === 5 && this.program && !(this.regs[0] & 1))
        {
            this.pio_left = Math.min(512, Math.max(0, NAND_DATA - this.column));
            if(!this.pio_left) this.regs[3] |= 2;
        }
        else if(offset === 4 && value === 5 && this.program && this.dma)
        {
            this.fifo_offset.fill(0);
            this.requests = this.ppn_boot_program ? 1 : 3;
            this.drain(1);
            this.drain(2);
        }
        if(offset === 4 && value === 3 && [0, 0x70, 0xF1, 0xF2, 0x90, 0x3000].includes(this.regs[0x1014 >>> 2]))
        {
            if(this.dma && [0, 0x3000].includes(this.regs[0x1014 >>> 2]))
            {
                this.select_page();
                // The DMA FIFOs drain the selected chip even if the sequencer
                // prefetches another page before a scatterlist refill arrives.
                this.read_stream = [this.page || ERASED, this.column];
                this.fifo_offset.fill(0);
                this.requests = 3;
                this.drain(1);
                this.drain(2);
                // DMA completion comes from drain() after both channels.
                if(!(this.regs[0] & 1)) this.regs[3] |= 2;
            }
            else this.regs[3] |= 2;
        }
        this.update_irq();
    }

    get_state()
    {
        const list = this.ppn_address_list;
        const ppn = this.ppn ? [this.ppn_data, this.ppn_offset, this.ppn_left, this.ppn_status, this.ppn_operands.slice(),
            Array.from(this.ppn_pages, ([ce, pages]) => [ce, pages.map(({ page, status, transfer }) => [page, status || 0x51, transfer])]),
            this.ppn_poll_chip, Array.from(this.ppn_chip_status), this.ppn_program_confirm, this.ppn_program_started,
            this.ppn_read_started, list && [list.ce, list.bytes.slice(), list.offset, list.status, list.requested, list.confirm],
            this.ppn_immediate_register, this.ppn_operand_register, this.ppn_boot_program, Array.from(this.ppn_erase_rows)] : null;
        return [this.regs.slice(), this.id_offset, Array.from(this.chips), this.page?.slice() || null, this.column,
            this.fail, this.requests, this.program?.slice() || null, this.program_address?.slice() || null, Array.from(this.cache),
            this.page_chip, this.pio_left, Array.from(this.failed_chips), this.fifo_offset.slice(), this.read_stream, ppn];
    }
    set_state(state)
    {
        this.pending.clear();
        this.regs.set(state[0]);
        this.id_offset = state[1];
        this.chips = new Map(state[2]);
        this.page = state[3] || null;
        this.erased = !this.page || this.page.every(byte => byte === 255);
        this.column = state[4] || 0;
        this.fail = !!state[5];
        this.requests = state[6] || 0;
        this.fifo_offset.set(state[13] || [0, 0]);
        this.program = state[7] || null;
        this.read_stream = state[14] || (this.requests && !this.program ? [this.page || ERASED, this.column] : null);
        this.program_address = state[8] || null;
        this.failed_chips = new Set(state[12] || (this.fail ? [this.chip()] : []));
        this.page_chip = state[10] ?? this.chip();
        this.pio_left = state[11] || 0;
        const [data, offset, left, status = 0x40, operands = [], pages = [], poll_chip = -1,
            chip_status = [], program_confirm = false, program_started = false, read_started = false,
            address_list = null, immediate_register = 0, operand_register = 0, boot_program = false,
            erase_rows = []] = state[15] || [null, 0, 0];
        this.ppn_data = data;
        this.ppn_offset = offset;
        this.ppn_left = left;
        this.ppn_status = status;
        this.ppn_operands = operands;
        this.ppn_pages = new Map(pages.map(([ce, entries]) => [ce, entries.map(([page, status, transfer = PPN_PAGE]) => ({ page, status, transfer }))]));
        this.ppn_chip_status = new Map(chip_status);
        this.ppn_erase_rows = new Map(erase_rows);
        this.ppn_program_confirm = program_confirm;
        this.ppn_program_started = program_started;
        this.ppn_boot_program = boot_program;
        this.ppn_read_started = read_started;
        this.ppn_address_list = null;
        if(address_list)
        {
            const [ce, bytes, offset, status, requested, confirm] = address_list;
            this.ppn_address_list = { ce, bytes, offset, status, requested, confirm };
        }
        this.ppn_immediate_register = immediate_register;
        this.ppn_operand_register = operand_register;
        this.ppn_poll_chip = poll_chip;
        if(poll_chip >= 0) this.ppn_poll(poll_chip);
        // Older snapshots could overrun a short PIO tail into spare bytes.
        // Complete the transfer with an error rather than confirming that page.
        if(this.pio_left < 0)
        {
            this.pio_left = 0;
            this.fail = true;
            this.regs[3] |= 2;
        }
        this.cache = new Map(state[9] || [[this.chip(), [this.page, this.column, this.erased, this.fail]]]);
        this.update_irq();
    }
}
