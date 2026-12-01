# 初代 iPhone SE（N69AP / S8003）实施计划

在同一块 `iPhone8,4` / `N69AP` / `S8003`（Apple A9 双核）虚拟板上分两次交付。先用 **iOS 12.4.1（`16G102`，S0–S6）** 接通双核、2 GiB DRAM 和 APFS 持久盘，再用 **iOS 15.8.8（`19H422`，S7–S9）** 验收初代 SE 支持的最后一个 iOS 主版本。两个版本都要在正式控制台解锁 SpringBoard，经 v86 4G 上网，运行原生 ARM64 GLES 和 Metal 应用，并在正常关机、无快照冷启动后读回存档。[Apple SE 规格](https://support.apple.com/en-us/112005) · [Apple 的 iOS 12.4.1 设备范围](https://support.apple.com/en-us/103771) · [iOS 15.8.8 适用机型](https://support.apple.com/en-ca/127114) · [iOS 16 兼容列表](https://support.apple.com/en-au/103267)

截至 2026-11-28，当前工作树的固件目录注册了 N90 和 N94。5s 的 A7 平台、ARM64 客体图形桥、APFS 制盘与 LTE 是前序计划的交付项。SE 移植以 5s 通过验收的实现和样例为对照。5s 的 iOS 12 基线是 16H81，SE 的两个 build 各用本版的固件、适配库、boot 和 NAND。下文的 SE 构造器、CLI 和所有真固件验收均为拟实现接口与目标。[5s 计划](iphone5s-plan.md) · [当前固件目录](../../src/ios/catalog.js)

## 复用范围

| 子系统 | 从现有仓库或 5s 接什么 | SE 需要重新实现或核对什么 |
| --- | --- | --- |
| ARM64 与引导 | 现有解释器、页级 JIT、双核 Worker、总线与扩展 RAM。沿用 5s 的 64 位 Mach-O 段/入口、设备树解析及内核交接。 | 新增 Apple A9 CPU profile 和 S8003 板装配。按本板设备树和 16G102 探测核对 RAM/保留区、AIC、UART、定时器、PMGR、次核复位与 IPI。核对内核入口、异常级别、`x0`、boot_args 和首条取指。 |
| 存储与系统服务 | 沿用 5s 的离线恢复编排、APFS 客体工具、双盘配对、OPFS 生命周期和 ARM64 安装接口。 | 从 N69 恢复内核的 IOKit 匹配确定存储控制器、队列、DMA/DART 与完成 IRQ，核对实际分区和卷角色。为本 build 核对 SEP 邮箱、keybag、NVRAM、首次解锁和关机落盘。 |
| 显示与应用图形 | 两台均为 640 × 1136。复用控制台面板、触点变换、GLES 宿主、5s 的 ARM64 传输、Metal 命令格式和 WebGPU 执行器。 | 重建适配 16G102 的 EAGL/Metal 库，核对 dyld cache、合成进程、IOSurface 格式、显示控制器的层序/stride 和 A9 GPU 能力。5s 样例保留相同输入及预期像素。 |
| 蜂窝及其他板载设备 | 复用 SIM、IPv4 数据封装、Wisp 后端和 5s 的 LTE 行为测试。沿用按键、音频和方向输入的宿主接口。 | SE 拆机识别出 MDM9625M。逐项核对基带 AP 端点、WLAN 固件/总线、电源、触控 IRQ、面板背光、音频 DMA/codec 和 M9 方向事件。普通 Home/密码解锁可先验收，Touch ID 单独报告能力。[拆机记录](https://www.ifixit.com/Teardown/iPhone%2BSE%2BTeardown/60902) |
| VM 管理器与测试 | 复用固件向导、列表/设置、串口、原生安装回执、冷启动和存档检查流程。 | 从 SE profile 生成板号、build、内存和可用服务。真固件证据带本实例的双盘 ID、内核与桥摘要，能和 N51 的同一操作对照。 |

## S0　固件身份与启动 API

首期输入为用户本地的 `iPhone_4.0_64bit_12.4.1_16G102_Restore.ipsw`。校验 `SupportedProductTypes` 和 build，在 Erase BuildIdentity 中同时匹配 `Info.DeviceClass=n69ap`、`ApChipID=0x8003`、`ApBoardID=0x02`，再核对所选设备树的板号。`N69uAP/S8000` 也使用 `iPhone8,4` 和 board ID `0x02`，必须按芯片及板型选出唯一 identity。清单保存内核、设备树、恢复 ramdisk、系统映像及使用到的 SEP/基带等组件的路径和摘要。[libirecovery 板型表](https://cgit.libimobiledevice.org/libirecovery.git/tree/src/libirecovery.c?h=1.2.0&id=15fdc6ae46884208ef060dc84e32daa15e20ded8) · [现有 IPSW 选择逻辑](../../src/ios/ipsw.js)

两个版本共用以下浏览器冷启动约定。`ios` 是导入后保存的 SE 配置，`ios.build` 取清单中已校验的 `16G102` 或 `19H422`，两项介质各有 OPFS `path` 与逻辑 `size`。页面在跨源隔离环境中加载 `/build/glbridge/libv86-webgpu.js` 并提供含 canvas 的 `#screen`。

```js
import { V86 } from "/build/libv86.mjs";

function startSE(ios) {
    const MiB = 1024 * 1024;
    const disk = ({ path, size }) => ({
        url: "opfs:" + path, size, disk_option: "read_write",
    });
    return new V86({
        machine_type: "s8003", apple_model: "iPhone8,4", apple_build: ios.build,
        cpu_type: "arm64", cpu_profile: "apple-a9", cpu_cores: 2,
        memory_size: 1024 * MiB, extended_memory_size: 1024 * MiB,
        extended_memory_cache: 128 * MiB,
        cpu_worker: true, parallel: true, experimental_smp_jit: true,
        wasm_path: "/build/v86-arm64.wasm",
        parallel_wasm_path: "/build/v86-arm64-parallel.wasm",
        cpu_worker_url: "/build/cpu-worker.js",
        screen: { container: document.querySelector("#screen") },
        graphics_adapter: "none", net_device: { type: "none" },
        gles_backdoor: ios.gles_proxy, metal_backdoor: ios.metal_proxy,
        network_relay_url: ios.cellular ? ios.network_relay : undefined,
        ios: {
            boot_media: disk(ios.boot_media), nand: disk(ios.nand),
            display: true, cellular: ios.cellular,
        },
        autostart: true,
    });
}
```

- **机型与内存。** `s8003` 和 `apple-a9` 是新增值。`apple-a9` 表示 ARM64 Apple A9，现有 `cortex-a9` 属于 4s 的 ARM32 CPU。`s8003 + iPhone8,4` 固定选 N69AP，按 build 选择固件 profile。正式启动从双盘清单复核板号、build 和配对 ID。两个容量参数沿用现有“直接映射字节数＋扩展字节数”的意义。N69 默认各 1 GiB，向导显示总计 2 GiB。`extended_memory_cache` 是宿主页缓存预算。
- **运行时。** SE 默认启用随盘提交的 GLES/Metal 桥和 v86 4G。`ios.network_relay` 配置为 `wisp://` 或 `wisps://` 地址。`graphics_adapter` 与 `net_device` 均为 `none`，屏幕和网络由板载设备接入。发布配置用 parallel 双核，记录实际执行模式。关图形桥可走串口诊断。普通启动只接受配对的 boot/NAND，可另用该板的内核、设备树和恢复 ramdisk 做诊断启动。
- **S0 验收。** 扩展当前按 `model/build` 查表的 `ios_restore`，从 SE profile 约束 `board/chip`，旧 N90/N94 调用仍能取得同一 profile。将 SE profile 贯通 `v86.d.ts`、`machine_options`、`config_to_options`、starter、CPU Worker 及媒体读取。用同一配置对照直接构造器和向导重开，检查机型、核数、内存两段、桥开关、网络与盘。对 N69uAP、N51 boot、其他 build、错配的 NAND、非法内存组合分别在写盘或启动 CPU 前报告具体字段。N90/N94 的原有配置及 5s 已验收组合各自重开。[机器校验](../../src/machine_options.js) · [类型](../../v86.d.ts) · [配置转换](../../src/app/vm_config.js) · [Worker 编码](../../src/browser/cpu_worker.js)

## S1　2 GiB 物理内存与双核 A9

**选用 1 GiB 直接映射 + 1 GiB 分页后备。** `create_memory` 在 `size + device_size >= 0x80000000` 时拒绝连续分配。已有 `ExtendedStore` 在 Wasm 堆外保存分块 RAM，Rust 用 4 KiB 页帧访问它，parallel 模式可把同一组共享缓冲和 touched 位图交给副核。拟先给页帧池 128 MiB（32,768 帧），上半区共有 262,144 页。XNU 的物理容量是 2,147,483,648 字节，后备区仍需分配整整 1 GiB 的堆外缓冲，128 MiB 帧池额外占用 Wasm 内存。状态流中的 `memory_size[0]` 继续表示直接区长度，UI、诊断和 XNU 引导参数单独计算客体总量。[内存装配](../../src/arm/cpu.js) · [堆外后备](../../src/extended_memory.js) · [Rust 页帧实现](../../src/rust/aarch64/extended.rs)

| 实施顺序 | 代码与验收 |
| --- | --- |
| 1. 从板图生成地址布局 | 从 16G102 设备树、引导内存图与恢复内核记录确定 DRAM 基址 `B`、可用段及保留区。若实测是一段连续 DRAM，直接区为 `[B, B + 0x40000000)`，后备区为 `[B + 0x40000000, B + 0x80000000)`。若有洞，按实测分段映射并保留其地址。让总线、boot_args、设备树和 XNU 的可用页数与同一张表相符，分别记录物理总量和扣除保留区后的可用量。 |
| 2. 让两段抵达正确 PA | 现有 `a64_bus_set_ram_at(size, base: u32)` 会截断高位基址，`configure_extended_memory` 把起点固定在 virt 的 4 GiB。扩展主 RAM 映射 ABI 为完整 PA（高低字或 u64），保留旧调用入口。让板配置传入后备区基址，核对 `a64_ext_configure` 的起址限制、对齐、越界及与 MMIO 的重叠。只给 N69 profile 放行这组扩展内存选项。Wasm 缓冲偏移与客体 PA 分开计算。[物理总线](../../src/rust/aarch64/bus.rs) · [virt 布局](../../src/virt/platform.js) |
| 3. 统一设备访问 | `dma_classify` 和现有块读写要求整个请求落在单段。对跨段请求先校验完整区间，再分段、分页传输。磁盘 DMA、DART、显示扫描、IOSurface、客体桥和装载器都走同一物理访存接口。对直接页通知写入失效，对后备页 pin、复制、标脏并 unpin。测试跨分界和跨 4 KiB 页的非对齐数据、首末字节、同低 32 位的不同 PA、非法尾页零副作用，以及 CPU 与 DMA 双向写后读。 |
| 4. 验证双核一致性 | AP0/AP1 共享同一 Wasm 内存、后备块、位图及受锁保护的帧池。核对 MMU 表遍历、取指、数据访问及 LDAXR/STLXR，驱逐脏页后两核和 DMA 均须看到最新字节。当前 parallel 对扩展页代码使用解释执行，首版保留该行为，分别量测常驻代码与后备区代码。用工作集超过帧池的探针，覆盖副核运行、IPI/WFI、DMA 改写代码后再次执行和页表失效。[并行机器](../../src/parallel/machine.js) · [副核](../../src/parallel/vcpu_arm.js) |
| 5. 验证快照与冷启动 | 对暂停快照先停两核、排空在途 DMA、写回脏帧，使用 `save_state_stream` / `restore_state_stream`。校验机型、内存布局版本、两段和磁盘 generation。新进程恢复后核对首段、末段及已驱逐页的校验和。正常关机后另做无快照冷启动，RAM 清零，持久盘数据保留。测量 Wasm 堆、后备区、帧池及浏览器峰值，在分配失败时给出失败阶段。[流式状态](../../src/state.js) · [扩展 RAM 用例](../../tests/a64/extended_memory.mjs) |

**S1 验收。** 先在合成板上检验地址分界与双核，再用 N69 的原版 XNU 记录首条指令、`x0`、早期串口、两核上线及 DRAM/保留区数字。留存 `hw.memsize` 或本 build 的等价内核记录，将任何预留差额逐项对回内存图。在恢复环境中写读高端可用物理页并由设备 DMA 核对摘要。本次复核运行 `node tests/a64/extended_memory.mjs` 已通过。该现有用例使用 virt 的 64 MiB 主存、8 MiB 扩展 RAM 和 1 MiB 缓存，覆盖解释器、页级 JIT 与快照流。N69 的高位基址、1 GiB 分界和 parallel 双核由上述新增用例验收。

## S2　离线 NAND、APFS 与首次系统冷启动

**两个入口共用一次恢复流程。** Node CLI 在本地从 IPSW 生成可搬移的盘组，向导既可从同一 IPSW 制作，也可导入成品。沿用 5s 计划中的 `make-nand` / `verify-nand` 命令名，增加显式板型选择。以下是待实现的调用示例，所需组件材料及 v86 的 ARM64 恢复助手、图形库预先放在本机。当前 `ipsw.mjs prepare` 只写 N94 引导介质。[现有 CLI](../../tools/ios/ipsw.mjs) · [恢复编排参照](../../src/ios/n94_assemble.js) · [浏览器导入](../../src/app/ios_import_worker.js)

```sh
node tools/ios/ipsw.mjs make-nand ./iPhone_4.0_64bit_12.4.1_16G102_Restore.ipsw ./se-16G102 --board n69ap
node tools/ios/ipsw.mjs verify-nand ./se-16G102
```

1. **制作。** 选定 S0 的 identity，按来源容器逐组件校验和解包。在临时盘上以 N69 恢复内核和驱动识别实际块设备，经原生恢复工具写入 APFS 容器、System、Data 和所需引导内容。记录实际卷角色、UUID、挂载点、根设备和逻辑块几何。由本机恢复环境初始化该虚拟设备的 SEP/数据保护状态，检查 keybag、首次解锁及保护文件访问。安装对应 16G102 的自有客体桥与安装助手，卸载、flush 并原生关机。
2. **产物与提交。** 输出 `manifest.json`、`boot.img`、`nand.img`。清单包含格式版本、机型/板号/芯片/build、源组件及自有库 SHA-256、两盘配对 ID、逻辑与实际占用、卷布局、成品摘要。将需跨启动的 SEP/NVRAM 状态和该盘组一并保存。稀疏盘验证逻辑块编号、空洞读值与末块。CLI 写入新目录，浏览器暂存在新 OPFS ID，两盘 flush 并重开核验后才发布清单、登记实例。成品摘要用于首次导入，运行后用实例 ID 和磁盘代数校验正常写过的盘。
3. **故障与离线验收。** 断开外网完成制作和校验，在无法读取 IPSW 的新浏览器配置中仅导入上述三件产物。再从本地 IPSW 走一遍向导，比较板型、卷布局和启动结果。截断 NAND、调换 boot、清单不完整、取消、配额不足与并发打开同一可写盘各有明确失败结果。重试后只出现一套完整的新实例，已有盘仍可重开。[OPFS 生命周期](../../src/app/ios_import.js) · [引导代提交参照](../../src/ios/boot_media.js)

**S2 通过条件。** 从正常双盘启动，串口或客体诊断确认系统卷的 `launchd` 为 PID 1，Data 可写。ARM64 小程序写入随机标记、`fsync`、重开并打印摘要。原生关机，关闭页面和 Worker，以相同双盘、无内存快照再次启动，核对卷身份和标记摘要。保留首启迁移耗时、恢复启动与两次正常启动的独立记录。

## S3　原生桌面与 GLES → WebGPU

从 5s 接入 EAGL/GLI、GLESHost、页面执行器及 IOSurface 交换机制。为 16G102 的 arm64 dyld cache 和 OpenGLES/QuartzCore UUID 构建客体库。跟踪 SpringBoard、合成进程与样例的首个表面，确定桌面实际使用的 API。若观测到 Metal 依赖，先接通 S5 中该桌面调用的部分。[GLES 宿主](../../src/gles/gles_host.js) · [渲染控制](../../src/gles/render_control.js) · [页面执行器](../../src/gles/page/gles_executor.js)

| 层 | 实施与验收 |
| --- | --- |
| 客体与传输 | `EAGLContext`、sharegroup、TLS、renderbuffer 和 `presentRenderbuffer:` 接 5s 的 AArch64 EL0 通道。按发起核页表校验指针，在 CPU Worker 将客户端数组、纹理和命令转为 `gles` 批次。以两上下文、两个进程和副核调用验证对象归属、背压及失效返回。至少一次上传缓冲跨过 S1 的物理分界。 |
| 着色器与执行 | ES1 复用固定功能状态生成。ES2 复用 GLSL ES 前端及链接反射。ES3 复用 glslang → SPIR-V → Naga → WGSL。页面按 program、顶点布局、附件格式及混合/深度状态建 WebGPU pipeline。原生 IPA 分别测 ES1 矩阵/纹理、ES2 uniform 三角形和 ES3 实例绘制/多渲染目标，对照 5s 的已知像素与编译错误。[ES2 前端](../../src/gles/glsl_es.js) · [ES3 链接](../../src/gles/glsl_program.js) |
| 合成与交互 | 按 IOSurface 身份、plane、seed、stride、dirty 区与同步点导入/发布。覆盖 BGRA、RGB565、带行填充的 LA88 字形、预乘 alpha 和遮挡。`glReadPixels` / finish 等真实 GPU 完成后回复。分别取客体读回、应用 present 和最终面板，核对方向与颜色。 |

**S3 通过条件。** 从 S2 的盘解锁原生 SpringBoard，打开设置并滚动，Home 返回、锁屏、唤醒。用真触摸改变 GLES 第二帧，在页面端取得 WebGPU 完成记录和面板像素。切回桌面再进应用，检查资源回收及新上下文。安装入口确认 ARM64 切片与最低 OS 兼容，记录原生安装回执。用系统音效和音量按键验证音频 DMA 与控制台输出。

## S4　v86 4G 与独立 WLAN

宿主复用 5s 的 Wisp 和 IPv4 转接，客体始终通过 SE 原生蜂窝接口上网。沿 N69 设备树与 CommCenter 探测记录确定 MDM9625M 的传输端点、注册通知、数据承载与断开顺序。按实测协议接上电/复位、虚拟 SIM 就绪、运营商 `v86`、LTE 注册、APN 激活及地址/网关/DNS/MTU 下发。复用 N94/N51 中语义匹配的 QMI 服务，给 SE 单独维护端点和能力。WLAN 自己完成固件启动、扫描、空结果、启闭与未关联状态。[N94 控制面参照](../../src/apple/n94_qmi.js) · [蜂窝 IPv4](../../src/apple/cellular_ipv4.js) · [Wisp](../../src/browser/wisp_network.js)

**S4 通过条件。** WLAN 开启且未关联，状态栏按 carrier bundle 显示 `4G` 或 `LTE`。在原生 Safari 访问受控测试站点，每次使用新子域和随机参数，服务端返回含该参数的正文并禁用缓存，沿“Safari → 蜂窝接口 → 基带 → net0 → Wisp → 站点”核对同一请求的 DNS、IP 收发、Wisp 连接、HTTP 200 和含该参数的正文。依次关闭蜂窝、开启飞行模式，确认新请求失败。恢复后用新参数取得新正文。另测 Wisp 中断及重连，区分无线注册与宿主中继状态。

## S5　Metal → WebGPU 与 A9 能力

沿用 5s 计划中的 `metal` 命令流、对象表、回复区及 `V86GPUHost` 共享设备。针对 16G102 的 Metal 对象、Objective-C ABI 与 completion block 重新适配。Apple A9 属于 iOS GPU Family 3，iOS 12 对应 `iOS_GPUFamily3_v4`。把该集合用作差距清单，按完整性决定 `supportsFeatureSet:` 的答复。首版选间接绘制验证一项 A9 增量能力，并单独记录每个通过的选择器、格式和限制。[Apple GPU 家族](https://developer.apple.com/documentation/metal/mtlfeatureset) · [Family 3 v4](https://developer.apple.com/documentation/metal/mtlfeatureset/ios_gpufamily3_v4) · [间接绘制定义](https://developer.apple.com/library/archive/documentation/Miscellaneous/Conceptual/MetalProgrammingGuide/WhatsNewiniOS9andOSX1011/WhatsNewiniOS9andOSX1011.html)

1. **提交与内存。** 从 `MTLCreateSystemDefaultDevice`、queue 和 command buffer 接到 AArch64 传输。CPU Worker 校验包、对象生命期与序号，页面映射成 GPUBuffer、GPUTexture、sampler 及 render/compute/blit pass。shared 缓冲处理 CPU→GPU 可见性及完成后回写，private 用 staging。测试高 RAM 双向 blit、提交后释放、空提交一次回调、排队与设备丢失唤醒。[回复区协议](../../src/graphics_adapters/renderer_protocol.js) · [WebGPU 共享设备](../../src/browser/glbridge/webgpu_host.js)
2. **两种着色器输入。** 在客体分别用运行时 MSL 和随 IPA 分发的 `default.metallib` 装载同一组自编 shader。按库版本、函数、反射和载荷选择 5s 的翻译前端，为 16G102/A9 实际出现的 AIR/库变体补解码，生成 WGSL 和绑定布局。按 shader、顶点布局、附件格式、混合与采样数区分 pipeline。两条路径逐一核对已知像素。仅交付预编译库的测试包也须独立运行，未知变体返回可定位的库/函数错误。[Apple Metal 库接口](https://developer.apple.com/library/archive/documentation/Miscellaneous/Conceptual/MetalProgrammingGuide/Prog-Func/Prog-Func.html)
3. **A9 绘制与呈现。** 用 compute 写入 `MTLBuffer` 的绘制参数，同一队列后续通过 `drawPrimitives:indirectBuffer:indirectBufferOffset:` 消费，对应 WebGPU indirect buffer 与 `drawIndirect`。改变参数核对实际图形，随后 blit 读回。`CAMetalLayer.nextDrawable` 用 IOSurface 标识和生产者序号交给系统合成器，在 GPU 完成且消费方释放后回收 drawable。以 Metal 内容叠加透明 UIKit 层核对遮挡、旋转和前后台切换。

**S5 通过条件。** 正式控制台安装 ARM64 Metal IPA，运行时库与预编译库均可呈现，保留客体提交序号、回调次序、离屏读回和屏幕像素。触控改变场景并保存，返回桌面再启动，原生关机后无快照冷启，核对安装身份、存档和首帧。用宿主设备丢失测试验证每个在途请求恰有一个完成或错误结果。

## S6　VM 管理器、控制台与 iOS 12 发布验收

| 交付时点 | UI 及端到端验收 |
| --- | --- |
| S0–S2 · 创建 | 向导同时提供“从本地 IPSW 制作”和“导入已制作的 NAND”。从同一 profile 显示初代 SE、N69AP / S8003、16G102、A9 双核与 2 GiB。摘要区分 NAND 逻辑容量和预计 OPFS 占用。组件校验、恢复、写盘和提交均有进度。用错板、双盘调换、配额不足、取消重试覆盖错误路径。[向导](../../src/app/ui/wizard.js) |
| S2–S4 · 启动与操作 | 列表、设置与重开后的控制台显示同一机型和磁盘归属。设置保存方向、两个图形偏好、蜂窝开关及中继。面板等比缩放，竖横屏、高 DPI、黑边下验证四角和双指。Home、锁屏、电源和音量按客体反馈更新。诊断显示实际执行模式、DRAM/后备区、无线注册与数据会话、引导检查点。[设置](../../src/app/ui/settings.js) · [触控](../../src/app/ui/phone_touch.js) |
| S3–S5 · 图形与安装 | 分别显示客体可用 API、正在提交的 API、宿主 WebGPU 状态和最后成功呈现。无 WebGPU 可进入串口，设备丢失展示错误和重启入口。安装前检查 arm64 切片、最低系统版本及图形需求。用原生安装回执加上持久盘提交确定成功。[控制台](../../src/app/ui/console.js) · [IPA 安装 UI](../../src/app/ui/ios_install.js) |
| S6 · 整体验收 | 两种制作/导入入口和直接 `new V86` 启动各核验一次。发布构建、跨源隔离、parallel 双核、1.0× 客体时钟下，在同一 SE 实例完成解锁、GLES、Metal、Safari 4G、关机、关页、同盘重开及存档回读。并列打开 N51 与 N69 的实例信息验证盘、固件和桥的归属。 |

按配置和组件摘要保存串口、XNU 内存图、实际执行模式、应用/图形回执、联网记录和存档摘要。首次制盘与迁移单列。用同一宿主/浏览器做三轮普通冷启，记录到 PID 1、可触控桌面的时间及宿主内存峰值，分列后备页命中、淘汰和写回。在固定 GLES/Metal 场景各采样 60 秒，报告触控到呈现延迟和帧时间 P95。[冷启动测量方法](../perf/ios-cold-boot-performance.md)

共用层改动按范围回归 `make ios-tests app-check`、`make gles-tests test-glbridge`、`make a64-extended-guest-tests` 和 `make a64-parallel-tests`。重跑 N90/N94 旧盘及其 3G 路径、N51 已通过的两个 build，以及 virt 扩展 RAM 和快照用例。SE 的合成板用例、宿主命令流回放与 16G102 真固件结果分别记账，取得 `S0–S6` 的证据后，将该配置、探针 IPA 和测试输入作为第二阶段的对照。

## S7　iOS 15.8.8 的离线制盘与双核冷启动

固定使用本地 `iPhone_4.0_64bit_15.8.8_19H422_Restore.ipsw`。沿用 S0 的 N69AP / CPID `0x8003` / board ID `0x02` 匹配规则，为 `19H422` 建立独立的 Erase BuildIdentity 清单。沿用 16G102 已验收的 A9 双核、2 GiB 内存布局与存储控制器，给 iOS 15 新建实例、盘组和设备状态，以便两个版本随时对照。[Apple 的 19H422 恢复映像](https://updates.cdn-apple.com/2025FallFCS/fullrestores/122-77321/C113B49D-5014-4DEA-9C43-9AA3D772355B/iPhone_4.0_64bit_15.8.8_19H422_Restore.ipsw)

```sh
node tools/ios/ipsw.mjs make-nand ./iPhone_4.0_64bit_15.8.8_19H422_Restore.ipsw ./se-19H422 --board n69ap
node tools/ios/ipsw.mjs verify-nand ./se-19H422
```

| 与 16G102 的差异 | 实施与通过条件 |
| --- | --- |
| 固件包超过 4 GiB | 复用分段读取与 ZIP64 支持。校验中央目录、跨 4 GiB 的组件偏移和组件摘要。断网后从 IPSW 制盘，在另一浏览器配置中从清单、boot 和 NAND 导入。两种入口都须选中同一 identity，截断归档或与 16G102 混盘时在提交前报错。[ZIP 读取器](../../src/android/zip.js) |
| 签名系统卷与 Data | iOS 15 使用签名系统卷（SSV）。用本版恢复环境生成 APFS 介质，核对 System、Data、Preboot 的实际角色和关联、启动快照、系统卷封印与挂载结果。自有应用和测试资源使用本版允许的签名安装与可写容器路径。为系统合成所需的图形桥单独验证装载位置或虚拟设备接口，保留原生封印与代码签名检查。若原生系统无法接入，单列阻塞的进程和接口。[Apple 签名系统卷说明](https://support.apple.com/guide/security/signed-system-volume-security-secd698747c9/web) |
| XNU、SEP 与用户空间 | 用 19H422 自身的内核、设备树、boot_args、恢复助手和 dyld 缓存，记录首条取指、首次不同的设备请求、双核上线及 DRAM/保留区。按本 build 核对存储 DMA、SEP 请求、keybag 和锁屏保护类别。以可写 Data 上的测试程序验证受保护文件在首次解锁后的内容。 |

**S7 验收。** 在实际 parallel 双核模式下从正常双盘启动到 `launchd`，记录系统卷验证和 Data 挂载。在 Data 写入本轮标记、`fsync` 并读回。原生关机、关闭 Worker 和页面，再从同一对盘启动，核对卷身份和标记摘要。报告 2 GiB 总量与保留区，并复测跨内存分界的 DMA。

## S8　iOS 15 的桌面、两条图形桥与 v86 4G

| 路径 | 19H422 专项验收 |
| --- | --- |
| 桌面与 GLES → WebGPU | 核对本版 dyld 缓存布局、OpenGLES/QuartzCore UUID、EAGL 分派与 IOSurface 导入，记录 SpringBoard 和合成进程实际使用的 API。用 S3 相同输入验证 ES1 纹理、ES2 三角形和 ES3 实例绘制，对照离屏读回、present 与最终面板。滑动解锁、旋转、前后台切换后再触控改变第二帧。 |
| Metal → WebGPU | 复用 A9 的 WebGPU 执行器，重新核对本版设备能力查询、Metal 对象与回调、库格式和 drawable 生命周期。分别安装运行时 MSL 与仅携带预编译 `.metallib` 的 ARM64 样例，检验 S5 的间接绘制、队列完成、像素读回及上屏。模拟设备丢失，确认等待线程得到明确结果。 |
| v86 4G 与 WLAN | 使用本版 CommCenter、基带组件及运营商配置，记录 LTE 注册、APN 会话、地址和 DNS。WLAN 开启且未关联，原生 Safari 经基带和 Wisp 请求带随机标记的新页面，对照客体正文和本轮 HTTP 200。用新标记复测关闭蜂窝、飞行模式及恢复后的新会话。 |
| 安装与存档 | 用两版均可运行的同一签名 ARM64 IPA 对照原生安装回执、启动和存档，再用最低系统版本为 iOS 15 的样例核验安装器的版本筛选。原生关机并关闭页面，重开同一台 19H422 实例，核对安装身份、存档内容和首帧。 |

## S9　双版本 UI 与发布验收

向导列出“初代 SE · iOS 12.4.1（16G102）”和“初代 SE · iOS 15.8.8（19H422）”。新建、设置、控制台及重新打开时从实例配置读取 build、图形桥版本和配对盘。分别通过正式向导与 `new V86` 启动两版，检查实际双核模式、内存、触控、音量和锁屏。向错误版本提供 boot、NAND 或暂停快照时，在写入前报告期望与实际身份。

用相同宿主、浏览器和 1.0× 时钟，分别从两版自己的盘做三轮普通冷启，并对同一 GLES/Metal 场景各采样 60 秒。按 build 列出到 PID 1、可触控桌面的时间、输入到呈现的延迟、帧时间 P95、宿主内存峰值和扩展页换入/写回量。最终由 S7–S9 的 19H422 真固件记录与 S0–S6 的 16G102 回归记录分别确认交付。
