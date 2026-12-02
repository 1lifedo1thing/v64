# Nokia N8（RM-596）与 Nokia Belle Refresh 实施计划

首个目标是在 v86 发布版浏览器中，从用户提供的 **RM-596 原厂 Belle Refresh `111.040.1511`** 冷启动，操作原厂桌面、通知面板和应用菜单，用原生安装器安装 SISX，并在关机、刷新页面后读回应用数据。沿用 5800 的分工：v86 执行 ARM 代码、模拟 Syborg 设备，开源 EKA2 与板级驱动承载诺基亚固件中的系统服务、Qt 桌面和应用。[S60v5 实施计划](n97-plan.md) · [5800 构建与使用说明](../symbian-syborg-reference.md)

**状态（2026-12-02）**　S0 的 QEMU 对照通过。两次组装的 ROM、ROFS、DTB 和清单逐字节一致，原厂系统已完成向导、打开设置、保存笔记并在冷启动后读回。N8 首发 Symbian^3 `011.012` 可在定位两代系统的差异时用作对照。[本地 S0 验收记录](../symbian-n8-belle-reference.md) · [上游设备实测矩阵][matrix]

S1 已验证 RM-596 原包组装和预构建归档导入。四件只读产物与 S0 参考文件逐字节相同，浏览器 Worker 可预检并写入 OPFS，5800 的旧清单及磁盘通过回归。S2 已在 ARM1176 解释器和 JIT 上从空白盘启动 Belle，挂载三层系统卷并运行到窗口服务器打开显示驱动。[S1、S2 复现记录](../symbian-n8-belle-reference.md)

S3 已在发布版 Chrome 的 CPU Worker 中完成原厂首次设置、主屏滑动、通知面板、菜单与设置，并观察到时钟更新。客体 EGL/OpenVG 和 GCE 在 Worker 的 WebGL2 上执行，DisplayHub 将合成帧交给页面的 WebGPU 呈现器。[S3 构建与验收记录](../symbian-n8-belle-reference.md#s3-screenplay-宿主与原厂窗口服务器)

S4 已从原厂安装器取消并重新安装 Notes 1.0，在原生菜单中打开应用并保存笔记。客体关机、刷新浏览器后仍可读回，同 UID 的 2.0 升级保留笔记，卸载清除了 C 盘的应用和注册记录，E 盘的已有文件保留。[S4 构建与验收记录](../symbian-n8-belle-reference.md#s4-原厂安装器与-v86-notes)

S5 已从发布版建机向导用原包与预构建包分别建立 N8。实测两台的 C、E 卷隔离，库入口可完成 S3、S4，并能挂起展开的通知面板、刷新后恢复并继续触摸。程序化恢复另验证了错误固件和磁盘的拒绝，以及旧 5800 快照的兼容性。[S5 快照](../symbian-n8-belle-reference.md#s5-belle-活动快照) · [建机向导](../symbian-n8-belle-reference.md#s5-从-vm-库创建-n8)

S6 已用原厂 NokiaBrowser 通过虚拟 SIM 取回带随机标记的 HTTP 页面，切换 Offline 后两端收发停止。原生 Audio Lab 经 MMF 播放固定 997 Hz WAV，浏览器输出在暂停期间静音，恢复后再次检出测试音。原厂 Music player 的进度仍停在 00:00。原生 3D Lab 在 Chrome 上通过 GLES 1.1、2.0 纹理和深度读回、触摸旋转、退出和重开。QEMU 的 GLES 2.0 和独立 Mesa 固定管线给出相同的六个参考像素。[联网](../symbian-n8-belle-reference.md#s6-虚拟-sim-和原厂浏览器) · [3D](../symbian-n8-belle-reference.md#s6-原生-3d-lab) · [音频](../symbian-n8-belle-reference.md#s6-客体音频)

S7 的本地静态发布包包含 N8 固件组装组件与 ScreenPlay 运行库。N8 与 5800 均已在发布目录完成建机、原厂安装和跨会话读回。5800 的旧库与快照也已恢复。三轮 N8 配置盘冷启到主屏的中位数为 68.492 秒，菜单接受触摸并打开 Settings 的中位数为 71.142 秒。[S7 发布构建](../symbian-n8-belle-reference.md#s7-发布构建与兼容性) · [N8 性能](../symbian-n8-belle-performance.md) · [5800 回归](../symbian-5800-release-regression.md)

## 固件与 QEMU 对照环境

固定 qembian 提交 `a89bc13385d27e965b2e8e2e38224c916c258944`，其 `sources.lock` 的 SHA-256 为 `93849628aadbc3f974e50c8c5462f6d2283c8605b5cdc3ba19a0a5ba56770d25`。上游机型目录为 `models/nokia-n8-rm596/`，裸机型名默认选择首发固件。构建和创建实例时均指定 Belle 配置 `nokia-n8-rm596-v111`。[机型配置][model] · [Belle 固件配置][firmware] · [构建说明][upstream]

| 原厂输入 | 原厂文件名 | 原包 SHA-256 |
| --- | --- | --- |
| CORE，含 ROFS1 | `RM-596_111.040.1511_79u_prd.core.fpsx` | `beb56bfd9ce71f58eccd21377789061fd6b78a14404fe02ac2a78c94f0b9700f` |
| ROFS2 语言包 | `RM-596_111.040.1511_04.01_Russian_79u_prd.rofs2.fpsx` | `e55320d461c17aaa48d443d019bcc644a8df68114cf74435b72f2ba55ec8491e` |
| ROFS3 客户定制包 | `RM-596_111.040.1511_C00.01_79u_prd.rofs3.fpsx` | `0592dad6e39fcf58a627fdb26f9db964bbfa6f5cf7159265a15c0bdedf20bf0a` |

S0 选择产品代码 `0598998`。本地提取的 CORE、ROFS2 和 ROFS3 与该产品的原厂 VPL、存档摘要以及上游指定的语言和客户变体相符。CORE 的 SHA-256 也与 qembian 公开的值一致。上表是原始 FPSX 容器的摘要，解包后的分区和生成的镜像另在 S0 记录。原厂归档另含 `RM-596_111.040.1511_U01.01_79u.uda.fpsx` 供工厂盘对照，基线使用空白用户盘。正式导入核对摘要和固件内 `Resource/versions/sw.txt` 的机型及版本。用户在本地提供固件和构建所需 SDK。仓库保存配方、来源、许可记录及可分发组件，浏览器从原包组装含原厂内容的镜像。[原厂固件存档](https://archive.org/details/rm-596-firmware) · [qembian 固件摘要][flash] · [版本识别规则][firmware]

按固定提交准备工具链、内核与 N8 图形组件。编译客体 EGL/OpenVG/GLES 转发库时，将 `S3SDK` 指向 Nokia Symbian^3 SDK 1.0 的 `epoc32` 目录。实际采用 x86-64 构建镜像、ARM64 验证 QEMU，构建选项、首次空白盘引导和后续冷启动的命令以 S0 实测记录为准。[N8 构建与运行步骤](../symbian-n8-belle-reference.md) · [N8 图形库构建脚本][khr-build]

## 机器设计与仓库落点

| 层 | N8 的约定及 v86 改动 |
| --- | --- |
| 固件选择 | 共用 `machine_type: "symbian-syborg"`。让导入器、启动器、Worker 和控制台按清单中的机型及固件版本选同一份配置。S1 导入器分别核验 RM-356 与 RM-596 的固件版本、构建摘要和设备树。旧 5800 清单、库记录及快照必须可读。[现有配置](../../src/symbian/syborg_profile.js) · [导入校验](../../src/symbian/syborg_import.js) |
| CPU 与内核 | ARM32 解释器和 JIT 已支持单核 `arm1176`（ARMv6K）配置。客体采用 `syborgfx`、flexible 内存模型和 Belle 的 `sym101` 内核 ABI。核对 CP15 线程寄存器、MMU、VFP、异常返回，以及进程初始化、TLS、嵌套 DLL 装载和互斥量调用。[ARM32 实现](../../src/rust/aarch64/) · [Belle ABI 说明][abi] |
| 引导与地址 | 上游 N8 配置给虚拟板 300 MiB RAM，覆盖 256 MiB 真机 RAM 和展开的镜像，ROFS 窗口为 256 MiB。Belle 的原厂用户模块从 `0x8044FBD0` 起，内核按上游配方放在原厂用户模块之后。以实测装载图生成启动存根和设备树交接参数，消除板级代码对 5800 DTB 偏移、RAM 中点和 ROM 布局的固定假设。[Syborg 板](../../src/symbian/syborg_board.js) · [N8 板级参数][model] · [Belle 地址配置][firmware] |
| 存储 | 上游配置为 `Z:` 合并三层 ROFS，`D:` 为临时 RAM 盘，`C:` 为 256 MiB NVMemory，第二块 NVMemory 提供 `E:`（上游为 8 GiB 稀疏镜像）。每台 VM 独享可写卷。先核对浏览器块寻址、稀疏分配和 OPFS 写回，再定默认容量。发送 SIS 或媒体文件须保留已有 `E:` 内容，尤其是装在该盘的应用。[虚拟盘配置][model] · [现有文件递送](../../src/app/ui/symbian_transfer.js) |
| 显示与输入 | 原生竖屏 360×640。用 N8 键表提供菜单、锁键、音量、电源和两段式相机键。首轮验证单指点击、拖动和滑动。旋转时联动客体方向、画面和坐标换算，失焦与取消时释放输入。按键扫描码和应用响应分别取证。[N8 键表][keys] · [现有控制台](../../src/app/ui/syborg_controls.js) |
| 音频和网络 | 复用已有 Syborg 音频输出、虚拟 SIM 与 Wisp IPv4 通道。Belle 有自己的音频控制号映射和 SIM 通知时序。无 SIM 时在启动服务订阅后送达移除通知，有 SIM 时分别核对启动服务、电话服务和分组数据的应答。[Belle 固件覆盖项][firmware] · [离线启动记录][offline] |

### 浏览器启动调用约定 `new V86(...)`

下面是 N8 适配完成后的离线冷启动示例。页面从站点根目录加载发布构建，先载入 `./build/glbridge/libv86-webgpu.js`，并准备含 `<canvas>` 的 `#screen` 容器。假设 S1 导入器已将校验过的只读产物放在 `./firmware/n8-belle/`，并已在本站的 OPFS 中为实例 `n8-01` 创建两块可写盘。[现有发布版构造入口](../../src/app/vm_config.js) · [Syborg API 类型声明](../../v86.d.ts)

```js
import { V86 } from "./build/libv86.mjs";

const vm = new V86({
    machine_type: "symbian-syborg",
    cpu_type: "arm32",
    cpu_profile: "arm1176",
    cpu_cores: 1,
    memory_size: 300 * 1024 * 1024,
    cpu_worker: true,
    cpu_worker_url: "./build/cpu-worker.js",
    wasm_path: "./build/v86-arm64.wasm",
    screen: { container: document.getElementById("screen") },
    graphics_adapter: "none",
    net_device: { type: "none" },
    autostart: false,
    symbian: {
        manifest: { url: "./firmware/n8-belle/manifest.json" },
        rom: { url: "./firmware/n8-belle/ROM.img" },
        rofs: { url: "./firmware/n8-belle/ROM.rofs" },
        devicetree: { url: "./firmware/n8-belle/syborg.dtb" },
        nvmemory: { url: "opfs:v86/disks/n8-01-c.img", disk_option: "read_write" },
        nvmemory2: { url: "opfs:v86/disks/n8-01-e.img", disk_option: "read_write" },
        install_bridge: true,
        webgpu: true,
        network: false,
    },
});

vm.add_listener("emulator-loaded", () => vm.run());
```

- **机型选择。** `symbian.manifest` 标识 RM-596 和固件 `111.040.1511`。启动器据此选择 `sym101`、板级参数与镜像布局，在首次取指前核对显式传入的 CPU、RAM 和四件只读产物的身份。文件夹导入也可用 `{ buffer: arrayBuffer }` 传入各只读文件。S2 支持显式传入 `cpu_profile: "arm1176"`，也支持从 N8 清单选择该值。ARM32 和 ARM64 执行器共用示例中的 WASM 构建。[Syborg 启动流程](../../src/browser/starter.js)
- **持久盘。** 首次建机从已验证的种子初始化 `nvmemory`（`C:`），并为 `nvmemory2`（`E:`）准备 N8 数据盘。重开同一实例时传回原有的两个 URL，新建第二台 N8 时分配新的实例路径。只读固件可由多台 VM 共享。
- **图形与网络。** `symbian.webgpu` 选择 Syborg 的图形通道，合成结果显示在 `screen.container`。S6 测试虚拟 SIM 时将 `symbian.network` 设为 `true`，并在构造参数顶层传入 `network_relay_url`；HTTPS 页面使用 `wisps://` 中继。
- **就绪时机。** `emulator-loaded` 表示模拟器已完成初始化。示例在该事件中调用 `run()` 开始执行客体。S3 另以原厂主屏已出图且能响应菜单键作为 Belle 就绪条件。
- **递送文件。** 在 Belle 已开机且 `install_bridge: true` 时，调用 `await vm.symbian_send_file(file, signal)`，返回值是客体文件路径。SIS/SISX 进入 `E:\INSTALL`，其他文件进入 `E:\Transfer`。对安装包再调用 `await vm.symbian_install_package(file.name)`，返回 0 表示原厂安装器已受理打开请求。用户在手机界面确认安装位置及权限。

### ScreenPlay 桌面合成

5800 通过 framebuffer 显示软件桌面，另有一条供 GLES 应用使用的 WebGPU 通道。N8 的原厂窗口服务器和 ALF 渲染服务在进入 Belle 桌面时就会使用 EGL、OpenVG 和 ScreenPlay 合成。因此先让窗口服务器能提交并显示多层画面，再验收可操作主屏。[现有 GLES 传输](../../src/gles/syborg_transport.js) · [N8 合成接口研究][composition]

1. 对照固定版本的客体 `libEGL`、`libOpenVG`、GLES 转发库及 `gcebe` 合成后端，记录主屏首帧实际使用的命令、像素格式和同步顺序。保留固件中窗口服务器、Qt、ALF 的原有调用关系。对进入 v86 的请求核对缓冲区边界、进程归属和各自持有的图形资源。[上游 EGL/OpenVG 设计][vglink] · [Syborg 图形协议][protocol]
2. 将已支持的 GLES 调用接到共用执行器，为 OpenVG 路径、图像和遮罩以及 GCE 图层提交实现缺失操作。由 DisplayHub 呈现最终合成画面。用两层已知像素的测试覆盖预乘 alpha、图层顺序、裁剪、旋转、缓冲交换和完成通知，再对照 Belle 的时钟组件、菜单和半透明通知面板。[v86 图形设备](../../src/symbian/syborg_graphics.js) · [共用 GLES 设计](gles-proxy-plan.md)
3. 记录 WebGPU 可用、不可用及运行中设备丢失三种结果。只有实际跑通桌面和输入的后端才列为可用模式。若首版依赖 WebGPU，在开机前报告所缺能力；运行中丢失设备时保留持久盘，验证重新开机可恢复使用。

## 阶段与验收

各阶段使用固定的固件、构建版本和测试输入。QEMU 与 v86 分别从同一盘种子的独立副本启动，记录 ROM、ROFS、DTB、种子的摘要和运行设置。每个阶段保留能重现结论的命令和观测结果。

| 阶段 | 实施内容 | 通过条件 |
| --- | --- | --- |
| S0　复现 Belle 基线 | 在 QEMU 重建两次混合 XIP 和 ROFS，记录引导寄存器、地址图、串口、盘符、桌面截图，以及关键服务的启动顺序。用新实例走完首次向导，打开设置，保存一条笔记。 | 两次构建的只读产物可逐项核对。从同一可写盘关机再启动，能读回笔记、下拉通知面板并回到桌面。输出后续 v86 使用的同一套镜像和种子。 |
| S1　固件识别与建机 | 扩展 FPSX 解析、镜像组合、清单验证和组件选择。支持原包导入和 S0 预构建产物，按 Belle 配方保留用户模块地址、合并 ROFS 并应用版本专用替代驱动。 | 原包本地组装与参考构建的只读产物一致。能定位缺分区、错语言包、混入 5800 文件或地址重叠；取消、失败后重试可成功，已有 VM 与磁盘内容完整。 |
| S2　ARM1176 与 Syborg 引导 | 先用小型 ARM/Thumb 客体覆盖线程寄存器、地址空间切换、缺页异常、IRQ 和定时器，再用 S0 镜像运行 EKA2、文件服务器和进程装载。 | 解释器与 JIT 都能挂载系统卷并启动窗口服务器进程。记录两个后端的启动检查点。若偏离 QEMU，以首个不同的 PC、异常寄存器、MMIO 或内核请求定位。 |
| S3　图形与原厂主屏 | 接通 EGL/OpenVG、Surface Manager、GCE 和 DisplayHub。先验证合成测试，再从空白用户盘启动发布版浏览器的 CPU Worker，完成 Belle 向导。 | 实际触摸切换主屏、下拉并收回通知面板、用菜单键打开设置后返回。时钟与组件能更新，覆盖层关闭后可见下层内容，串口与画面同时确认窗口服务器持续运行。 |
| S4　原生应用与数据 | 核对现有 v86 Notes 的 UID、依赖、签名有效期和 Belle 导入序号。可兼容时复用两个包，需适配时用同一份源码构建 Belle 版本。通过用户可访问的卷递送，用客体安装器操作。 | 安装 1.0 → 菜单启动并保存笔记 → 关机、刷新、重开后读回 → 升级 2.0 后保留数据 → 卸载。另测取消安装和再次递送文件，核对原生安装记录与已有卷内容。[Notes 实现](../../tools/symbian/notes/) |
| S5　浏览器入口与恢复 | 在新建向导提供 **Symbian → Belle Refresh → Nokia N8（RM-596）**。向导与程序化启动共用清单解析、机型选择及校验。快照记录设备布局、固件指纹、介质身份和图形模式，挂起时处理在途帧和磁盘写回。 | 通过发布版向导导入并走完 S3–S4。分别验证刷新后冷启动、从活动桌面挂起恢复、两台 N8 盘隔离和错固件快照的拒绝路径。恢复后触摸和桌面合成都能继续使用。[现有浏览器验收入口](../../tests/app/syborg_test.html) |
| S6　音频、联网与 3D | 用固定音频样本验证播放、暂停和恢复。开启虚拟 SIM，以客体浏览器访问可控 HTTP 页面。分别运行有源码的 GLES 1.1 和 2.0 探针，然后从原生安装器安装一款已在同固件 QEMU 上验证的原生 3D 应用。 | 浏览器有实际音频输出，客体页面显示本次请求的标记，断网后可回到离线桌面。图形探针的纹理、深度与参考像素一致或有可复现的误差记录。3D 应用能操作、退出和重开，退出后桌面继续合成。 |
| S7　发布构建与 5800 回归 | 从最终发布目录新建 N8 与 5800，各走一次导入、冷启动、安装、持久化和图形流程。对升级前保存的 5800 VM 与快照执行加载与恢复。 | 两机型均识别各自固件、盘、CPU 和键表，5800 原有软件桌面和 WebGPU 用例通过。N8 记录首次向导及已设置盘的启动耗时、菜单首次可操作时间、桌面切换与 3D 场景帧间隔中位数和 P95，附浏览器、GPU、样本、运行次数和已知限制。 |

首个可交互里程碑是 **S3 的 Belle 原厂主屏**。S4 和 S5 完成后，用户才能从常规入口创建一台 N8、安装应用并跨会话继续使用。后续兼容性结论按固件、应用版本和浏览器后端记录。

[upstream]: https://github.com/emgfc/qembian/blob/a89bc13385d27e965b2e8e2e38224c916c258944/README.md#building
[flash]: https://github.com/emgfc/qembian/blob/a89bc13385d27e965b2e8e2e38224c916c258944/README.md#firmware
[matrix]: https://github.com/emgfc/qembian/blob/a89bc13385d27e965b2e8e2e38224c916c258944/docs/device-matrix.md#25-per-phone-and-feature-notes-the-readmes-status-text-until-2026-11-22
[model]: https://github.com/emgfc/qembian/blob/a89bc13385d27e965b2e8e2e38224c916c258944/models/nokia-n8-rm596/model.toml
[firmware]: https://github.com/emgfc/qembian/blob/a89bc13385d27e965b2e8e2e38224c916c258944/models/nokia-n8-rm596/firmware/111.040.1511/firmware.toml
[abi]: https://github.com/emgfc/qembian/blob/a89bc13385d27e965b2e8e2e38224c916c258944/personalities/sym101/README.md
[keys]: https://github.com/emgfc/qembian/blob/a89bc13385d27e965b2e8e2e38224c916c258944/models/nokia-n8-rm596/keymap.toml
[offline]: https://github.com/emgfc/qembian/blob/a89bc13385d27e965b2e8e2e38224c916c258944/docs/devices/nokia-n8-rm596/belle-emergency-only.md
[composition]: https://github.com/emgfc/qembian/blob/a89bc13385d27e965b2e8e2e38224c916c258944/docs/devices/nokia-n8-rm596/composition.md
[vglink]: https://github.com/emgfc/qembian/blob/a89bc13385d27e965b2e8e2e38224c916c258944/docs/devices/nokia-n8-rm596/egl-vg-host-v2.md
[protocol]: https://github.com/emgfc/qembian/blob/a89bc13385d27e965b2e8e2e38224c916c258944/src/qemu-syborg/hw/arm/syborg_gl_proto.h
[khr-build]: https://github.com/emgfc/qembian/blob/a89bc13385d27e965b2e8e2e38224c916c258944/src/khr/build.sh
