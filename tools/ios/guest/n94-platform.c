// Local policy for the virtual 13G37 board. Its reset-based system wake is
// not implemented; keep CPUs available while the original display can idle.
#include "ios-api.h"
extern unsigned IOServiceGetMatchingService(unsigned, void *);
extern void *IOServiceMatching(const char *);
extern int IORegistryEntrySetCFProperty(unsigned, CFStringRef, CFTypeRef);
extern int IOObjectRelease(unsigned);
extern CFTypeRef kCFBooleanTrue;

__attribute__((constructor)) static void n94_power_policy(void)
{
    const unsigned service = IOServiceGetMatchingService(0, IOServiceMatching("IOPMrootDomain"));
    int result = -1;
    if(service)
    {
        CFStringRef key = string("SleepDisabled");
        result = IORegistryEntrySetCFProperty(service, key, kCFBooleanTrue);
        CFRelease(key); IOObjectRelease(service);
    }
    char message[100];
    const int length = snprintf(message, sizeof(message), "N94 platform: disable system sleep result 0x%x\n", result);
    const int console = open("/dev/console", 2);
    if(console >= 0) { write(console, message, length); close(console); }
}
