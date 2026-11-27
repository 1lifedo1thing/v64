// Format and seed a fresh iOS 9 Data volume using the owner's recovery tools.
// Only local path/data commands cross the private restore transport.
extern int fork(void);
extern int execv(const char *, const char *const *);
extern void _exit(int) __attribute__((noreturn));
extern int waitpid(int, int *, int);
extern int copyfile(const char *, const char *, void *, unsigned);
extern int *__error(void);
extern int MKBKeyBagCreateSystem(void *, const char *);

static int install_child(const char *path, const char *const *args)
{
    const int pid = fork();
    if(pid == 0)
    {
        call(90, console, 1, 0, 0, 0, 0);
        call(90, console, 2, 0, 0, 0, 0);
        execv(path, args);
        _exit(127);
    }
    int status = -1;
    return pid > 0 && waitpid(pid, &status, 0) == pid ? status : -1;
}

static int install_path(char *out, const char *prefix, const char *path)
{
    unsigned n = 0;
    if(path[0] != '/') return 0;
    for(unsigned i = 1; path[i]; i++)
        if((i == 1 || path[i - 1] == '/') && path[i] == '.' &&
            (!path[i + 1] || path[i + 1] == '/' || (path[i + 1] == '.' && (!path[i + 2] || path[i + 2] == '/')))) return 0;
    while(*prefix) out[n++] = *prefix++;
    do { if(n >= 511) return 0; out[n++] = *path; } while(*path++);
    return 1;
}

static int install_error(const char *path, const char *operation, int error)
{
    put(path); put(" "); put(operation); put(" error "); report_hex(error); put("\n");
    return 0;
}

static int install_commands(int connection)
{
    for(;;)
    {
        // op, UTF-8 path length, payload length, uid, gid, mode.
        u32 command[6] = {0};
        char path[501] = {0}, target[512], source[512];
        if(!restore_receive(connection, command, sizeof(command))) return 0;
        const unsigned op = command[0], length = command[1], payload = command[2];
        if(!op) return !length && !payload;
        if(length < 2 || length > 500 || payload > (16u << 20) ||
            !restore_receive(connection, path, length) || !install_path(target, "/mnt2", path)) return 0;
        if(op == 1)
        {
            if(payload || !install_path(source, "/mnt1/private/var", path)) return 0;
            const int copied = copyfile(source, target, 0, 0x0F | (1u << 15) | (1u << 18) | (1u << 19));
            const int copy_error = *__error();
            if(copied)
            { put(source); put(" copy errno "); report_hex(copy_error); put("\n"); return 0; }
        }
        else if(op == 2)
        {
            if(payload) return 0;
            const int made = call(136, (word)target, command[5], 0, 0, 0, 0);
            if(made != -17 && (made || call(16, (word)target, command[3], command[4], 0, 0, 0))) return 0;
        }
        else if(op == 3)
        {
            // The mounted protected HFS volume creates native file keys.
            // Use its inherited protection class, as in the native seed tool.
            const int fd = call(5, (word)target, 0x602, command[5], 0, 0, 0);
            if(fd < 0) return install_error(target, "open", fd);
            unsigned left = payload;
            while(left)
            {
                const unsigned n = left < sizeof(restore_buffer) ? left : sizeof(restore_buffer);
                if(!restore_receive(connection, restore_buffer, n)) return install_error(target, "receive", -1);
                const int written = call(4, fd, (word)restore_buffer, n, 0, 0, 0);
                if(written != (int)n)
                { call(6, fd, 0, 0, 0, 0, 0); return install_error(target, "write", written); }
                left -= n;
            }
            const int owned = call(123, fd, command[3], command[4], 0, 0, 0);
            if(owned) return install_error(target, "fchown", owned);
            const int mode = call(124, fd, command[5], 0, 0, 0, 0);
            if(mode) return install_error(target, "fchmod", mode);
            const int synced = call(95, fd, 0, 0, 0, 0, 0);
            if(synced) return install_error(target, "fsync", synced);
            const int closed = call(6, fd, 0, 0, 0, 0, 0);
            if(closed) return install_error(target, "close", closed);
        }
        else return 0;
    }
}

static void data_main(void)
{
    const char service[] = "v86.ios.data.n94";
    const int connection = restore_transport(1, service, sizeof(service), 0);
    if(connection < 0) { put("N94 install data failed: transport\n"); return; }
    for(unsigned page = 0; page < sizeof(restore_buffer); page += 4096)
        *(volatile unsigned char *)(restore_buffer + page) = 0;
    int disk;
    while((disk = call(5, (word)"/dev/disk0s1s2", 0, 0, 0, 0, 0)) < 0) recovery_delay(200000);
    call(6, disk, 0, 0, 0, 0, 0);
    const char *const format[] = { "newfs_hfs", "-s", "-v", "Data", "-J", "-P", "-b", "4096", "-n", "a=4096,c=4096,e=4096", "/dev/disk0s1s2", 0 };
    const char *const mount[] = { "mount_hfs", "-o", "protect", "/dev/disk0s1s2", "/mnt2", 0 };
    const char *const system[] = { "mount_hfs", "-o", "rdonly", "/dev/disk0s1s1", "/mnt1", 0 };
    if(install_child("/sbin/newfs_hfs", format) || install_child("/sbin/mount_hfs", mount) ||
        call(136, (word)"/mnt2/keybags", 0700, 0, 0, 0, 0) || MKBKeyBagCreateSystem(0, "/mnt2") ||
        install_child("/sbin/mount_hfs", system)) { put("N94 install data failed: native format/keybag/mount\n"); return; }
    put("N94 protected Data mounted; native system keybag created\n");
    if(!install_commands(connection)) { put("N94 install data failed: seed command\n"); return; }
    if(call(159, (word)"/mnt1", 0, 0, 0, 0, 0) || call(159, (word)"/mnt2", 0, 0, 0, 0, 0))
    { put("N94 install data failed: unmount\n"); return; }
    const int raw = call(5, (word)"/dev/rdisk0", 2, 0, 0, 0, 0);
    if(raw < 0 || call(54, raw, 0x20006416, 0, 0, 0, 0) || call(6, raw, 0, 0, 0, 0, 0))
    { put("N94 install data failed: flush\n"); return; }
    restore_transport(5, 0, 0, connection);
    put("N94 native protected Data complete\n");
    call(36, 0, 0, 0, 0, 0, 0);
    call(55, 8, 0, 0, 0, 0, 0);
}
