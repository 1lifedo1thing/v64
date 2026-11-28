// Run the original OpenGLES Thumb entrypoints, including fifth stack arguments.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { build32, actual32, root } from "../a32/runner.mjs";
import { gl_wrappers, gl_slot_header } from "../../tools/ios/gl-dispatch.mjs";

const file = process.argv[2];
if(!file) throw Error("usage: gl-debug.mjs dyld_shared_cache_armv7");
const wrappers = gl_wrappers(fs.readFileSync(file)), dir = path.join(root, "build/ios/debug-label", wrappers.build);
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, "gl-slots.h"), gl_slot_header(wrappers));
const asm = [".syntax unified", ".thumb", ".text"];
for(const name of ["glLabelObjectEXT", "glGetObjectLabelEXT", "glFinishObjectAPPLE"])
    asm.push(".balign 4", ".global " + name, ".thumb_func", name + ":", ".byte " + wrappers.get(name).join(","));
fs.writeFileSync(path.join(dir, "wrappers.S"), asm.join("\n") + "\n");
fs.writeFileSync(path.join(dir, "debug.c"), `
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <stdio.h>
#include "gl-slots.h"
typedef size_t usize; typedef uintptr_t driver_word;
struct debug_label;
struct group { struct debug_label *labels; };
struct context { struct { unsigned connection; int ok; } driver; struct group *group; unsigned api, error; };
static volatile int lock;
static void OSSpinLockLock(volatile int *p) { if(*p) abort(); *p=1; }
static void OSSpinLockUnlock(volatile int *p) { if(!*p) abort(); *p=0; }
static void draw_error(struct context *c,unsigned e) { if(!c->error)c->error=e; }
#define IS(kind) static unsigned driver_glIs##kind(void *d,unsigned n) { (void)d; return n==7; }
IS(Texture) IS(Framebuffer) IS(Renderbuffer) IS(Buffer) IS(Shader) IS(Program)
#define N90_MAX_PAYLOAD 4096
static unsigned fragment_size(const char *s,int n,unsigned limit) { if(n>=0)return n;unsigned i=0;while(i<=limit&&s[i])i++;return i; }
static unsigned finishes,waits,completion=1;
static void finish_framebuffer(struct context *c) { (void)c; finishes++; }
#define v86_Finish 1
static int gles_send(unsigned conn,unsigned *packet,unsigned size) { if(conn!=27||packet[0]!=1||size!=8)abort();waits++;return 1; }
static int gles_read(unsigned conn,void *out,unsigned size) { if(conn!=27||size!=4)abort();*(unsigned *)out=completion;return 1; }
#define SEND(c,op,...) gles_send(c,(unsigned[]){op,0,__VA_ARGS__},sizeof((unsigned[]){op,0,__VA_ARGS__}))
#include "gli-debug.h"
extern void glLabelObjectEXT(unsigned,unsigned,int,const char *);
extern void glGetObjectLabelEXT(unsigned,unsigned,int,int *,char *);
extern void glFinishObjectAPPLE(unsigned,int);
static driver_word tls[64], table[N90_GL_TABLE_WORDS];
#define CHECK(e) do {if(!(e)){printf("failure %u\\n",__LINE__);return 1;}} while(0)
int main(void) {
    struct group group={0}, separate={0};
    struct context a={{27,1},&group,2,0}, b={{28,1},&group,2,0}, c={{29,1},&separate,2,0};
    driver_word p=(driver_word)tls;
    __asm__ volatile("mcr p15,0,%0,c13,c0,3\\n\\tisb"::"r"(p):"memory");
    tls[30]=(driver_word)table;table[4]=(driver_word)&a;install_debug_functions(table+5);
    char out[12];memset(out,91,sizeof(out));int n=-1;
    glLabelObjectEXT(0x1702,7,0,"surface");
    glGetObjectLabelEXT(0x1702,7,5,&n,out+1);
    CHECK(!a.error&&n==4&&out[0]==91&&out[6]==91&&!strcmp(out+1,"surf"));
    glGetObjectLabelEXT(0x1702,7,0,&n,0);CHECK(n==7);
    glGetObjectLabelEXT(0x1702,7,0,&n,out);CHECK(n==0&&out[0]==91);
    table[4]=(driver_word)&b;glGetObjectLabelEXT(0x1702,7,10,&n,out);CHECK(n==7&&!strcmp(out,"surface"));
    table[4]=(driver_word)&c;glGetObjectLabelEXT(0x1702,7,10,&n,out);CHECK(n==0&&!out[0]);
    table[4]=(driver_word)&a;glLabelObjectEXT(0x1702,7,3,"abcDEF");
    glGetObjectLabelEXT(0x1702,7,10,&n,out);CHECK(n==3&&!strcmp(out,"abc"));
    glLabelObjectEXT(0x1702,7,0,0);glGetObjectLabelEXT(0x1702,7,10,&n,out);CHECK(n==0&&!out[0]);
    glLabelObjectEXT(0x8d40,7,0,"local");table[4]=(driver_word)&b;
    glGetObjectLabelEXT(0x8d40,7,10,&n,out);CHECK(n==0&&!out[0]);
    table[4]=(driver_word)&a;free_debug_labels(&group,&a);CHECK(!group.labels);
    glLabelObjectEXT(0x9151,7,0,"buffer");delete_debug_label(&a,0x9151,7);CHECK(!group.labels);
    glLabelObjectEXT(0x1702,8,0,"missing");CHECK(a.error==0x502);a.error=0;
    glLabelObjectEXT(0xffff,7,0,"bad");CHECK(a.error==0x500);a.error=0;
    glLabelObjectEXT(0x1702,7,-1,"bad");CHECK(a.error==0x501);a.error=0;
    glGetObjectLabelEXT(0x1702,7,-1,&n,out);CHECK(a.error==0x501);a.error=0;
    a.api=1;glLabelObjectEXT(0x8b48,7,0,"shader");CHECK(a.error==0x500);a.error=0;
    glLabelObjectEXT(0x1702,7,0,"ES1");CHECK(!a.error&&group.labels);
    free_debug_labels(&group,0);CHECK(!group.labels&&!lock);
    glFinishObjectAPPLE(0x1702,7);CHECK(!a.error&&finishes==1&&waits==1&&a.driver.ok);
    glFinishObjectAPPLE(0x1702,0);CHECK(!a.error&&finishes==2&&waits==2);
    glFinishObjectAPPLE(0x1702,8);CHECK(a.error==0x502&&finishes==2&&waits==2);a.error=0;
    glFinishObjectAPPLE(0xffff,7);CHECK(a.error==0x502&&waits==2);a.error=0;
    completion=0;glFinishObjectAPPLE(0x1702,7);CHECK(!a.driver.ok&&waits==3);
    puts("native debug label state and ABI passed");return 0;
}
`);
const guest = build32("ios-debug-label-" + wrappers.build, [path.join(dir,"debug.c"),path.join(dir,"wrappers.S")],
    { cflags:["-I",dir,"-I",path.join(root,"tools/ios/guest"),"-ffixed-r9"] });
const result = await actual32(guest, { timeout:30000 });
assert.equal(result.status,"ok",result.text);
assert.match(result.text,/native debug label state and ABI passed/);
console.log("PASS: " + wrappers.build + " native GL labels, shared/local object state, truncation, validation and release");
