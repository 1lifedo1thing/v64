// A UIKit-only ARMv7 game for native input and cold-boot save acceptance.
#include "ios-api.h"
typedef struct { float x, y, w, h; } Rect;
extern int UIApplicationMain(int, char **, void *, void *);
static void *score_label, *buttons[16], *defaults, *score_key, *target_key;
static unsigned score, target;

static void frame(void *object, Rect bounds)
{
    ((void (*)(void *, void *, Rect))objc_msgSend)(object, sel_registerName("setFrame:"), bounds);
}
static void refresh(void)
{
    char text[80];snprintf(text,sizeof(text),"Green tiles: %u saved",score);
    CFStringRef value=string(text);send1(score_label,"setText:",(void *)value);CFRelease(value);
    for(unsigned i=0;i<16;i++)
    {
        send1(buttons[i],"setBackgroundColor:",send0(objc_getClass("UIColor"),i==target?"greenColor":"lightGrayColor"));
        snprintf(text,sizeof(text),i==target?"TAP":"%u",i+1);value=string(text);
        ((void (*)(void *,void *,void *,unsigned))objc_msgSend)(buttons[i],sel_registerName("setTitle:forState:"),(void *)value,0);
        CFRelease(value);
    }
}
static void tap(void *self,void *cmd,void *sender)
{
    (void)self;(void)cmd;
    if((unsigned)send0(sender,"tag")!=target)return;
    score++;target=(target+5+score%7)%16;
    ((void (*)(void *,void *,long,void *))objc_msgSend)(defaults,sel_registerName("setInteger:forKey:"),score,score_key);
    ((void (*)(void *,void *,long,void *))objc_msgSend)(defaults,sel_registerName("setInteger:forKey:"),target,target_key);
    signed char saved=(signed char)(unsigned)send0(defaults,"synchronize");
    refresh();syslog(5,"V86 Tiles saved score=%u target=%u synchronized=%d",score,target,saved);
}
static Boolean launched(void *self,void *cmd,void *app,void *options)
{
    (void)cmd;(void)app;(void)options;
    defaults=send0(objc_getClass("NSUserDefaults"),"standardUserDefaults");
    score_key=(void *)string("v86.tiles.score");target_key=(void *)string("v86.tiles.target");
    score=(unsigned)send1(defaults,"integerForKey:",score_key);
    target=(unsigned)send1(defaults,"integerForKey:",target_key)%16;
    void *window=send0(send0(objc_getClass("UIWindow"),"alloc"),"init");frame(window,(Rect){0,0,320,480});
    void *controller=send0(send0(objc_getClass("UIViewController"),"alloc"),"init");
    void *view=send0(controller,"view");send1(view,"setBackgroundColor:",send0(objc_getClass("UIColor"),"whiteColor"));
    score_label=send0(send0(objc_getClass("UILabel"),"alloc"),"init");frame(score_label,(Rect){20,30,280,50});send1(view,"addSubview:",score_label);
    void *hint=send0(send0(objc_getClass("UILabel"),"alloc"),"init");frame(hint,(Rect){20,80,280,35});
    CFStringRef help=string("Tap green. Your game is saved.");send1(hint,"setText:",(void *)help);CFRelease(help);send1(view,"addSubview:",hint);
    for(unsigned i=0;i<16;i++)
    {
        void *button=buttons[i]=send1(objc_getClass("UIButton"),"buttonWithType:",(void *)1);
        frame(button,(Rect){20+70*(i%4),130+68*(i/4),60,58});
        send1(button,"setTag:",(void *)i);
        ((void (*)(void *,void *,void *,void *,unsigned))objc_msgSend)(button,sel_registerName("addTarget:action:forControlEvents:"),self,sel_registerName("tap:"),64);
        send1(view,"addSubview:",button);
    }
    refresh();send1(window,"setRootViewController:",controller);send0(window,"makeKeyAndVisible");
    syslog(5,"V86 Tiles opened saved score=%u target=%u",score,target);return 1;
}
int main(int argc,char **argv)
{
    void *pool=objc_autoreleasePoolPush(),*cls=objc_allocateClassPair(objc_getClass("NSObject"),"V86TilesDelegate",0);
    class_addMethod(cls,sel_registerName("application:didFinishLaunchingWithOptions:"),(void (*)(void))launched,"c@:@@");
    class_addMethod(cls,sel_registerName("tap:"),(void (*)(void))tap,"v@:@");objc_registerClassPair(cls);
    int result=UIApplicationMain(argc,argv,0,(void *)string("V86TilesDelegate"));objc_autoreleasePoolPop(pool);return result;
}
