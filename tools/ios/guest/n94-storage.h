static void recovery_delay(int microseconds)
{
    int timeout[2] = { microseconds / 1000000, microseconds % 1000000 };
    call(93, 0, 0, 0, 0, (word)timeout, 0);
}

#if defined(N94_TEST_RESTORE) || defined(N94_INSTALL_DATA)
// Copy the owner's volumes into the native N94 block device from a local
// temporary ramdisk. The local importer or N94 boot test provides the service.
#ifdef N94_INSTALL_LARGE
static unsigned char restore_buffer[128 * 1024] __attribute__((aligned(4096)));
#else
static unsigned char restore_buffer[16384] __attribute__((aligned(4096)));
#endif

static int restore_transport(int operation, const void *buffer, word size, int connection)
{
    register word r0 __asm__("r0") = 0x86640000 | operation;
    register word r1 __asm__("r1") = (word)buffer;
    register word r2 __asm__("r2") = size;
    register word r3 __asm__("r3") = (word)connection;
    __asm__ volatile(".long 0xe7f866f4" : "+r"(r0) : "r"(r1), "r"(r2), "r"(r3) : "memory");
    return (int)r0;
}

static int restore_receive(int connection, void *bytes, unsigned length)
{
    // newfs/mount run in forked children. Break the parent's copy-on-write
    // pages before asking the backdoor to write into this user buffer.
    for(unsigned at = 0; at < length;)
    {
        *(volatile unsigned char *)((unsigned char *)bytes + at) = 0;
        at += 4096 - (((word)bytes + at) & 4095);
    }
    for(unsigned at = 0; at < length;)
    {
        const int count = restore_transport(3, (unsigned char *)bytes + at, length - at, connection);
        if(count == -2) recovery_delay(1000);
        else if(count <= 0) return 0;
        else at += count;
    }
    return 1;
}
#endif

#ifdef N94_TEST_RESTORE
static const char *restore_disk(void)
{
#ifdef N94_INSTALL_RESTORE
    const char service[] = "v86.ios.restore.n94";
#else
    const char service[] = "v86.test.n94.restore";
#endif
    const int connection = restore_transport(1, service, sizeof(service), 0);
    if(connection < 0) return "N94 restore transport unavailable\n";
    for(unsigned page = 0; page < sizeof(restore_buffer); page += 4096)
        *(volatile unsigned char *)(restore_buffer + page) = 0;

    // IOMediaBSDClient can publish the NAND device after the ramdisk starts.
    int disk;
    while((disk = call(5, (word)"/dev/rdisk0", 2, 0, 0, 0, 0)) < 0)
        recovery_delay(200000);

    u32 geometry[3] = {0, 0, 0};
    if(call(54, disk, 0x40046418, (word)&geometry[0], 0, 0, 0) < 0 ||
        call(54, disk, 0x40086419, (word)&geometry[1], 0, 0, 0) < 0 ||
        restore_transport(2, geometry, sizeof(geometry), connection) != sizeof(geometry))
        return "N94 disk geometry unavailable\n";
    put("N94 opened /dev/rdisk0 for restore\n");

    for(;;)
    {
        u32 record[3] = {0, 0, 0};
        if(!restore_receive(connection, record, sizeof(record))) return "N94 restore header failed\n";
        if(!record[2]) break;
        if(record[2] > sizeof(restore_buffer) || !restore_receive(connection, restore_buffer, record[2]))
            return "N94 restore data failed\n";

        // Darwin's ARM syscall arguments pack the two lseek offset words
        // immediately after fd. Use write at that position for the raw device.
        call(199, disk, record[0], record[1], 0, 0, 0);
        const int written = call(4, disk, (word)restore_buffer, record[2], 0, 0, 0);
        if(written != (int)record[2])
        {
            restore_transport(2, &written, sizeof(written), connection);
            return "N94 restore short write\n";
        }
    }
    if(call(95, disk, 0, 0, 0, 0, 0) < 0 ||
        call(54, disk, 0x20006416, 0, 0, 0, 0) < 0 ||
        call(6, disk, 0, 0, 0, 0, 0) < 0)
        return "N94 restore flush failed\n";
    restore_transport(5, 0, 0, connection);
    return 0;
}

static void restore_main(void)
{
    const char *error = restore_disk();
    if(error) put(error);
    else
    {
        put("N94 native restore complete\n");
        call(36, 0, 0, 0, 0, 0, 0);
        // RB_HALT lets the FTL commit its context after flushing data.
        call(55, 8, 0, 0, 0, 0, 0);
        put("N94 native shutdown returned\n");
    }
}
#endif

#ifdef N94_TEST_DATA
static void report_hex(unsigned value)
{
    const char digits[] = "0123456789abcdef";
    char out[9] = {0};
    for(int i = 7; i >= 0; i--)
    {
        out[i] = digits[value & 15];
        value >>= 4;
    }
    put(out);
}

#ifdef N94_INSTALL_DATA
#include "n94-install-data.h"
#elif defined(N94_TEST_PROTECTED_DATA)
#include "n94-protected-data.h"
#else
static int mount_data(const char *device)
{
    // The ARM hfs_mount_args starts with the device and ownership
    // fields, followed by encoding, timezone, and journal controls.
    struct
    {
        const char *device;
        u32 uid, gid, mask, encoding;
        int timezone[2];
        int flags, journal_buffer_size, journal_flags, journal_disable;
    } args = { .device = device, .mask = 0755 };
    const int result = call(167, (word)"hfs", (word)"/mnt2", 0, (word)&args, 0, 0);
    if(result < 0)
    {
        put("N94 HFS mount errno "); report_hex(-result); put("\n");
    }
    return result == 0;
}

#ifdef N94_TEST_KEYBAG
extern int MKBKeyBagCreateSystem(void *, const char *);
#else
#ifdef N94_TEST_LARGE_DATA
#define N94_DATA_BUFFER_SIZE (1u << 20)
#else
#define N94_DATA_BUFFER_SIZE 128
#endif
static int check_data_file(const char *path, const char *expected, unsigned size)
{
    static char got[N94_DATA_BUFFER_SIZE] __attribute__((aligned(4096)));
    if(size > sizeof(got)) return 0;
    int fd = call(5, (word)path, 0, 0, 0, 0, 0);
    if(fd < 0) return 0;
    int count = call(3, fd, (word)got, sizeof(got), 0, 0, 0);
    if(call(6, fd, 0, 0, 0, 0, 0) < 0 || count != (int)size) return 0;
    unsigned hash = 2166136261u;
    for(unsigned i = 0; i < size; i++)
    {
        if(got[i] != expected[i]) return 0;
        hash = (hash ^ (unsigned char)got[i]) * 16777619u;
    }
    put("N94 Data file FNV-1a "); report_hex(hash); put("\n");
    return 1;
}
#endif

static void data_main(void)
{
    const char *device = "/dev/disk0s1s2";
    int disk;
    while((disk = call(5, (word)device, 0, 0, 0, 0, 0)) < 0)
        recovery_delay(200000);
    call(6, disk, 0, 0, 0, 0, 0);
    put("N94 mounting "); put(device); put("\n");
    if(!mount_data(device))
    {
        put("N94 Data volume mount failed\n");
        return;
    }

#ifdef N94_TEST_KEYBAG
    const int result = MKBKeyBagCreateSystem(0, "/mnt2");
    if(result)
    {
        put("N94 native keybag creation returned "); report_hex(result); put("\n");
        return;
    }
    put("N94 native keybag created\n");
#else
#ifdef N94_TEST_LARGE_DATA
    const char path[] = "/mnt2/v86-s6-ppn";
    static char expected[N94_DATA_BUFFER_SIZE] __attribute__((aligned(4096)));
    u32 state = 0x09133742;
    for(unsigned i = 0; i < sizeof(expected); i++)
    {
        state = state * 1664525u + 1013904223u;
        expected[i] = state >> 24;
    }
#elif defined(N94_TEST_IOS9)
    const char path[] = "/mnt2/v86-s3-check";
    const char expected[] = "N94AP 13G37 native Data volume round trip.\n";
#else
    const char path[] = "/mnt2/v86-s2-check";
    const char expected[] = "N94AP 10B329 native Data volume round trip.\n";
#endif
#ifndef N94_TEST_READ_ONLY
    int fd = call(5, (word)path, 0x602, 0600, 0, 0, 0);
    if(!(fd >= 0 &&
        call(4, fd, (word)expected, sizeof(expected), 0, 0, 0) == sizeof(expected) &&
        call(95, fd, 0, 0, 0, 0, 0) == 0 &&
        call(6, fd, 0, 0, 0, 0, 0) == 0))
    {
        put("N94 Data volume write failed\n");
        return;
    }
#endif
    if(!check_data_file(path, expected, sizeof(expected)))
    {
        put("N94 Data volume file round trip failed\n");
        return;
    }
#ifdef N94_TEST_READ_ONLY
    put("N94 Data file persisted across cold boot\n");
#else
    put("N94 Data volume write, fsync, close and reopen passed\n");
#endif
#endif
#ifdef N94_TEST_IOS9
    call(36, 0, 0, 0, 0, 0, 0);
    call(55, 8, 0, 0, 0, 0, 0);
    put("N94 native shutdown returned\n");
#endif
}
#endif
#endif

__attribute__((noreturn)) void start(void)
{
    console = call(5, (word)"/dev/console", 2, 0, 0, 0, 0);
    if(console < 0) console = 1;
#ifdef N94_TEST_RESTORE
    restore_main();
#else
    data_main();
#endif
    for(;;) recovery_delay(1000000);
}
