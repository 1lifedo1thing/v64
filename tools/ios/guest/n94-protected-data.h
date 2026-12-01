// 13G37 recovery diagnostic for a disposable NAND copy. Restore the stock
// private/var tree through native HFS after creating the system keybag.
#include "n94-stock-data.h"

extern int fork(void);
extern int execv(const char *, const char *const *);
extern void _exit(int) __attribute__((noreturn));
extern int waitpid(int, int *, int);
extern int copyfile(const char *, const char *, void *, unsigned);
extern int *__error(void);
extern int MKBKeyBagCreateSystem(void *, const char *);
extern long long lseek(int, long long, int);
extern int open_dprotected_np(const char *, int, int, int, ...);

static void protection_status(const char *label, int value)
{
    put(label);
    report_hex(value);
    put("\n");
}

static int recovery_child(const char *path, const char *const *args)
{
    const int pid = fork();
    if(pid == 0)
    {
        call(90, console, 1, 0, 0, 0, 0);
        call(90, console, 2, 0, 0, 0, 0);
        execv(path, args);
        protection_status("N94 child exec errno ", *__error());
        _exit(127);
    }
    int status;
    if(pid < 0 || waitpid(pid, &status, 0) != pid) return -1;
    return status;
}

static int protected_file(const char *path, const unsigned char *bytes, unsigned length, unsigned uid, unsigned mode)
{
    const int fd = call(5, (word)path, 0x602, mode, 0, 0, 0);
    if(fd < 0) return 0;
    const int written = call(4, fd, (word)bytes, length, 0, 0, 0);
    const int owned = call(123, fd, uid, uid, 0, 0, 0);
    const int status = call(6, fd, 0, 0, 0, 0, 0);
    return written == (int)length && owned == 0 && status == 0;
}

static int protected_directory(const char *path, unsigned uid)
{
    const int directory = call(136, (word)path, 0755, 0, 0, 0, 0);
    if(directory == -17) return 1;
    const int result = directory ? directory : call(16, (word)path, uid, uid, 0, 0, 0);
    if(result)
    {
        put(path);
        protection_status(" directory preparation result ", result);
    }
    return result == 0;
}

static int protected_trek(void)
{
    if(!trek_components[0].name) return 1;
    // A paired system can link its original Trek components into Data.
    // Formatting Data removes their backing files.
    const char system_path[] = "/mnt1/usr/local/standalone/firmware/Baseband/Trek/amss.mbn";
    const char target[] = "/private/var/.v86-trek-test/amss.mbn";
    char link[sizeof(target) + 1] = {0};
    const int size = call(58, (word)system_path, (word)link, sizeof(link) - 1, 0, 0, 0);
    if(size < 0 || !equal(link, target)) return 1;
    if(!protected_directory("/mnt2/.v86-trek-test", 0)) return 0;
    const int archive = call(5, (word)"/mnt1/usr/standalone/update/Trek.Release.bbfw", 0, 0, 0, 0, 0);
    if(archive < 0) return 0;
    int copied = lseek(archive, 0, 2) == trek_archive_size;
    unsigned char buffer[8192];
    for(unsigned i = 0; copied && trek_components[i].name; i++)
    {
        char path[64] = "/mnt2/.v86-trek-test/";
        for(unsigned j = 0; trek_components[i].name[j]; j++)
            path[sizeof("/mnt2/.v86-trek-test/") - 1 + j] = trek_components[i].name[j];
        const int fd = open_dprotected_np(path, 0x602, 4, 0, 0644);
        if(fd < 0) { copied = 0; break; }
        const unsigned offset = trek_components[i].offset;
        unsigned remaining = trek_components[i].size;
        copied = lseek(archive, offset, 0) == offset;
        while(copied && remaining)
        {
            const unsigned requested = remaining < sizeof(buffer) ? remaining : sizeof(buffer);
            const int read = call(3, archive, (word)buffer, requested, 0, 0, 0);
            if(read <= 0 || call(4, fd, (word)buffer, read, 0, 0, 0) != read) { copied = 0; break; }
            remaining -= read;
        }
        if(call(6, fd, 0, 0, 0, 0, 0)) copied = 0;
    }
    call(6, archive, 0, 0, 0, 0, 0);
    if(copied) put("N94 original Trek components copied to Data\n");
    return copied;
}

static int protected_seed(void)
{
    int failures = 0;
    // COPYFILE_ALL | COPYFILE_RECURSIVE | COPYFILE_NOFOLLOW.
    const unsigned flags = 0x0F | (1u << 15) | (1u << 18) | (1u << 19);
    for(const char *const *entry = stock_entries; *entry; entry++)
    {
        char source[512] = "/mnt1/private/var/", target[512] = "/mnt2/";
        for(unsigned i = 0; (*entry)[i]; i++)
        {
            source[sizeof("/mnt1/private/var/") - 1 + i] = (*entry)[i];
            target[sizeof("/mnt2/") - 1 + i] = (*entry)[i];
        }
        if(copyfile(source, target, 0, flags))
        {
            put(target);
            protection_status(" copy errno ", *__error());
            failures++;
        }
    }
    protection_status("N94 native Data seed failure count ", failures);
    if(failures) return 0;
    // These directories are opened by the original container and install daemons.
    return protected_directory("/mnt2/root/Library/Logs", 0) &&
        protected_directory("/mnt2/mobile/Library/Logs", 501) &&
        protected_directory("/mnt2/mobile/Library/Logs/MobileInstallation", 501) &&
        protected_directory("/mnt2/preferences/SystemConfiguration", 0) &&
        protected_file("/mnt2/preferences/SystemConfiguration/com.apple.radios.plist", radio_plist, sizeof(radio_plist), 0, 0600) &&
        (!roaming_plist_length ||
            (protected_directory("/mnt2/wireless", 25) &&
             protected_directory("/mnt2/wireless/Library", 25) &&
             protected_directory("/mnt2/wireless/Library/Preferences", 25) &&
             protected_file("/mnt2/wireless/Library/Preferences/com.apple.commcenter.plist", roaming_plist, roaming_plist_length, 25, 0600))) &&
        (!managed_apn_plist_length ||
            (protected_directory("/mnt2/Managed Preferences", 0) &&
             protected_directory("/mnt2/Managed Preferences/mobile", 0) &&
             protected_file("/mnt2/Managed Preferences/mobile/com.apple.managedCarrier.plist", managed_apn_plist, managed_apn_plist_length, 0, 0644))) &&
        (!setup_plist_length || protected_file("/mnt2/mobile/Library/Preferences/com.apple.purplebuddy.plist", setup_plist, setup_plist_length, 501, 0600));
}

static void data_main(void)
{
    static const char data[] = "/dev/disk0s1s2";
    int disk;
    while((disk = call(5, (word)data, 0, 0, 0, 0, 0)) < 0) recovery_delay(200000);
    call(6, disk, 0, 0, 0, 0, 0);

    const char *const format[] = { "newfs_hfs", "-s", "-v", "Data", "-J", "-P", "-b", "4096", "-n", "a=4096,c=4096,e=4096", data, 0 };
    const char *const mount[] = { "mount_hfs", "-o", "protect", data, "/mnt2", 0 };
    const char *const system[] = { "mount_hfs", "-o", "rdonly", "/dev/disk0s1s1", "/mnt1", 0 };
    const int formatted = recovery_child("/sbin/newfs_hfs", format);
    protection_status("N94 original newfs_hfs exit ", formatted);
    if(formatted) return;
    const int mounted = recovery_child("/sbin/mount_hfs", mount);
    protection_status("N94 original protected mount exit ", mounted);
    if(mounted || call(136, (word)"/mnt2/keybags", 0700, 0, 0, 0, 0) < 0) return;
    const int keybag = MKBKeyBagCreateSystem(0, "/mnt2");
    protection_status("N94 native keybag creation result ", keybag);
    if(keybag) return;

    const int bag_file = call(5, (word)"/mnt2/keybags/systembag.kb", 0, 0, 0, 0, 0);
    if(bag_file >= 0)
    {
        char signature[9] = {0};
        protection_status("N94 system keybag file class ", call(92, bag_file, 63, 0, 0, 0, 0));
        const int read = call(3, bag_file, (word)signature, sizeof(signature) - 1, 0, 0, 0);
        if(read == sizeof(signature) - 1 && equal(signature, "bplist00")) put("N94 system keybag has a binary plist header\n");
        call(6, bag_file, 0, 0, 0, 0, 0);
    }

    const char probe[] = "/mnt2/.v86-protection";
    const int fd = call(5, (word)probe, 0x602, 0600, 0, 0, 0);
    if(fd < 0) return;
    const int set = call(92, fd, 64, 3, 0, 0, 0);
    const int protection_class = call(92, fd, 63, 0, 0, 0, 0);
    call(6, fd, 0, 0, 0, 0, 0);
    if(set || protection_class != 3) return;
    put("N94 protected Data class C read back\n");

    const int system_mounted = recovery_child("/sbin/mount_hfs", system) == 0;
    const int seeded = system_mounted && protected_seed() && protected_trek();
    if(system_mounted && call(159, (word)"/mnt1", 0, 0, 0, 0, 0) < 0) return;
    if(call(159, (word)"/mnt2", 0, 0, 0, 0, 0) < 0) return;
    const int raw = call(5, (word)"/dev/rdisk0", 2, 0, 0, 0, 0);
    if(raw < 0) return;
    // The restore path uses DKIOCSYNCHRONIZECACHE on the media before halt.
    const int flushed = call(54, raw, 0x20006416, 0, 0, 0, 0);
    const int closed = call(6, raw, 0, 0, 0, 0, 0);
    protection_status("N94 protected Data storage flush exit ", flushed);
    if(seeded && flushed == 0 && closed == 0)
        put("N94 protected native Data seed copied\n");
    call(36, 0, 0, 0, 0, 0, 0);
    call(55, 8, 0, 0, 0, 0, 0);
}
