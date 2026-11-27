// Deterministic UIKit/storage and GLES2 fixtures, sharing the same app shell.
#include "ios-api.h"
#ifndef V86_FIXTURE_VERSION
#define V86_FIXTURE_VERSION 1
#endif
typedef struct { float x, y, w, h; } Rect;
extern int UIApplicationMain(int, char **, void *, void *);
static void *label, *defaults, *counter_key;
static long count;
#ifdef V86_VOLUME_TEST
static int volume_call(unsigned op,const void *data,unsigned length,unsigned connection)
{
    register unsigned r0 __asm__("r0")=0x86640000|op;
    register const void *r1 __asm__("r1")=data;
    register unsigned r2 __asm__("r2")=length,r3 __asm__("r3")=connection;
    __asm__ volatile(".word 0xe7f866f4":"+r"(r0):"r"(r1),"r"(r2),"r"(r3):"memory");return (int)r0;
}
static void volume_poll(void *self,void *cmd)
{
    (void)cmd;
    dlopen("/System/Library/PrivateFrameworks/Celestial.framework/Celestial",2);
    void *controller=send0(objc_getClass("AVSystemController"),"sharedAVSystemController");
    float ring=-1,active=-1;void *category=0;char name[96]="",text[256];
    CFStringRef ringtone=string("Ringtone");
    signed char ok=((signed char (*)(void *,void *,float *,void *))objc_msgSend)(controller,
        sel_registerName("getVolume:forCategory:"),&ring,(void *)ringtone);
    signed char active_ok=((signed char (*)(void *,void *,float *,void **))objc_msgSend)(controller,
        sel_registerName("getActiveCategoryVolume:andName:"),&active,&category);
    if(category)CFStringGetCString(category,name,sizeof(name),0x08000100);
    snprintf(text,sizeof(text),"Ring: %.4f (%d)\nActive: %.4f (%d)\n%s",(double)ring,ok,(double)active,active_ok,name);
    CFStringRef value=string(text);send1(label,"setText:",(void *)value);CFRelease(value);CFRelease(ringtone);
    // A test-owned service records values independently of screen rendering.
    // Production CPUs do not register this diagnostic service.
    static int connection=-1;
    if(connection<1)connection=volume_call(1,"v86.test.volume",15,0);
    if(connection>0){
        int n=snprintf(text,sizeof(text),"{\"ring\":%.6f,\"active\":%.6f}",(double)ring,(double)active);
        if(n>0 && n<(int)sizeof(text) && volume_call(2,text,n,connection)!=n)connection=-1;
    }
    ((void (*)(void *,void *,void *,void *,double))objc_msgSend)(self,
        sel_registerName("performSelector:withObject:afterDelay:"),sel_registerName("pollVolume"),0,0.5);
}
#endif
#ifdef V86_GLES_TEST
extern unsigned glCheckFramebufferStatus(unsigned);
#ifdef V86_RGB565_TEST
extern CFStringRef const kEAGLDrawablePropertyColorFormat, kEAGLColorFormatRGB565;
#endif
static void *gl_view;
static void *context;
static unsigned rb,fb,p,v_shader,f_shader;
static void context_failure(unsigned api)
{
    void *(*method)(void *,void *)=dlsym((void *)-2,"class_getInstanceMethod");
    void *(*ivar)(void *,const char *)=dlsym((void *)-2,"class_getInstanceVariable");
    void *(*implementation)(void *)=dlsym((void *)-2,"method_getImplementation");
    struct image_info { const char *file; void *base; const char *symbol; void *address; } info={0};
    int (*address)(const void *,struct image_info *)=dlsym((void *)-2,"dladdr");
    void *group=objc_getClass("EAGLSharegroup"),*eagl=objc_getClass("EAGLContext"),*load=0;
    unsigned flags=0,common=0;const unsigned char *uuid=0;
    if(method && ivar && implementation && address)
    {
        load=method(group,sel_registerName("loadGLIPlugin:sharedWithCompute:"));
        if(load)flags|=1;
        if(method(group,sel_registerName("dealloc")))flags|=2;
        if(ivar(group,"_private"))flags|=4;
        if(method(eagl,sel_registerName("presentRenderbuffer:")))flags|=8;
        if(method(eagl,sel_registerName("texImageIOSurface:target:internalFormat:width:height:format:type:plane:invert:")))flags|=16;
        if(ivar(eagl,"_private"))flags|=32;
        if(load && address(implementation(load),&info))
        {
            const unsigned *header=info.base,*command=header+7;
            if(header[0]==0xfeedface && header[1]==12 && header[4]<100)
                for(unsigned i=0;i<header[4];i++)
                {
                    if(command[0]==27 && command[1]==24)uuid=(const unsigned char *)(command+2);
                    if(command[0]==1 && (!strcmp((const char *)(command+2),"__DATA") || !strcmp((const char *)(command+2),"__DATA_DIRTY")))
                        for(unsigned j=0;j<command[12];j++){const unsigned *section=command+14+j*17;if(!strcmp((const char *)section,"__common"))common=section[9];}
                    command+=command[1]/4;
                }
        }
    }
    const char *name=info.file?info.file:"none";for(const char *q=name;*q;q++)if(*q=='/')name=q+1;
    char report[160];snprintf(report,sizeof(report),"ES%u nil: methods 0x%x\n%s\nUUID %02x%02x, common %u",api,flags,name,uuid?uuid[0]:0,uuid?uuid[1]:0,common);
    send1(label,"setNumberOfLines:",(void *)3);
    ((void (*)(void *,void *,Rect))objc_msgSend)(label,sel_registerName("setFrame:"),(Rect){20,25,280,85});
    CFStringRef text=string(report);send1(label,"setText:",(void *)text);CFRelease(text);
}
extern void glDeleteRenderbuffers(int,const unsigned *),glDeleteFramebuffers(int,const unsigned *);
extern void glDeleteProgram(unsigned),glDeleteShader(unsigned),glUseProgram(unsigned),glFinish(void);
static void draw(void *);
static void draw_frame(void *self,void *cmd){(void)self;(void)cmd;if(gl_view)draw(gl_view);}
static void background(void *self,void *cmd,void *app)
{
    (void)self;(void)cmd;(void)app;if(!context)return;
    send1(objc_getClass("EAGLContext"),"setCurrentContext:",context);
    glFinish();
    if(p){glUseProgram(0);glDeleteProgram(p);p=0;}
    if(v_shader){glDeleteShader(v_shader);v_shader=0;}
    if(f_shader){glDeleteShader(f_shader);f_shader=0;}
    if(fb){glDeleteFramebuffers(1,&fb);fb=0;}
    if(rb){glDeleteRenderbuffers(1,&rb);rb=0;}
    send1(objc_getClass("EAGLContext"),"setCurrentContext:",0);
    send0(context,"release");context=0;
    syslog(5,"V86 GLES fixture released native context and framebuffer resources");
}
static void foreground(void *self,void *cmd,void *app)
{
    (void)cmd;(void)app;
    if(gl_view)((void (*)(void *,void *,void *,void *,double))objc_msgSend)(self,
        sel_registerName("performSelector:withObject:afterDelay:"),sel_registerName("drawFrame"),0,0.25);
}
#endif
static void frame(void *o, Rect r) { ((void (*)(void *,void *,Rect))objc_msgSend)(o,sel_registerName("setFrame:"),r); }
static void update(void)
{
    char text[80]; snprintf(text, sizeof(text), "V86 test v%d: %ld taps", V86_FIXTURE_VERSION, count);
    CFStringRef s = string(text); send1(label, "setText:", (void *)s); CFRelease(s);
}
static void tap(void *self, void *cmd, void *sender)
{
    (void)self; (void)cmd; (void)sender; count++;
#ifdef V86_NETWORK_TEST
    CFStringRef address=string("http://example.org/");
    void *url=send1(objc_getClass("NSURL"),"URLWithString:",(void *)address);
    send1(send0(objc_getClass("UIApplication"),"sharedApplication"),"openURL:",url);CFRelease(address);
#endif
    ((void (*)(void *,void *,long,void *))objc_msgSend)(defaults,sel_registerName("setInteger:forKey:"),count,counter_key);
    send0(defaults,"synchronize"); update();
    syslog(5,"V86 fixture v%d saved count=%ld",V86_FIXTURE_VERSION,count);
#ifdef V86_GLES_TEST
    if(gl_view)draw(gl_view);
#endif
}
#ifdef V86_GLES_TEST
extern void glGenRenderbuffers(int, unsigned *), glBindRenderbuffer(unsigned,unsigned), glGenFramebuffers(int,unsigned *);
extern void glBindFramebuffer(unsigned,unsigned), glFramebufferRenderbuffer(unsigned,unsigned,unsigned,unsigned);
extern void glGetRenderbufferParameteriv(unsigned,unsigned,int *);
extern void glViewport(int,int,int,int), glClearColor(float,float,float,float), glClear(unsigned);
extern unsigned glCreateShader(unsigned), glCreateProgram(void), glGetError(void);
extern void glGetActiveUniform(unsigned,unsigned,int,int *,int *,unsigned *,char *);
extern void glGetActiveAttrib(unsigned,unsigned,int,int *,int *,unsigned *,char *);
extern int glGetUniformLocation(unsigned,const char *);
extern void glUniform4fv(int,int,const float *);
extern void glShaderSource(unsigned,int,const char **,const int *), glCompileShader(unsigned), glAttachShader(unsigned,unsigned);
extern void glBindAttribLocation(unsigned,unsigned,const char *), glLinkProgram(unsigned), glUseProgram(unsigned);
extern void glVertexAttribPointer(unsigned,int,unsigned,unsigned char,int,const void *), glEnableVertexAttribArray(unsigned), glDrawArrays(unsigned,int,int);
static void *layer_class(void *self, void *cmd) { (void)self;(void)cmd;return objc_getClass("CAEAGLLayer"); }
#ifdef V86_GLES1_TEST
#include "test-gles1.h"
#else
static void draw(void *view)
{
    int width=320,height=300;
    if(!context)
    {
    context=send1(send0(objc_getClass("EAGLContext"),"alloc"),"initWithAPI:",(void *)2);
    if(!context){context_failure(2);return;}
    send1(objc_getClass("EAGLContext"),"setCurrentContext:",context);
    glGenRenderbuffers(1,&rb);glBindRenderbuffer(0x8D41,rb);
    glGenFramebuffers(1,&fb);glBindFramebuffer(0x8D40,fb);glFramebufferRenderbuffer(0x8D40,0x8CE0,0x8D41,rb);
    const char *vs="attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}";
    const char *fs="precision mediump float;uniform vec4 tint;void main(){gl_FragColor=tint;}";
    v_shader=glCreateShader(0x8B31);f_shader=glCreateShader(0x8B30);p=glCreateProgram();
    glShaderSource(v_shader,1,&vs,0);glCompileShader(v_shader);glShaderSource(f_shader,1,&fs,0);glCompileShader(f_shader);
    glAttachShader(p,v_shader);glAttachShader(p,f_shader);glBindAttribLocation(p,0,"p");glLinkProgram(p);glUseProgram(p);
    char uniform[32]={0};int length=-1,size=-1;unsigned type=0;
    glGetActiveUniform(p,0,sizeof(uniform),&length,&size,&type,uniform);
    if(length!=4 || size!=1 || type!=0x8b52 || strcmp(uniform,"tint") || glGetError())
    {
        CFStringRef text=string("Uniform reflection unavailable");send1(label,"setText:",(void *)text);CFRelease(text);return;
    }
    glGetActiveUniform(p,0,3,&length,0,0,uniform);
    if(length!=2 || strcmp(uniform,"ti"))
    {
        CFStringRef text=string("Uniform truncation failed");send1(label,"setText:",(void *)text);CFRelease(text);return;
    }
    glGetActiveUniform(p,0,0,&length,0,0,0);
    if(length!=0 || glGetError())
    {
        CFStringRef text=string("Uniform empty query failed");send1(label,"setText:",(void *)text);CFRelease(text);return;
    }
    glGetActiveAttrib(p,0,sizeof(uniform),&length,&size,&type,uniform);
    if(length!=1 || size!=1 || type!=0x8b50 || strcmp(uniform,"p") || glGetError())
    {
        CFStringRef text=string("Attribute reflection unavailable");send1(label,"setText:",(void *)text);CFRelease(text);return;
    }
    const float tint[]={1,0.5f,0,1};glUniform4fv(glGetUniformLocation(p,"tint"),1,tint);
    }
    send1(objc_getClass("EAGLContext"),"setCurrentContext:",context);
    glBindRenderbuffer(0x8D41,rb);
    signed char storage=((signed char (*)(void *,void *,unsigned,void *))objc_msgSend)(context,sel_registerName("renderbufferStorage:fromDrawable:"),0x8D41,send0(view,"layer"));
    if(!storage){syslog(5,"V86 GLES2 fixture drawable unavailable glError=%u",glGetError());
        CFStringRef unavailable=string("ES2 FAIL: native drawable");send1(label,"setText:",(void *)unavailable);CFRelease(unavailable);
#ifdef V86_RGB565_TEST
        CFStringRef text=string("RGB565 drawable unavailable");send1(label,"setText:",(void *)text);CFRelease(text);
#endif
        return;}
    glBindFramebuffer(0x8D40,fb);glUseProgram(p);
    glGetRenderbufferParameteriv(0x8D41,0x8D42,&width);glGetRenderbufferParameteriv(0x8D41,0x8D43,&height);
    glViewport(0,0,width,height);glClearColor(0.1f,count&1?0.55f:0.25f,count&1?0.2f:0.5f,1);glClear(0x4000);
    static const float vertices[]={-0.8f,-0.8f,0.8f,-0.8f,0.f,0.8f};
    glVertexAttribPointer(0,2,0x1406,0,0,vertices);glEnableVertexAttribArray(0);glDrawArrays(4,0,3);
    extern void glReadPixels(int,int,int,int,unsigned,unsigned,void *);
    unsigned char center[4]={0},corner[4]={0};
    glReadPixels(width/2,height/2,1,1,0x1908,0x1401,center);glReadPixels(1,1,1,1,0x1908,0x1401,corner);
    const unsigned char expected_center[4]={255,128,0,255},expected_corner[4]={26,count&1?140:64,count&1?51:128,255};
    int correct=glCheckFramebufferStatus(0x8D40)==0x8CD5 && !glGetError();
    for(unsigned i=0;i<4;i++)
    {
        int a=(int)center[i]-expected_center[i],b=(int)corner[i]-expected_corner[i];
        if(a<-2 || a>2 || b<-2 || b>2)correct=0;
    }
    glFinish();
    signed char presented=((signed char (*)(void *,void *,unsigned))objc_msgSend)(context,
        sel_registerName("presentRenderbuffer:"),0x8d41);
    send1(objc_getClass("EAGLContext"),"setCurrentContext:",0);
    CFStringRef pixels=string(!correct?"ES2 FAIL: pixel readback":
        presented?"ES2 PASS: pixels and present":"ES2 FAIL: native present");
    send1(label,"setText:",(void *)pixels);CFRelease(pixels);
    syslog(5,"V86 GLES2 pixel readback pass=%d center=%u,%u,%u,%u corner=%u,%u,%u,%u",correct,
        center[0],center[1],center[2],center[3],corner[0],corner[1],corner[2],corner[3]);
    syslog(5,"V86 GLES2 fixture native present=%d",presented);
#ifdef V86_RGB565_TEST
    char report[128];snprintf(report,sizeof(report),"RGB565 request: %dx%d\nFBO 0x%x, error 0x%x",width,height,glCheckFramebufferStatus(0x8D40),glGetError());
    CFStringRef text=string(report);send1(label,"setText:",(void *)text);CFRelease(text);
#endif
    syslog(5,"V86 GLES2 fixture %dx%d glError=%u",width,height,glGetError());
}
#endif
#endif
static Boolean launched(void *self, void *cmd, void *app, void *options)
{
    (void)cmd;(void)app;(void)options;
#ifdef V86_GLES_TEST
    // Keep the acceptance pattern visible while the host records it. This
    // changes only this fixture; native power-button sleep remains available.
    send1(send0(objc_getClass("UIApplication"),"sharedApplication"),"setIdleTimerDisabled:",(void *)1);
#endif
    void *window=send0(send0(objc_getClass("UIWindow"),"alloc"),"init");frame(window,(Rect){0,0,320,480});
    void *controller=send0(send0(objc_getClass("UIViewController"),"alloc"),"init");
    void *view=send0(controller,"view");
    send1(view,"setBackgroundColor:",send0(objc_getClass("UIColor"),"whiteColor"));
    label=send0(send0(objc_getClass("UILabel"),"alloc"),"init");frame(label,(Rect){20,35,280,50});send1(view,"addSubview:",label);
    defaults=send0(objc_getClass("NSUserDefaults"),"standardUserDefaults");counter_key=(void *)string("v86.counter");
    count=(long)send1(defaults,"integerForKey:",counter_key);update();
    void *button=send1(objc_getClass("UIButton"),"buttonWithType:",(void *)1);frame(button,(Rect){20,95,280,50});
    CFStringRef title=string(
#ifdef V86_NETWORK_TEST
        "Open Safari network test"
#else
        "Tap and save"
#endif
    );
    ((void (*)(void *,void *,void *,unsigned))objc_msgSend)(button,sel_registerName("setTitle:forState:"),(void *)title,0);CFRelease(title);
    ((void (*)(void *,void *,void *,void *,unsigned))objc_msgSend)(button,sel_registerName("addTarget:action:forControlEvents:"),self,sel_registerName("tap:"),64);
    send1(view,"addSubview:",button);send1(window,"setRootViewController:",controller);send0(window,"makeKeyAndVisible");
#ifdef V86_VOLUME_TEST
    frame(label,(Rect){20,35,280,150});send1(label,"setNumberOfLines:",(void *)3);
    send1(button,"setHidden:",(void *)1);volume_poll(self,0);
#endif
#ifdef V86_GLES_TEST
    CFStringRef pending=string("EAGL: waiting for first draw");send1(label,"setText:",(void *)pending);CFRelease(pending);
    void *cls=objc_allocateClassPair(objc_getClass("UIView"),"V86GLView",0);
    // Class methods live on the metaclass, obtained through object_getClass's ABI.
    extern void *object_getClass(void *);
    class_addMethod(object_getClass(cls),sel_registerName("layerClass"),(void (*)(void))layer_class,"#@:");objc_registerClassPair(cls);
    gl_view=send0(send0(cls,"alloc"),"init");frame(gl_view,(Rect){0,160,320,300});send1(view,"addSubview:",gl_view);
#ifdef V86_RGB565_TEST
    CFMutableDictionaryRef properties=CFDictionaryCreateMutable(0,0,kCFTypeDictionaryKeyCallBacks,kCFTypeDictionaryValueCallBacks);
    CFDictionarySetValue(properties,kEAGLDrawablePropertyColorFormat,kEAGLColorFormatRGB565);
    send1(send0(gl_view,"layer"),"setDrawableProperties:",(void *)properties);CFRelease(properties);
    frame(label,(Rect){20,25,280,70});send1(label,"setNumberOfLines:",(void *)2);frame(button,(Rect){20,105,280,45});
#endif
    // Let UIKit commit the window before acquiring its native drawable.
    ((void (*)(void *,void *,void *,void *,double))objc_msgSend)(self,sel_registerName("performSelector:withObject:afterDelay:"),sel_registerName("drawFrame"),0,0.25);
#endif
    syslog(5,"V86 UIKit fixture v%d launched count=%ld",V86_FIXTURE_VERSION,count);return 1;
}
int main(int argc,char **argv)
{
    void *pool=objc_autoreleasePoolPush();void *cls=objc_allocateClassPair(objc_getClass("NSObject"),"V86TestDelegate",0);
    class_addMethod(cls,sel_registerName("application:didFinishLaunchingWithOptions:"),(void (*)(void))launched,"c@:@@");
    class_addMethod(cls,sel_registerName("tap:"),(void (*)(void))tap,"v@:@");objc_registerClassPair(cls);
#ifdef V86_VOLUME_TEST
    class_addMethod(cls,sel_registerName("pollVolume"),(void (*)(void))volume_poll,"v@:");
#endif
#ifdef V86_GLES_TEST
    class_addMethod(cls,sel_registerName("drawFrame"),(void (*)(void))draw_frame,"v@:");
    class_addMethod(cls,sel_registerName("applicationDidEnterBackground:"),(void (*)(void))background,"v@:@");
    class_addMethod(cls,sel_registerName("applicationDidBecomeActive:"),(void (*)(void))foreground,"v@:@");
#endif
    int result=UIApplicationMain(argc,argv,0,(void *)string("V86TestDelegate"));objc_autoreleasePoolPop(pool);return result;
}
