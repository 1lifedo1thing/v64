# iPhone 5s（A7 / N51AP）实施计划

先在 iPhone 5s（`iPhone6,1`）上交付 **iOS 9.3.5（13G36）**，以 iPhone 4s 的 iOS 9 为行为对照，验证更换 SoC、CPU 位宽和设备驱动带来的差异。通过后，在**同一块 N51 虚拟板**上交付 **iOS 12.5.7（16H81）**。两个版本都从本机制作的持久 NAND 冷启动，在正式 VM 控制台验收原生桌面、v86 4G、GLES 与 Metal 应用，以及关机后的存档回读。

## 从 iPhone 4 和 4s 复用什么

2026-11-28 按 `iphone4s` 工作树（HEAD `6f9e6e7eb`，含当前未提交变更）和两份计划末尾的实测记录复核。当前固件目录只注册 N90 10B329、N94 10B329 和 N94 13G37。N51 的两个 build、下面的 5s 调用示例和制盘命令均为待实现目标。[固件目录](../../src/ios/catalog.js) · [现有机器校验](../../src/machine_options.js)

| 对照机 | 已有实现与实测 | 对 5s 的意义 |
| --- | --- | --- |
| iPhone 4 · N90AP · 6.1.3 | `s5l8930`、单 Cortex-A8、512 MiB。向导用 IPSW 制作含引导区的 NAND，以 `ios.nand_boot` 启动。原生桌面、GLES 游戏、存档及 Safari 经 v86 3G 上网均有记录。 | 保留单盘启动及旧配置回归。复用触控、安装流程和像素检查。N90 的基带使用 AT/CMUX。[N90 实施记录](iphone4-plan.md) · [蜂窝联网对照](iphone4s-plan.md#iphone-4-与-4s-的原生-3g-联网) |
| iPhone 4s · N94AP · 9.3.6 | `s5l8940`、双 Cortex-A9、512 MiB，`ios.boot_media` 与可写 PPN NAND 分立。13G37 已有系统盘冷启、滑动解锁、原生 ES1/ES2 上屏、WLAN 未关联时 Safari 新请求收到 HTTP 200，以及原生安装和游戏角色冷启回读记录。发布配置已转向 parallel，完整 parallel 冷启复验仍在进行。 | 复用双介质生命周期、GLES 宿主、Wisp、安装和回归流程。N94 的 ARMv7 库、PPN 几何、USB/QMI 接口和 13G37 适配按各自板型保留。[N94 最新验收记录](iphone4s-plan.md) · [N94 制盘](../../src/ios/n94_assemble.js) |
| iPhone 5s · N51AP | v86 已有 AArch64 EL0/EL1、MMU、SIMD、页级 JIT、协作/Worker 双核，以及 AArch32 EL0 的独立测试。N51 尚无板级启动记录。 | 第一个可验证结果是 13G36 原版 XNU 的首条取指、串口和恢复环境。把 4s 当作相同操作的对照，两机使用各自的 IPSW、内核、客体库和盘。[AArch64 实现](../aarch64.md) · [ARM 机器装配](../../src/arm/cpu.js) |

## 调用约定与介质

下例是拟交付的浏览器冷启动 API。`config` 是向导导入完成后保存的 N51 实例，`config.ios` 包含 `model`、`build`、两个浏览器盘的 `path/size`、图形偏好与 Wisp 地址。页面先加载 `build/glbridge/libv86-webgpu.js`，提供含 canvas 的 `#screen`。首版实例保存 `model: "iPhone6,1", build: "13G36"`，第二版选 `build: "16H81"` 及其配套介质。[现有配置转换](../../src/app/vm_config.js) · [控制台启动](../../src/app/ui/console.js) · [公开类型](../../v86.d.ts)

```js
import { V86 } from "/build/libv86.mjs";

function startIPhone5s(config) {
    const ios = config.ios;
    const disk = ({ path, size }) => ({ url: "opfs:" + path, size, disk_option: "read_write" });
    return new V86({
        machine_type: "s5l8960", apple_model: ios.model, apple_build: ios.build,
        cpu_type: "arm64", cpu_profile: "apple-a7", cpu_cores: 2,
        memory_size: 1024 * 1024 * 1024, cpu_worker: true, parallel: true,
        experimental_smp_jit: config.cpu.jit,
        wasm_path: "/build/v86-arm64.wasm", cpu_worker_url: "/build/cpu-worker.js",
        parallel_wasm_path: "/build/v86-arm64-parallel.wasm",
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

- **机型与默认值。** 新增 `s5l8960`、`apple-a7`、`iPhone6,1` 及两个合法 build 的组合。板号取自已校验的引导介质。N51 向导默认开 v86 4G 和已随盘安装的图形桥。`gles_backdoor` 是现有 ARM32 选项，需要扩展至该 ARM64 板型。`metal_backdoor` 和保存字段 `ios.metal_proxy` 为新增选项，旧 N90/N94 配置缺少 Metal 字段时按关闭处理。`net_device.type` 和 `graphics_adapter` 设为 `none`，分别由板载基带和 Apple 面板承载网络与显示。
- **启动介质。** 正常启动必须同时匹配 boot media 与 NAND 的机型、板号、build 和配对标识，打开每台 VM 独占的可写盘。`size` 取导入器登记的逻辑字节数。根设备参数从该 build 的卷表生成，替换 VM 配置中现有写死的 `rd=disk0s1s1`。串口诊断另支持同一身份的 `ios.kernelcache`、`ios.devicetree` 与可选 `ios.ramdisk`，与正常双盘引导二选一。诊断 ramdisk 启动单独记录。
- **实施落点。** 让固件目录、`config_to_options`、机器选项校验、启动器、Worker 参数和 ARM 板装配都识别 N51，并更新 `v86.d.ts`、并行 vCPU 和快照机型校验。发布时使用支持跨源隔离的页面运行 parallel 双核，以诊断中的实际执行模式验收。早期调试可用 `parallel: false` 做对照。Worker 序列化需保留两张盘、build、图形开关和显示配置。对外沿用 `serial0-output-byte`、`ios_send_button`、`ios_set_orientation`、`ios_install_*` 与 `ios_open_application`。用同一实例分别从向导和直接构造器启动，比对板型、CPU、盘身份、蜂窝与图形实效。[启动器](../../src/browser/starter.js) · [Worker 参数](../../src/browser/cpu_worker.js) · [VM 配置用例](../../tests/app/vm_config.mjs)

## N51 组件与 v86 4G

硬件目标为双核 A7、1 GiB RAM、640 × 1136 面板，实体 5s 具备 M7、LTE 与 WLAN。拆机资料识别出 Qualcomm MDM9615M 和基于 BCM4334 的 Murata 模块。两份 IPSW 的 N51 设备树、驱动匹配及首轮 I/O 决定实际要实现的总线、地址、中断和固件协议。[Apple 5s 规格](https://support.apple.com/en-us/111973) · [iFixit 拆机记录](https://www.ifixit.com/Teardown/iPhone%2B5s%2BTeardown/17383)

| 组件 | 接入方式与完成证据 |
| --- | --- |
| A7 CPU、RAM、AIC、定时器、PMGR、UART | 为 Cyclone 实现 CPU 身份、页表粒度、异常、物理地址窗口、次核释放、IPI、时钟与 WFI 唤醒。以串口、两核工作计数、跨核中断及复位验证。复用 AArch64 执行器。 |
| I/O 总线、DMA、DART/IOMMU、GPIO、I²C/SPI | 从设备树列出每个必需节点、MMIO、IRQ、DMA 地址宽度和时序。在存储、显示、音频等真实事务中测试映射、完成和错误中断。已有 DART、GPIO 等模型逐项比对。 |
| NAND/闪存控制器、存储协处理器、NVRAM | 先确认恢复内核实际发布的块设备、控制队列及逻辑几何，再接读写、flush、复位和保留区。校验首次格式化、非零偏移读写、原生关机及同盘重新挂载。 |
| SEP、AES、随机源与数据保护 | 跟踪恢复、首次开机、锁屏及安装实际依赖的邮箱/共享缓冲、完成中断和 keybag 服务。让每台虚拟机的设备状态随盘持久化。测试重启后原文件解锁、锁定时的保护类别，以及错配状态报错。 |
| 显示控制器、GPU、IOSurface | framebuffer 先输出启动画面，再按实际 plane、stride、裁剪、混合、vblank 和背光驱动面板。GLES 和 Metal 共用可跨进程呈现的 IOSurface。用桌面遮挡、透明字形和应用切换取样。 |
| 多点触控、按键、电源、RTC | 核对触控控制器报告及 IRQ，复用 Home、电源、音量、静音输入。PMU 模拟电量、温度、时间及关机完成。验证多指拖动、旋转、锁屏唤醒、原生滑动关机。 |
| 音频、M7 与传感器 | 以客体驱动确认音频 DMA、I²S/codec、缓冲完成和采样率，验证解锁/应用 PCM 与音量键。方向、加速度按原生事件驱动旋转。陀螺仪、指南针等按应用实际查询补齐。 |
| LTE 基带、虚拟 SIM 与蜂窝接口 | 建模 AP 与 MDM9615M 的上电、复位、传输端点、SIM 就绪、运营商、LTE 注册、信号和分组数据承载。复用现有虚拟 SIM、IPv4 封装与 N94 中匹配的消息语义，逐 build 核对 CommCenter 实际协商的传输与服务。 |
| WLAN / Bluetooth | 按 N51 总线接电源、复位、固件加载、就绪中断、扫描和开关。Wi-Fi 设置可进入并报告未关联，扫描完成可返回空列表。WLAN 保留独立电源状态。蓝牙先覆盖探测和无配对设备的状态。 |
| Touch ID、相机、GPS、USB 附件 | 记录驱动探测及调用方。基础桌面提供普通 Home 与密码解锁，延后指纹录入、相机采集、定位及外接设备功能。依赖这些特性的应用显示具体缺项。 |

**上网方式为 v86 4G。** 控制面由客体 CommCenter 请求注册到虚拟运营商 `v86`、启用 LTE 和建立普通 Internet APN 的数据承载。以 N94 的 CTL/DMS/UIM/NAS/WDS 为参照，按 N51 驱动实际请求实现客户端分配、SIM 状态、LTE 注册通知、数据承载的建立和释放。N94 的 NAS/WDS 目前返回 WCDMA，N51 需独立提供一致的 LTE 能力、注册制式与承载结果，再按实际端点传送 IP 包。向原生蜂窝接口交付会话地址、路由、DNS 和 MTU。设置与状态栏应反映运营商和系统按 carrier bundle 显示的 `4G` 或 `LTE`。蜂窝开关、飞行模式与掉线都要撤销或重建数据会话。[N94 基带](../../src/apple/n94_baseband.js) · [QMI 服务](../../src/apple/n94_qmi.js)

数据面沿 **Safari → 客体蜂窝 IP 接口 → N51 基带 → v86 的 net0 总线 → Wisp → 目标站点** 双向收发。复用现有 raw IPv4 与以太网帧转换及 `wisp://` / `wisps://` 中继。这条路径在 WLAN 无线电开启、未关联 AP 时即可工作。两版各从静态介质冷启，在 Safari 访问带本轮随机参数、禁用缓存且返回可辨认正文的测试页。保留同一请求的 DNS、蜂窝收发、Wisp 连接、HTTP 应答和客体正文。关闭蜂窝时新请求应失败，保持 WLAN 未关联，重新启用或退出飞行模式后取回新的正文。[IPv4 封装](../../src/apple/cellular_ipv4.js) · [Wisp 后端](../../src/browser/wisp_network.js) · [WLAN 设备测试](../../tests/ios/wlan-hardware.mjs)

## 第一阶段 · iPhone 5s + iOS 9.3.5

| 顺序 | 交付物 | 进入下一步的证据 |
| --- | --- | --- |
| 9.1　固件与内核 | 在固件目录注册 N51 13G36。解析本地 IPSW，按 `ProductType + BoardConfig + ProductBuildVersion` 选中 Erase BuildIdentity。按组件识别 IMG4/IM4P 等实际封装及压缩形式，记录内核和 dyld cache 的架构/UUID。完成 ARM64 直接引导。 | 混入 N94 的 13G37 或同包其他板的设备树时在写盘前报错。原版内核入口 PC、`x0`、异常级别、首次物理取指字节和首条串口记录可对照镜像。 |
| 9.2　双核与恢复环境 | 接入必需 MMIO、中断、时钟、DMA 与存储。先用协作双核定位平台，再以 parallel 运行同一个恢复内核。 | 原版恢复环境看到两个核和 NAND，完成一次跨核唤醒及块读写。记录第一次未处理的 PC、ESR/FAR、IRQ、MMIO 或等待请求。 |
| 9.3　系统与数据卷 | 使用下节离线流程制盘，按 13G36 实际 HFS 系列卷头、分区和保护状态写入 System/Data。启动系统卷的 `launchd`，启动 ARM64 用户程序。 | `/` 和可写 `/private/var` 均有挂载证据。程序写文件、`fsync`、重开并打印摘要。原生关机、销毁内存，从同盘冷启读回相同摘要。 |
| 9.4　桌面与蜂窝 | 完成下文 GLES 桥和面板输入，验证真实桌面所用的渲染路径。实施 v86 4G 和本地 IPA 安装。 | 控制台滑动解锁、打开设置、Home 返回、熄屏后唤醒。ES1、ES2 和 ES3 探针显示预期像素，Safari 经 LTE 取回新正文。 |
| 9.5　Metal 与应用 | 在 13G36 上交付下文 M0–M4 的 ARM64 Metal 子集。用本地 ARM64 GLES、Metal IPA 走原生安装、启动、存档和重新打开。 | 预编译 Metal 样例可触控变色，在桌面合成后上屏。原生关机、关闭页面、重新打开同一 VM 后读到相同存档和首帧。通过 9.1–9.5 后开始 16H81 适配。 |

**64 位内核交接。** 现有 Mach-O 解析会把部分 64 位段、节和符号转为 `Number`，`LC_UNIXTHREAD` 只提取 ARM32 PC。增加 ARM64 线程状态解析。内核虚拟地址、物理地址、段尾和符号在 JS/Wasm 边界用 BigInt 或高低字，仅将已验证的镜像偏移转为 `Number`。从本 build 的 XNU 和设备树确定 boot_args 版本、内存基址、保留区及 `x0` 指向的地址空间。检查 RAM、MMIO、DMA 与 JIT 取指经过高于 4 GiB 的地址时仍访问同一页。合成 Mach-O 覆盖超过安全整数范围且相差一字节的地址、越界段与未映射入口，再用真固件比对解释器与 JIT。[Mach-O 解析](../../src/apple/macho.js) · [现有 Apple 引导交接](../../src/apple/boot.js) · [AArch64 物理总线](../../src/rust/aarch64/bus.rs)

**应用架构。** 为 13G36 编译 ARM64 安装助手，沿用现有安装服务的分块写入、提交和回执接口，接到与图形服务共用的 AArch64 EL0 传输。首先验收 arm64 切片、自有签名测试 IPA 和原生安装回执，fat IPA 优先选 arm64。iOS 9 的 armv7 兼容另以 AArch32 EL0、对应 dyld/客体库、32→64 位系统调用和同款 N94 游戏检验，逐项记录可运行的切片。N51 原生兼容用例通过后，安装器再开放仅含 armv7 的包。[既有 IPA 检查](../../src/ios/ipa.js) · [安装服务](../../src/ios/install_service.js)

## 离线 NAND 制作与导入

Node CLI 在无网络环境生成可搬移的盘。浏览器向导既可从本地 IPSW 生成等价介质，也可直接导入成品。两者共用按 build 选择的提取、恢复、几何和验证实现。现有 `ipsw.mjs prepare` 只生成 N94 引导介质，`pack-nand.mjs` 只打包已有的 N90/N94 原始盘。拟在现有 CLI 增设以下子命令。命令中的文件名是本地示例，`--keys` 仅在目标组件确实需要本地材料时提供。[IPSW CLI](../../tools/ios/ipsw.mjs) · [现有打包器](../../tools/ios/pack-nand.mjs) · [浏览器导入 Worker](../../src/app/ios_import_worker.js)

```sh
node tools/ios/ipsw.mjs make-nand ./iPhone6,1_9.3.5_13G36_Restore.ipsw ./n51-13G36 --keys ./local-keys.json
node tools/ios/ipsw.mjs verify-nand ./n51-13G36
```

1. **输入和产物。** 输入本地 IPSW、匹配的可选材料和随 v86 构建提供的对应架构客体桥/恢复助手。输出一个新目录，含 `manifest.json`、`boot.img`、`nand.img`。清单记载格式版本、型号/板号/build、IPSW 和组件 SHA-256、内核/桥版本、卷布局、逻辑几何、稀疏文件大小与摘要、两个介质的配对 ID。引导介质保存直接引导所需内核和设备树。客体存储控制器看到 NAND 的逻辑内容。需跨启动保存的虚拟 SEP/NVRAM 状态放入版本化的配套保留区。
2. **写盘。** 流式提取系统卷、准备恢复环境和本 build 的客体库。若卷格式或 keybag 要求原生工具，通过无网络的本地恢复 VM 写块、格式化 Data、卸载并关机，CLI 打包模型实际读写的介质。iOS 9 核对 HFS+/HFSX 及实际分区，iOS 12 使用下节的 APFS 恢复过程。空洞读值由 N51 介质格式规定，抽查已写与空白范围，比较打包前后的逻辑块。每次新建实例独立初始化其设备状态，备份恢复保留原配对。可重复制作按组件摘要、分区与启动结果验证，随机状态按实例检查。
3. **提交与重试。** 在临时目标写入、flush、重新打开并校验两个盘，再发布清单。浏览器以新的 OPFS ID 暂存，双盘均校验成功才登记 VM。空间不足、取消、半写入、截断、错配、重复导入以及并发打开同一可写盘分别测试。失败时回收本轮临时文件，已有实例仍可启动。维护引导区时沿用“写非活动代、核对、提交”的顺序。[双代引导介质](../../src/ios/boot_media.js) · [现有导入与回收](../../src/app/ios_import.js)
4. **离线验收。** 断开外网，用本机已有素材制作并校验两盘，在无法访问原 IPSW 和制作临时目录的干净浏览器配置中，仅选择成品清单和两盘进入正常启动。导入器必须识别 N51 格式、核对 build 和配对、显示预计实际空间。分别验证 CLI 成品导入和向导从 IPSW 新建均可原生关机并回读同盘文件。在联网环境单独测试 v86 4G。

## GLES → WebGPU

两版共用 `GLESHost`、页面执行器和 WebGPU 设备。新增工作在 ARM64 客体 EAGL/GLI 接入、EL0 传输、N51 表面和显示控制器。A7 支持 GLES 3.0 与 Metal，按通过测试的 API、扩展和限制向客体报告能力。现有 iPhone 桥默认最高 ES 2.0，N51 的 ES3 能力由板配置与版本握手传给插件。先从 13G36 采集 SpringBoard、系统合成进程及测试 IPA 创建上下文、导入表面、提交和交换的序列，16H81 重新采集。[Apple GPU 能力表](https://developer.apple.com/library/archive/documentation/DeviceInformation/Reference/iOSDeviceCompatibility/HardwareGPUInformation/HardwareGPUInformation.html) · [GLES 插件](../../src/gles/plugin.js)

| 层 | 具体实现 | 验收 |
| --- | --- | --- |
| 客体入口 | 为目标 dyld cache、OpenGLES/QuartzCore UUID 和 arm64 构建适配库。保留 `EAGLContext`、TLS 当前上下文、sharegroup、drawable 存储及 `presentRenderbuffer:` 语义。按 Apple ARM64 ABI 处理整数、浮点、指针和栈参数。ES1 固定管线、ES2/3 各自分派。 | 两进程、两上下文交替创建/销毁。共享纹理可见，FBO 和错误状态按上下文隔离。覆盖带指针、浮点、栈参数及高地址的调用。[现有 GLI 客体](../../tools/ios/guest/gli-context.c) |
| EL0 到 CPU Worker | 为两个图形服务新增版本化 AArch64 调用约定。拟以约定的 EL0 trap 携带 `x0` 操作、`x1` 缓冲 VA、`x2` 长度、`x3` 连接，`x0` 返回结果。协商版本并支持 open/write/read/poll/close。解释器、JIT、主副核均按发起核的地址空间逐页验证读写，再复制或接受整包，支持部分读取、背压及关闭。GLES 沿用 `opengles` 命令格式。 | 副核运行原生探针，覆盖 64 位跨页地址、只读输出、空读重试与设备丢失。失败包不推进游标，宿主只收到对象句柄与有效载荷。[ARM32 传输参照](../../src/arm/backdoor_a32.js) · [并行 vCPU](../../src/parallel/vcpu_arm.js) |
| 状态与着色器 | CPU 侧 `GLESHost`/shadow 处理对象名、绑定、GL 查询、编译日志与错误，按连接提交 `gles` 批次。ES1 复用固定功能状态与生成的着色器。ES2 按源版本沿用 GLSL ES 前端与链接反射。ES3 的 GLSL ES 3.00 复用 glslang → SPIR-V → Naga → WGSL，保留 uniform、attribute 及采样器绑定。页面按 program、顶点布局、目标格式、混合/深度状态缓存 pipeline。 | ES1 检查矩阵、VBO 和纹理。ES2 检查带 uniform 的三角形及编译失败日志。ES3 用 VAO、实例绘制及多渲染目标逐像素核对。用不同输入改变输出，涵盖带行填充纹理和采样器函数参数。[ES2 前端](../../src/gles/glsl_es.js) · [glslang 链接](../../src/gles/glsl_program.js) · [页面执行器](../../src/gles/page/gles_executor.js) |
| 表面、完成与面板 | 按 IOSurface 身份、plane、seed 和 stride 在进程间导入/发布颜色缓冲。区分 BGRA/RGBA、RGB565、LA88 字形覆盖率及预乘 alpha。跟踪 CPU 写入的脏区。`glReadPixels` 和 `glFinishObjectAPPLE` 等待对应 GPU 队列完成并回写结果。将 drawable 交给原生 Core Animation，按 N51 的裁剪、层序和背光输出到面板。 | 同时比较离屏像素、present 回执和最终面板。检查 Dock 字形透明边缘、覆盖窗口、第二帧变色、旋转与回桌面。延迟 GPU 完成时等待者按序唤醒，设备丢失时在途请求全部结束。[RenderControl](../../src/gles/render_control.js) · [回复区协议](../../src/graphics_adapters/renderer_protocol.js) · [N94 面板参照](../../src/apple/clcd.js) |

## Metal → WebGPU

在 13G36 先做自编 ARM64 原生应用，从 `MTLCreateSystemDefaultDevice` 一直走到 `CAMetalLayer` 上屏。16H81 沿用命令格式和页面执行器，重新适配其设备对象、库格式及系统合成器。若某个 build 的桌面先依赖 Metal，则把该合成路径实际用到的选择器移到桌面验收之前。两版均保留单独的 GLES 和 Metal 应用样例。

新增与 `gles` 并列的 `metal` 服务和 renderer stream，共用上节的 AArch64 传输、回复区和 `V86GPUHost` 取得的 `GPUDevice`。CPU Worker 管理每个 VM/连接的对象表、命令缓冲和提交序号。页面执行器管理 WebGPU 对象、编译结果及队列。两条流按同一 IOSurface 标识及生产者完成序号交接纹理，合成器消费完成后才能复用。用 Metal 应用层叠加透明 UIKit/GLES 表面检验交接、层序和回收。[渲染通道](../../src/graphics_adapters/renderer_protocol.js) · [共享 WebGPU 设备](../../src/browser/glbridge/webgpu_host.js) · [合成器](../../src/browser/glbridge/webgpu_compositor.js) · [Apple 命令模型](https://developer.apple.com/library/archive/documentation/Miscellaneous/Conceptual/MetalProgrammingGuide/Cmd-Submiss/Cmd-Submiss.html)

| 里程碑 | 实现 | 通过条件 |
| --- | --- | --- |
| M0　客体入口与传输 | 先跟踪 `MTLCreateSystemDefaultDevice` 到 13G36 中实际的设备对象与提交入口，移植时对照 16H81，确定系统和应用都能调用的接入位置。按 ARM64 Objective-C ABI 实现实际用到的选择器和 completion block。命令包包含版本、操作码、长度、连接、对象句柄及提交序号。高位客体指针在 CPU 侧解引用，跨页校验后传入数据。 | 客体取得设备、创建队列、提交空命令缓冲并恰好收到一次完成回调。合成用例覆盖跨页输入、失效句柄、错误包长和并发连接。设备查询只报告已验证的能力。 |
| M1　资源与拷贝 | 将 `MTLBuffer`、`MTLTexture` 和 sampler 映射到 WebGPU 对象，按 VM 与设备管理句柄及引用。为 shared 缓冲实现 CPU 写入的可见性及 GPU 完成后的回写，private 资源走上传和读回缓冲。处理行距、格式与对齐，先支持 BGRA8/RGBA8，按实际用法扩展。 | 客体写入已知字节，blit 完成后读回相同结果。再测带行填充的非方形纹理及提交后立即释放的对象，检查回读字节、在途引用与最终释放。 |
| M2　着色器与管线 | 实现下文的 MSL 源码和预编译库入口。把函数、顶点布局、资源绑定、颜色与深度格式、混合和采样数转换为 WebGPU 管线描述，按着色器内容、选项和描述缓存。 | 两条库入口各自绘出预期像素。修改片元函数或混合状态后的输出按预期变化。格式不匹配和不支持的函数都返回可定位的客体错误。 |
| M3　编码、执行与同步 | Render encoder 映射到 render pass，处理 attachment 的 load/store、绘制、深度、混合和按索引绘制。Blit 映射到复制命令，compute encoder 通过 compute pass 分派。按 Metal 队列顺序提交，为每批命令记录完成序号，区分已提交、已完成和失败。同步等待挂起对应客体线程，宿主事件循环继续处理完成通知。 | 同一队列依次执行“计算写缓冲 → 绘制读取 → 拷贝读回”，核对数值、像素和回调次序。延迟宿主完成时，等待线程应在结果可读后才唤醒。模拟设备丢失时，所有在途等待都以明确结果结束。[WebGPU 规范](https://www.w3.org/TR/webgpu/) |
| M4　呈现与系统合成 | 把 `CAMetalLayer.nextDrawable` 取得的 drawable 与 IOSurface、WebGPU 纹理关联。处理 drawable 池、背压、`presentDrawable:`、GPU 完成、合成器消费及回收。让系统按原有层次合成应用、桌面与遮挡窗口。 | 两个不同颜色的表面按正确顺序和透明度叠加。轮转小型 drawable 池，跨多帧、旋转、锁屏、唤醒和前后台切换验证画面与回收。应用回到桌面后应再次看到可操作的 SpringBoard。[Apple CAMetalLayer](https://developer.apple.com/documentation/quartzcore/cametallayer) |

**M2 的两个编译入口**

- **运行时 MSL 源码。** 先支持样例实际使用的顶点、片元及计算函数，将参数、地址空间、阶段输入输出和资源槽位转换为带类型的中间表示，再生成 WGSL。用浏览器编译诊断回填库和管线错误。对支持的子集测试常量缓冲布局、纹理采样、颜色通道和线程组索引。[WGSL 规范](https://www.w3.org/TR/WGSL/)
- **随 IPA 分发的 `.metallib`。** 从目标 SDK 生成、能在目标系统载入的自编库入手，覆盖 `newDefaultLibrary`、文件和内存载入。识别库版本、函数表、反射和载荷类型。若含可解析的 AIR 中间表示，为样例所用的操作和内建函数实现解码，接入同一个中间表示与 WGSL 后端。对仅含其他二进制变体的库返回具体格式、阶段和函数，记录受影响应用。仓库现有 Naga 管线可复用有效 SPIR-V 到 WGSL 的部分，MSL 和 AIR 各自需要输入前端。[Apple Metal 库与函数](https://developer.apple.com/library/archive/documentation/Miscellaneous/Conceptual/MetalProgrammingGuide/Prog-Func/Prog-Func.html) · [仓库 Naga 实现](../../src/browser/glbridge/vx/naga/)
- **交叉验证。** 从同一着色器生成源码版与预编译版，用独立输入在两条路径渲染，和已知像素或参考设备的结果对照。预编译用例运行时仅提供库，改变 shader 运算后重新编译再测一次。若实际应用的默认库无法转换，该应用保留为阻塞项。

**Metal 端到端验收**　从正式控制台安装一款 ARM64 Metal IPA，使用随包的预编译库绘制持续变化的场景，触控改变画面，返回桌面后再次进入。留存应用和库摘要、客体提交序号、WebGPU 完成记录、合成后的像素以及 60 秒帧时间。宿主回放、客体离屏渲染、应用上屏分别记录结果。以后每款游戏按其着色器变体、资源格式与同步需求增加兼容样例。

## 第二阶段 · 同一块 N51 板上的 iOS 12.5.7

在 13G36 达成 9.5 后，用 16H81 的 IPSW **新建一台独立 VM**。第一次比较采用相同 A7、核心数、面板、4G 后端、浏览器和测试场景，每次只替换一个 build 相关输入。系统默认文件系统从 iOS 10.3 起改为 APFS，源 DMG 格式与恢复后的目标容器分别检查。[Apple 文件系统说明](https://developer.apple.com/library/archive/documentation/FileManagement/Conceptual/FileSystemProgrammingGuide/FileSystemDetails/FileSystemDetails.html)

| 相对 13G36 的变化 | 16H81 专项验收 |
| --- | --- |
| 固件与启动 | 重新选择 `iPhone6,1` / N51AP Erase 身份，核对 IMG4 组件、压缩、内核入口、设备树、boot_args、页表与 dyld cache UUID。记录 ARM64 XNU 首次取指、双核上线、恢复内核识盘和正常系统 PID 1。复用板设备时按本 build 跟踪第一个不同请求。 |
| APFS 与数据保护 | 用 16H81 恢复环境在 N51 介质上建立该 build 的分区、APFS 容器与卷角色，记录标识、挂载点、空间和根设备选择。由客体 APFS 驱动完成写入和同步。逐项补齐 SEP 邮箱、keybag 和首次解锁服务。冷启后核对 System/Data 挂载。测试文件在锁屏、首次解锁和关机重开后符合其保护类别。 |
| 系统合成与应用 | 重建 16H81 的 ARM64 图形桥与安装助手。分别追踪桌面、GLES IPA 和 Metal IPA 使用的 API、IOSurface 格式、同步及库版本，针对差异适配。两个应用都实际安装、启动、绘制、保存并从同盘回读，再以源码与预编译库各跑一次 M0–M4。安装预检按最低系统版本和 arm64 切片选择。仅含 32 位代码的包在传输前报错。 |
| 蜂窝与 UI | 复测该 build 的基带枚举、CommCenter、SIM/LTE 注册、数据会话、飞行模式重连和 Safari 去缓存请求。WLAN 独立开关。通过正式向导从 IPSW 与离线成品各建一台，验证启动、图形状态与触控。 |

## VM 管理器与控制台

| 界面 | 实施与用户可见结果 |
| --- | --- |
| 新建向导 | 在 iOS 来源中列出 N51 的机型、板号、iOS 版本和 build。提供“从本地 IPSW 制作”和“导入已制作的 NAND”两条入口，后者选择清单、boot 与 NAND。摘要列出配对校验、逻辑容量、预计占用、客体桥版本及 v86 4G。按校验、恢复卷、写盘、提交显示进度。中断可在本步重试。[向导](../../src/app/ui/wizard.js) |
| 列表、设置与启动 | 从同一 profile 读取 A7、2 核、1 GiB、640 × 1136 和磁盘归属，将 `vm_config` 中固定的 ARM32/512 MiB、`describe` 中的 640 × 960 和控制台的两种 iPhone 白名单改为读取 profile。允许设置方向、蜂窝开关、中继地址及独立的 GLES/Metal 偏好。对旧配置保留原机和原盘。[配置摘要](../../src/app/ui/describe.js) · [机型可选项](../../src/app/vm_model.js) · [设置](../../src/app/ui/settings.js) · [列表](../../src/app/ui/library.js) |
| 运行控制台 | 面板等比缩放，触控命中与旋转、黑边和设备像素比共用一套坐标变换。保留 Home、锁屏、音量和原生关机。诊断读取最后的启动阶段、蜂窝注册/数据会话、WLAN 关联、实际图形 API、WebGPU 设备及呈现/错误计数。WebGPU 不可用时给出串口入口。设备丢失时终结在途等待，显示是否需重启。[控制台](../../src/app/ui/console.js) · [触控](../../src/app/ui/phone_touch.js) |
| 安装与重开 | 安装前显示选中的切片、最低版本、所需图形 API 及其可用性。以原生安装服务回执和磁盘提交结果显示“已安装”，原生启动后核对首帧。刷新后从同一实例读取方向、磁盘、图形偏好和应用数据。[安装 UI](../../src/app/ui/ios_install.js) |

正式 UI 验收并排创建 N90、N94、N51 两个 build，将机型、版本、盘和可用桥从向导核对到控制台。在高 DPI 窄窗口、横竖屏分别点四角和同一图标。另测无 WebGPU 的串口启动、错板/错盘拒绝、配额不足和中断重试后的磁盘列表。[向导测试](../../tests/app/wizard_test.html) · [控制台测试](../../tests/app/console_test.html) · [安装 UI 测试](../../tests/app/ios_install_test.html)

## 发布验收与回归

- **每个 build 单独留证。** 固定本地输入及桥摘要、VM 配置和种子盘。保留系统盘冷启动串口、双核调度、System/Data 挂载、原生解锁、GLES/Metal 应用提交与最终面板、4G 的新 HTTP 事务、安装回执和存档摘要。原生关机后销毁 CPU 与内存，关闭页面，从相同双盘启动，全程不加载 `initial_state`。分开记录首次迁移、诊断恢复环境、宿主命令流回放与真正系统的结果。
- **浏览器资源预算。** 在相同发布构建、宿主、浏览器与 1.0× 客体时钟下，每个 build 单机做三轮普通冷启。记录到 PID 1、首个可触控桌面、输入到面板变化的耗时，以及峰值 RAM、JIT、GPU 缓冲/纹理。固定动态场景测 60 秒帧时间 P95，同时记录应用提交和面板更新。parallel 为正式双核配置，协作双核为对照，首轮据实测确定预算。[冷启动测量方法](../perf/ios-cold-boot-performance.md) · [多核实现](../multicore.md)
- **共用代码回归。** 机器选项、Worker 往返、错配介质、高位地址、ARM64 传输与离线制盘错误用合成数据覆盖。修改共用层时运行 `make ios-tests app-check`、`make gles-tests test-glbridge` 及受影响的 AArch64 MMU、Linux、parallel 用例。在原 N90/N94 实例重开旧盘，复查原生图形、3G 与存档，最后在 N51 的两个 build 重跑同一应用操作。[MMU 粒度测试](../../tests/a64/mmu_granule.mjs) · [Linux 引导测试](../../tests/a64/linux_boot.mjs) · [GLES 浏览器测试](../../tests/glbridge/gles_executor_browser_test.html)

本次复核通过了 `node tests/app/vm_config.mjs`（25 项）、`node tests/ios/wlan-hardware.mjs` 和 `node tests/ios/n94-baseband.mjs`。`node tests/api/arm64-options.js` 在机型列表的第一处断言失败，期望值漏列了已注册的 `s5l8940`。实施 9.1 时先校正 N94 的矩阵，再增加 N51 合法与错配组合，使构造器用例真正运行到新板型。[构造器矩阵测试](../../tests/api/arm64-options.js)
