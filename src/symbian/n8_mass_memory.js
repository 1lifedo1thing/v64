// Empty superfloppy with the FAT32 geometry Belle uses on its 8 GiB E: drive.
// All sectors outside these extents read as zero in the new sparse file.
export function n8_mass_memory_extents()
{
    const sector = 512, sectors = 0x1000000, sectors_per_cluster = 16;
    const reserved = 520, fat_sectors = 8188;
    const header = new Uint8Array(3 * sector);
    const boot = new DataView(header.buffer);
    const ascii = new TextEncoder();
    header.set([0xE9, 0, 0x90]);
    header.set(ascii.encode("EPOC"), 3);
    boot.setUint16(11, sector, true);
    header[13] = sectors_per_cluster;
    boot.setUint16(14, reserved, true);
    header[16] = 2;
    header[21] = 0xF8;
    boot.setUint16(24, 16, true);
    boot.setUint16(26, 2, true);
    boot.setUint32(32, sectors, true);
    boot.setUint32(36, fat_sectors, true);
    boot.setUint32(44, 2, true); // Root directory cluster.
    boot.setUint16(48, 1, true); // FSInfo sector.
    boot.setUint16(50, 6, true); // Backup boot sector.
    header[64] = 0x80;
    header[66] = 0x29;
    boot.setUint32(67, 0x4E385631, true);
    header.set(ascii.encode("FAT32   "), 82);
    boot.setUint32(sector, 0x41615252, true);
    boot.setUint32(sector + 484, 0x61417272, true);
    const clusters = Math.floor((sectors - reserved - 2 * fat_sectors) / sectors_per_cluster);
    boot.setUint32(sector + 488, clusters - 1, true);
    boot.setUint32(sector + 492, 3, true);
    for(const end of [sector, 2 * sector, 3 * sector]) boot.setUint16(end - 2, 0xAA55, true);

    const fat = new Uint8Array(12);
    const entries = new DataView(fat.buffer);
    entries.setUint32(0, 0x0FFFFFF8, true);
    entries.setUint32(4, 0x0FFFFFFF, true);
    entries.setUint32(8, 0x0FFFFFFF, true);
    return [
        { at: 0, bytes: header }, { at: 6 * sector, bytes: header },
        { at: reserved * sector, bytes: fat }, { at: (reserved + fat_sectors) * sector, bytes: fat },
    ];
}
