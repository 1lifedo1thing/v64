# iPhone 4s（A5）与 iOS 9 实施计划

下一条 iOS 主线选 iPhone 4s（`iPhone4,1`，N94AP）。目标是在浏览器中从持久磁盘冷启动 iOS 9，到达可触控的 SpringBoard，安装本地 32 位应用，并在完全关机后读回应用存档。先在同一块 A5 虚拟板上启动 iOS 6.1.3，用它定位从 A4 换到 A5 带来的问题。同期可独立推进 [iPhone 5s 的 ARM64 启动验证](iphone5s-plan.md)。

截至 2026-11-29，N94 的 S0–S5 已按记录范围验收：13G37 原生解锁、ES1/ES2、Dock 白字、公共应用自动 3G 联网，以及两版系统的 parallel 安装与角色／关卡入口检查点冷启动读回均通过；关卡内战斗星标不计为持久化通过。S6 已完成最终构建的两版系统 parallel/cooperative、N90 回归、系统／游戏／内存矩阵和三轮正式冷启动。用户接受 iOS 6 的 71.76 秒中位数；iOS 9 本次中位数为 200.40 秒，旧组为 209.72 秒，但波动较大，桌面手势窗口仍仅 3.49 fps，尚未证明 FPS 改善。发布使用 parallel，cooperative 只作诊断对照。三个支持固件的公开 keys 已内置，向导取消上传步骤。下文保留历史诊断过程，最终数据见末尾验收记录。[现有 iOS 使用说明](../ios.md) · [iPhone 4 验收记录](iphone4-plan.md)

## 固件与机器配置

| 用途 | 型号、板与系统 | 用它回答的问题 |
| --- | --- | --- |
| 现有回归基线 | iPhone 4，`iPhone3,1` / N90AP，6.1.3（10B329） | 共用代码改动后，旧机器能否加载既有配置、启动和运行应用？ |
| A5 对照 | iPhone 4s，`iPhone4,1` / N94AP，6.1.3（10B329） | 在相近的系统版本上，A5 能否启动双核、挂载卷并运行用户程序？ |
| 首个交付版本 | iPhone 4s，`iPhone4,1` / N94AP，9.3.6（13G37） | 同一块板能否运行 iOS 9 的原生桌面、安装服务和 32 位游戏？ |

N90 和 N94 的 6.1.3 共用 build 号。导入器须同时匹配产品型号、板号和 build，并核对该 BuildIdentity 的组件。计划为 N94 增加 A5（S5L8940）机器、双 Cortex-A9 应用核心、512 MiB RAM 和 640 × 960 显示。地址窗口、中断号、启动参数和驱动接口随板型或 build 记录。用户在本机导入 IPSW，由 v86 装载内核并直接把控制权交给 XNU，随后由客体驱动访问模拟设备。

## S0　从导入器到虚拟机选中同一个配置

1. 从两份 N94 IPSW 的 BuildManifest 和设备树生成清单，记录板号、组件路径、文件摘要、内核架构、根卷格式，以及图形库 UUID。列明每份固件所需的本地输入。若某个组件暂时无法读取，报告组件和阶段，保留其余可核对的清单。
2. 将现有 N90 专用的匹配逻辑改为按配置选择导入、启动、存储及客体适配库。贯通底层选项、VM 管理器新建向导、配置保存与重新打开。没有新增字段的既有 N90 配置继续按原型号解释。[固件目录](../../src/ios/catalog.js) · [镜像组装](../../src/ios/assemble.js) · [机器选项](../../src/machine_options.js) · [VM 配置](../../src/app/vm_config.js)

**通过条件**

两份 4s 本地固件各自产生对应组件清单。用同为 10B329 的 N90 设备树替换 N94 设备树时，导入器在写盘前报出不匹配的板号。合成固件可覆盖选择逻辑，原版固件与生成卷保留在本地。

两份原版 IPSW 均通过 SHA-1 核对，解出的设备树均为 N94AP，BuildIdentity 均选用擦除安装项。

| iOS build | 设备树节点数 | 内核 | 系统卷格式及字节数 | 共享缓存内 OpenGLES UUID |
| --- | ---: | --- | --- | --- |
| 10B329 | 101 | ARM32，Darwin 13.0.0 | HFSX，1,279,774,720 | `f2ede6b206f336de82cc38619692e762` |
| 13G37 | 102 | ARM32，Darwin 15.6.0 | HFSX，2,113,421,312 | `7ce3ef00504a3af8ad9935aaa4ce9221` |

用 `node tools/ios/ipsw.mjs manifest <ipsw>` 在本机生成含组件路径及 SHA-256 的清单。用 `node tools/ios/ipsw.mjs prepare <ipsw> <boot-media.img>` 保存供 N94 使用的引导素材和原始系统卷。N94 虚拟机按型号与 build 保存这份介质，控制台会显示 A5 的引导能力尚在开发。N90 继续使用既有 NAND 格式。

### VM 管理器与控制台 UI

现在向导的 IPSW 名称和密钥提示取自 `N90_RESTORE`，虚拟机列表和设置页直接写着 iPhone 4，控制台则用 `machine_type === "s5l8930"` 决定部分操作。S0 先把这几处接到同一份型号与 build 配置。运行时再从当前 VM 读取屏幕、图形桥与安装服务的就绪状态。这套 UI 也供 5s 使用。[新建向导](../../src/app/ui/wizard.js) · [虚拟机列表](../../src/app/ui/library.js) · [配置摘要](../../src/app/ui/describe.js) · [控制台](../../src/app/ui/console.js)

| 用户操作 | 界面改动与交付时点 |
| --- | --- |
| 新建并导入（S0） | 在 iPhone 来源下选 4s，也可拖入 IPSW 后由清单识别。摘要显示型号、iOS 版本、build、所需组件和预计磁盘空间。区分 6.1.3 平台验证版与 9.3.6 目标版。按所选固件显示本地输入和校验进度。错板、空间不足或取消时，允许在原步骤更换文件或重试，清理本轮的临时盘。 |
| 查找和配置机器（S0–S3） | 列表、详情、设置及重开后的控制台都从保存的配置显示 iPhone 4s、实际版本和 build。设置页显示 A5、双核、512 MiB 和本机持久盘。保存方向和图形偏好。已有 N90 虚拟机按原配置重开，仍能选中自己的盘和桥接库。[机器设置](../../src/app/ui/settings.js) · [导入与磁盘生命周期](../../src/app/ios_import.js) |
| 操作屏幕（S4） | 按 640 × 960 的客体像素比例布置控制台，复用 Home、锁屏、旋转和多点触控。缩放与旋转共用同一坐标变换。无 WebGPU 或图形桥未就绪时，说明当前可用的串口操作。仅对已接入的设备显示音量等控件。 |
| 安装与重新启动（S5） | “安装 IPA”先显示当前机型、最低系统版本和选中切片。原生安装服务就绪后开放安装，提交到持久盘后再显示成功。仅含 ARM64 的包在传输前给出原因。控制台可原生关机，再从虚拟机列表启动同一实例。[安装对话框](../../src/app/ui/ios_install.js) |

**浏览器验收**　用合成清单走一遍错板、取消、重试和保存配置，再并排创建 N90 与 N94 验证列表标签和持久盘归属。用本地 13G37 从正式向导导入，竖屏和横屏各点击四角及同一个桌面图标，在窄窗口和高 DPI 下核对触点。最后安装样例、原生关机、刷新页面并重开，检查设置和存档。在关闭 WebGPU 的浏览器再走一次串口诊断入口。[现有向导测试](../../tests/app/wizard_test.html) · [控制台测试](../../tests/app/console_test.html) · [安装 UI 测试](../../tests/app/ios_install_test.html)

## S1　拆开 I/O 协处理器，再接第二个应用核心

当前 N90 的 `a32_iop_select()` 把槽位 1 借给 I/O 协处理器（IOP），并要求 Cortex-A8、单应用核和非并行模式。直接把应用核数改成 2 会和这个槽位冲突。唤醒逻辑也会访问槽位 1。[Rust 调度与等待状态](../../src/rust/aarch64/smp.rs) · [IOP 设备](../../src/apple/iop.js)

- 将应用核 AP0、AP1 的状态与辅助处理器上下文分开管理。覆盖寄存器、复位、时间片、等待与唤醒、待处理中断和快照。为旧 N90 快照映射原有的 IOP 状态。N94 需要哪些辅助设备，由该板的设备树和访问记录决定。
- 增加 Cortex-A9 profile，核对 XNU 读取的 CPU 身份、CP15、MMU、异常和原子访存。按 N94 的行为实现 AP1 释放、核间中断、定时器和休眠唤醒。首轮用协作调度，取得固定的执行顺序后再测每核 Worker。[ARM32 执行器](../arm32.md) · [多核执行方式](../multicore.md)

**通过条件**

双核小程序能在 AP1 被释放后交换内存数据和中断，两核分别睡眠、唤醒。记录各核计数和寄存器哨兵值，跨复位及快照恢复检查状态归属。N90 的 IOP 用例及旧快照仍能完成一次设备请求。[已有 IOP 同步测试](../../tests/ios/iop-sync.mjs)

原版 N94 设备树列出两枚 Cortex-A9、AIC `0x3F200000`、PMGR `0x3F100000` 及两组 IPI。`make ios-a5-smp-test` 用 A5 的 PMGR 顺序释放 AP1，核对两核的 MPIDR、互发 IPI、AP0 定时器唤醒、AP1 从深度休眠经复位页重启，以及复位、快照前后的寄存器和定时器归属。SMP 寄存器行为参考同系列实机记录。[A5 实机 SMP 记录](https://github.com/rzxvx/Project-Cascadia/blob/main/devices/a5/docs/research/p105-smp-bringup.md) · [S5L8940 K93 实机记录](https://github.com/rzxvx/Project-Cascadia/blob/main/devices/a5/docs/k93-bringup.md)

N90 原版固件的 IOP 同步和休眠测试通过。将修改前的 Wasm 中处于 WFI 的 IOP 状态恢复到新核心后，VIC 中断唤醒了同一个请求，独立寄存器保存区读回预期值。

## S2　在 A5 上启动 iOS 6.1.3

从 N94 设备树建立 RAM、MMIO、串口、中断控制器、定时器及电源管理映射。为 N94 生成 ARM32 内核入口、boot_args 和设备树交接数据。按驱动启动顺序接通存储控制器、DMA、中断完成和可写介质。复用 N90 的设备实现前，核对 N94 的寄存器语义、页几何和驱动返回值。[现有内核交接](../../src/apple/boot.js) · [N90 设备装配](../../src/apple/s5l8930.js)

**通过条件**

4s 的 10B329 串口输出 XNU 启动记录，内核识别并调度两个应用核，从模拟介质挂载系统卷，启动 `launchd`，由客体程序在数据卷写入并重开一个文件。保存板号、挂载信息和首次失败的 PC、设备地址或等待事件。到此即可切换到 iOS 9。

**当前实测**　原版 N94 10B329 内核通过 corecrypto 自检。AP0 向 PMGR 的 `0x3F101214` 和 `0x3F101220` 写入 `2` 后，AP1 执行原版内核，通过 `0x3FD01020` 和 `0x3FD01120` 完成缓存控制配置，两核进入调度。递减定时器在 N94 上走 FIQ。AIC 自中断通过 `0x3F202004` 返回 `0x40002`，由 XNU 写 `0x80000000` 确认。

原版 10B329 内置 IOP 固件通过 AIC 软件中断 3 接收 AP 门铃，并通过软件中断 2 通知 AP。DWI 启动后，`AppleIOPFMI` 完成两路 FMI 的芯片 ID、固件版本和设备参数交换。测试配置使用两颗空白的虚拟 PPN 芯片。原版 IOP 从两路控制器读取启动页，XNU 的分区探测报告 `no partition table found`。此时两个 AP 在 `0x80087150` 等待，IOP 在 `0x81c` 等待。实机的两路芯片位置为 FMI0:CE0 和 FMI1:CE8。[N94 实机串口记录](https://github.com/kurtbain250/DCSD-UART/blob/master/iOS%207.1%20-%206.1.3%20iPhone%204S%20Restore%20iBoot%20%2B%20iBEC%20UART)

在虚拟 PPN 的启动页提供一份测试分区表后，原版 `IOFlashPartitionScheme` 识别了 Filesystem 分区，`AppleSwissPPNFTL` 启动并通过 `FIL_Init`。首次空盘启动在 `WMR_Start` 查找类型为 `0xC101` 的特殊块并报告 `No signature found`。

原版格式化通过 PPN 页读、写、擦除和多页地址列表 DMA，完成 VFL 与 FTL 格式化并写入签名。冷启动重新打开稀疏盘后，串口报告 `VFL_Open [OK]` 和 `FTL_Open [OK]`。早期测试表将 Effaceable 区映射到含分区表的擦除块，首次初始化覆盖了 Grdn 副本。后续冷启动实测将 Effaceable 与 NVRAM 映射到单独的物理块。恢复 ramdisk 实测报告 `BSD root: md0` 与 `launchd[1] has started up`。

双核恢复环境打开了 `/dev/rdisk0`，通过原版 FTL 写入 LwVM 表和系统卷测试块。提前关闭 VM 后，冷启动在 `0x80C03167` 遇到 SFTL 上下文断言。改为让原版 XNU 关机后重开同一稀疏盘，串口通过 `FTL_Open [OK]`，LwVM 识别两个分区。整盘冷启动还揭示了部分页读的列地址问题。原版 IOP 用高 16 位指定列起点，低 16 位指定传输长度，两者都按 4096 B 数据与 16 B OOB 的交织布局计数。修正后，同一块已写好的整盘通过了原版 FTL 与 LwVM 探测。原版 10B329 以 `disk0s1s1` 挂载系统卷并运行该卷的 `launchd`，串口确认 PID 1。客体分别读取 `disk0s1s1` 和 `disk0s1s2` 的 HFSX 卷头。以同一恢复后介质启动诊断客体，用原版内核将 `disk0s1s2` 挂到 `/mnt2`，写入 `v86-s2-check`，执行 `fsync` 和 `close`，重开并逐字节核对负载。整盘写入使用 16 KiB 单次传输。1 MiB 写入触发了原版 IOP 的 `fmiss_ppn_write_multi` 页数限制。

本机用 `N94_PPN_PROBE=partition N94_PROGRESS=1 N94_IDLE_WAIT_MS=80000 node tests/ios/n94-boot.mjs build/iphone4s/10B329-boot.img` 复现双核、PPN 初始化和分区探测。设置 `N94_RAW_NAND` 指向本地稀疏盘。首次格式化同时设置 `N94_CREATE_NAND=1`、`N94_PPN_PROBE=format`、`N94_SLICES=380000` 和 `N94_IDLE_WAIT_MS=480000`。`N94_CREATE_NAND` 只创建新文件。冷启动复用同一路径，并使用 `N94_EXPECT_SERIAL='FTL_Open    [OK]'` 验证原版驱动重新打开介质。可选第二个参数 `build/iphone4s/n94-10B329/restore.dmg` 用于恢复 ramdisk 诊断。

生成安装用恢复 ramdisk 时，用 `sh tools/ios/guest/build-shell.sh build/iphone4s/native-restore-shell --n94-restore` 构建客体程序，再用 `node tools/ios/recovery-ramdisk.mjs build/iphone4s/n94-10B329/restore.dmg build/iphone4s/native-restore-shell/recovery-shell build/iphone4s/n94-restore.dmg` 生成本地测试副本。对已格式化的稀疏盘，以该 ramdisk 作为第二个参数启动，并设置 `N94_RESTORE=volumes`、`N94_SLICES=2000000` 与 `N94_IDLE_WAIT_MS=1200000`。测试等待原版内核关机，随后卸下 ramdisk，用同一盘冷启动并设置 `N94_EXPECT_SERIAL='launchd[1] has started up'`。以 `--n94-data` 构建的恢复程序可挂载 Data 卷并检查文件往返，验收标记为 `N94 Data volume write, fsync, close and reopen passed`。

## S3　在同一块板上运行 iOS 9 用户空间

使用 13G37 的内核、设备树和卷内容冷启动。对照 S2 的同一组检查点，定位内核交接、存储驱动、系统卷与数据卷挂载、数据保护初始化和系统服务启动之间的第一处分歧。以该 build 的卷布局验证现有 HFS 系列工具，按服务日志定位首次设置与离线桌面的依赖。

**通过条件**

`launchd` 和桌面所需服务持续运行，客体能创建、同步、重开数据文件。原生关机、销毁 VM 内存，使用同一持久盘再次引导，核对文件摘要和卷挂载结果。

原版 13G37 已在双核 N94 启动。直接引导清除设备树中的 iBoot 占位标记，填入启动随机种子和模拟内存电压状态。A5 CDMA 支持内核启动使用的 256 位硬件密钥槽。原版 IOP 驱动两路 FMI，VFL 与 FTL 均报告 `Open [OK]`。原版恢复卷和从持久 NAND 启动的系统卷均成功运行 PID 1 `launchd`。

用 N94 的 10B329 诊断恢复卷将 13G37 系统卷和数据卷经原生 FTL 写入已格式化的稀疏盘。设置 `N94_RESTORE=volumes`、`N94_RESTORE_BUILD=13G37` 和 `N94_RESTORE_MEDIA=<13G37 引导介质>`。系统卷的 `fstab` 使用 LwVM 子分区。原版系统冷启动将 `disk0s1s1` 只读挂在 `/`，将 `disk0s1s2` 可写挂在 `/private/var`。

S3 使用 13G37 自带的无 Effaceable 存储模式。在恢复写入和日常启动时都设置 `N94_NO_EFFACEABLE=1`，使数据卷的表示和设备树一致。分别用虚拟 N94 的 128 位 UID 派生钥匙包，以及用 `--n94-ios9-keybag` 从恢复环境调用原版 MobileKeyBag 创建钥匙包。两种方式均在持久盘冷启动后得到 `System Keybag loaded`。设置 `N94_EXPECT_PROCESSES=launchd,configd,lockdownd,mediaserverd` 验证这些服务保持原 PID 至少两秒客体时间。结束时的进程表也同时含有 `backboardd` 和 `SpringBoard`。这轮的数据卷保留原版挂载选项，文件保护类别和桌面操作另行验收。

以 `--n94-ios9-write` 和 `--n94-ios9-read` 分别构建诊断程序，使用 `tools/ios/recovery-ramdisk.mjs` 装入 13G37 恢复卷的私有副本。用 `N94_BUILD=13G37`、`N94_RAW_NAND=<同一稀疏盘>`、`N94_DIAGNOSTIC=<对应的签名诊断程序>`、`N94_EXPECT_SHUTDOWN=1`、`N94_IDLE_WAIT_MS=220000` 和 `N94_SLICES=90000` 运行 `tests/ios/n94-boot.mjs`。写入和冷启动只读检查均得到 FNV-1a `6a9d0742`，两次均到达原版内核的关机停驻点。诊断只给本地程序加入原生信任记录，保留其他程序的签名校验。

## S4　接入 iOS 9 图形与输入

4s 的 SGX543 支持 GLES 1.1 和 2.0，可以沿用宿主 GLES/WebGPU 后端。现有客体驱动会匹配 10B329 OpenGLES UUID，生成器也检查 ARMv7 缓存和 Thumb 入口。为 13G37 单独核对 EAGL/GLI 分派表、上下文布局、TLS 与 ARM/Thumb 调用约定，按固件清单选择桥接库。[Apple 图形硬件表](https://developer.apple.com/library/archive/documentation/OpenGLES/Conceptual/OpenGLESHardwarePlatformGuide_iOS/OpenGLESPlatforms/OpenGLESPlatforms.html) · [客体上下文](../../tools/ios/guest/gli-context.c) · [分派表生成器](../../tools/ios/gl-dispatch.mjs)

**通过条件**

ES 1.1 和 2.0 探针分别创建上下文、绘制已知图案并读回预期像素。让应用提交 IOSurface，由系统合成器消费，核对交换顺序、同步和销毁后的资源释放。最后从锁屏触控解锁，在 SpringBoard 翻页、打开设置、切回桌面，完成熄屏与唤醒。保留输入事件及操作前后的客体画面。

使用本地离线准备后的 13G37 NAND，通过发布网页冷启动并完成锁屏解锁和主屏操作。客体可在飞行模式下完成验收。原生关机后从同一持久 NAND 再次冷启动，重复交互检查。Apple 在线激活和宿主本地客户端已移出 S4 验收范围。

2026-11-27 补充验收要求：除上述 GLES、IOSurface、触控和系统界面操作外，分别验证 iPhone 4s iOS 6.1.3 与 iOS 9.3.6 的 v86 3G 联网。保留客体界面与蜂窝接口、DNS、Wisp 和目标站点请求的同轮证据。

在启用模拟面板的 13G37 冷启动中，原版 `AppleMobileCLCD` 探测到 `0x3A100000`，系统加载了钥匙包，`backboardd` 和 `SpringBoard` 持续运行。本地 13G37 共享缓存的 OpenGLES UUID 已匹配，生成了 442 个原版 Thumb TLS 入口对应的分派槽。原版恢复内核下以 `N94_GLES_PROBE=transport` 运行 `--n94-ios9-gles` 探针，两种 API 均向测试后端提交缓冲并读回响应。恢复环境中的原生 EAGL 探针在映射 dyld 共享缓存时返回 `EINVAL`。通过持久盘正常启动的诊断轮次也未取得原生 EAGL 探针的通过标记。实际像素、IOSurface 合成和触控操作仍待验收。

复测使用重新写入 Data 卷并原生关机后的 NAND，从新入口冷启动并加载系统钥匙包，`SpringBoard` 和 `backboardd` 持续运行。`N94_PANEL_PROBE=1` 记录到 39,790 次 CLCD retrace、0 次交换、0 字节触控 SPI。恢复环境中的两路 GLES 传输复测通过。打开面板时填入恢复设备树缺失的两路 SPI1 时钟。随后加上实机 iBoot 识别的 Pinot 面板 ID `0xA6C20DC8`，在本地 API 测试里呈现了原版 13G37 的启动标志。[N94 实机面板记录](https://github.com/kurtbain250/DCSD-UART/blob/master/iOS%208.0%20to%207.1%20iPhone%204S%20Restore%20iBoot%20%2B%20iBEC%20UART)

A5 三路 I²C 使用 FIFO 寄存器，并按 N94 设备树给总线引脚提供空闲高电平。原版触控驱动用 CDMA channel 17 的环形描述符发送 SPI 数据，通道总长度为零，每个描述符记录自己的长度。修复模拟控制器对这类描述符的处理后，原版 13G37 完成了 128 字节距离感应校准、1,024 字节传感器校准和 59,980 字节的 `0x0098.bin` 触控固件上传，随后读取了触控设备报告。复测中 `SpringBoard` 和 `backboardd` 均运行，触控端点进入运行状态，记录到 61,856 字节 SPI 和 35,438 次 CLCD retrace，仍为 0 次画面交换。10B329 面板启动复测已越过 I²C 读中断超时并重新打开原生 FTL，尚未通过同轮的 `launchd` 检查。

本地探针向触控端点送入一次按下和抬起。原版 13G37 分别经 SPI 取走了两帧 52 字节的触控报告，队列清空。可用 `N94_TOUCH_PROBE=1` 单独检查两帧读回。显示仍须用解锁和实际画面变化验收。

原版 `AppleH4PCLCD` 用写一清零确认色彩控制器的中断状态。修复该寄存器后，原版驱动读回零状态并启用显示主中断。该轮记录到 30,602 次 retrace，未观察到合成器向 CLCD 命令队列提交交换。

13G37 的 `backboardd` 和 `SpringBoard` 在系统卷中是未压缩的 HFS 文件。系统卷工具现可原位更新普通数据 fork 并回读校验。用本地 13G37 共享缓存编译测试桥接库，把库和对应弱依赖写入私有 NAND 副本的系统卷，恢复后原生关机，再冷启动。两进程均报告加载桥接库、安装 GLI provider、查询到 640 × 960 显示大小并创建 EAGL 对象。该轮的 ES 2.0 生命周期检查失败，IOSurface 测试停在进入绘制之前。宿主收到 96 次桥接调用、0 个绘制批次，CLCD 仍无交换。另用恢复环境中的独立子进程启动 EAGL 探针，复现了 dyld 共享缓存的 `EINVAL`。

增加 ES 1.1 上下文生命周期和 OES framebuffer 像素探针后，串口调用记录确认两种 API 都到达宿主上下文创建和能力查询。进程内记录显示首次上下文绑定失败。13G37 原版 sharegroup 初始化通过 `pthread_once` 建立互斥量和额外的 TLS 键，`setCurrentContext:` 需要写入该键。13G37 provider 在替换 sharegroup 初始化前调用经固件 UUID 核对的原版一次性初始化。

接回线程初始化后，原版 `SpringBoard` 和 `backboardd` 均通过 ES 1.1 生命周期和 ES 2.0 生命周期及共享着色器检查。测试后端接收了 86 条渲染记录，其中包括 IOSurface 像素上传、绑定、读回和颜色缓冲销毁。该后端返回传输测试数据，ES 1.1 framebuffer 和 ES 2.0 IOSurface 的像素比对均未通过。原版系统仍成功读走按下和抬起两帧触控报告。该轮 CLCD 记录到 25,095 次 retrace、0 次画面交换。真实渲染和桌面操作仍未验收。

本机 Chrome 中，`GL_RENDERER_MANUAL=1 node tests/gles/chrome_renderer_test.mjs` 通过了宿主 WebGPU 绘制、像素读回和快照往返。原版 13G37 系统内探针可用 `N94_SYSTEM_GLES_DIR` 指向本地 13G37 `--check-host-draw` 产物。恢复私有测试盘时传入这个目录和 `N94_NO_EFFACEABLE=1`，用 10B329 本地诊断恢复环境重写 13G37 系统卷的受影响扇区及 Data 卷。关机后用同目录、`N94_NO_EFFACEABLE=1`、`N94_BUILD=13G37`、`N94_GLES_PROBE=system` 冷启动，并接入 `GL_RENDERER_MANUAL=1` 输出的本地 WebGPU 页面。测试分别报告 ES 1.1 framebuffer、ES 2.0 IOSurface 和着色器的原生读回结果。`N94_PANEL_PROBE=1` 同时检查 CLCD 交换，`N94_TOUCH_PROBE=1` 检查原版触控驱动读取的输入帧。

首次完整 WebGPU 冷启动中，原版 `backboardd` 的 ES 2.0 着色器三角形已绘制并读回预期颜色。到达该检查前，64 × 48 IOSurface 已通过 CPU 写入、共享上下文分区着色和再次更新后的像素检查。该轮宿主完成 16 个 WebGPU 批次和 16 次写回。原版触控驱动读走按下和抬起两帧，显示记录为 23,158 次 retrace、0 次交换。探针结束前尚无完整 ES 1.1 与 IOSurface 测试的通过记录。

延长复测后，原版 `backboardd` 的 ES 1.1 framebuffer、ES 2.0 IOSurface 和着色器三角形均返回 `step 0`。实际 WebGPU 完成 40 个批次及 40 次写回。CLCD 共 40,402 次 retrace、0 次交换，原版触控驱动读走了两帧模拟触控。剩余验收是系统合成器呈现、锁屏解锁及桌面操作。

13G37 设备树的 `clcd` 节点给面板命令 FIFO 分配了 CDMA 通道 43 和地址 `0x3A20103C`。设备测试覆盖描述符传输、通道完成中断及下次 retrace 生效的画面地址和交换标记。原版合成器还需在此路径上提交实际画面。

本地尝试通过 13G37 dyld 的进程内重绑定入口修改 QuartzCore 的 `IOMobileFramebufferSwapSetLayer` 引用。该入口返回后，共享缓存中的符号引用没有变化。该轮 GLES 像素仍通过，CLCD 记录了 37,877 次 retrace 和 0 次交换。

接入通道 43 后再次从私有 NAND 冷启动。原版 `backboardd` 的 ES 1.1 framebuffer、ES 2.0 IOSurface、着色器三角形及解除 FBO 绑定后直接读取 IOSurface 内存的检查均返回 `step 0`。WebGPU 完成 40 个批次和 40 次写回，记录中两个 64 × 48 颜色缓冲均已销毁。CLCD 在 35,704 次 retrace 中收到 0 字节画面命令，完成 0 次交换。随后原版 XNU 在 `syslogd` 线程报告 `Spinlock timeout 0x804120ec`。这一轮没有得到系统合成画面或触控解锁结果。

用 `cpus=1` 冷启动复测原版系统，单核仍持续进入显示色彩控制器例程，26 万次执行片段中没有交换。把 N94 面板的主中断接到设备树第一路 IRQ 43 后，双核原版系统接收了 417 次该中断，确认了 419 次 retrace，并经 CLCD 的 MMIO 命令完成第一次交换。带 WebGPU 适配器的复测也出现交换，原版触控驱动继续接收输入。探针读取整块客体 RAM 时，宿主曾在两个执行片段间暂停 700–887 ms。测试改用分段扫描，避免读取日志时长时间占用客体的执行机会。

原版 `backboardd` 和 `SpringBoard` 均能打开 `IOMobileFramebuffer`。尺寸探针观察到整数转换饱和值。13G37 的 `AppleH4PCLCD` 读取 `0x4060` 的起点和 `0x4070` 的终点，再相减计算面板宽高。N94 启动窗口据此填入 `(0, 0)` 和 `(640, 960)`。复测中 `backboardd` 原生查询已读回 640 × 960，四项 WebGPU 像素探针也通过。设置 `N94_PANEL_OUTPUT` 可保存第一次交换后的画面及首个彩色画面。设置 `N94_PANEL_COMMANDS=1` 可在该目录用 `command.json` 驱动原版 GPIO 和触控设备，并记录输入事件与截图。

合成器随后创建了两个 640 × 960 IOSurface，WebGPU 记录了对两者的绘制及分段读回。重放记录得到 Apple 启动标志和进度条。该轮共完成四次面板交换，原版 IOP 随后在 `fmiss_ppn_write_multi` 报页数超过准备缓冲区容量。检查先前生成的 PNG 后发现 Node 测试未请求刷新，保存的是透明空缓冲。截图前现向显示设备请求刷新。尝试在 13G37 QuartzCore 中接入已完成写回的 IOSurface 时，观察到 `backboardd` 重启，已回退该试验。`N94_TRACE_PANEL=1` 可记录实际面板交换时的窗口寄存器和背光状态。

修复截图时 Wasm 扩容造成的状态视图失效后，两次原版交换均记录到面板点亮及全亮背光，第一窗口地址为 `0x0`。命令记录显示，该窗口启用了 `0x4090` 的地址转换，并把物理页表地址 `0x9f87e000` 写入 `0x4098`。13G37 的 AppleH4PCLCD 给每个窗口配置独立页表，每个表覆盖 4 MiB、每项映射 4 KiB。设备测试覆盖窗口内非连续 RAM 页、跨 4 MiB 边界及两窗口的映射隔离。

接通窗口页表后，从另一块恢复后原生关机的 NAND 冷启动。原版第一笔交换将窗口地址 `0x0` 经窗口页表 `0x9f921000` 转换为物理 RAM `0x8ffcc000`。实际面板截图显示 640 × 960 的 Apple 启动标志，四项原生 WebGPU 回读仍通过。锁屏、触控解锁和桌面操作需继续验证。

第二笔原版交换读到物理 RAM `0x9fda8000`，面板显示启动进度条。面板 PNG 与先前用 WebGPU 重放系统合成器 IOSurface 记录所得的 PNG 的 SHA-256 完全相同。此前分别按 Home 和电源键，截图与初始启动标志逐字节一致。随后运行的原版 DataMigrator 在 AppleKeyStore 调用中得到 `0xE00002BC`。超过 11 分钟客体时间后，进度条截图仍逐字节相同，系统尚未进入锁屏。

启用原生 Effaceable 的对照盘无法从存储读取钥匙包的擦除信息，原版报告 `FATAL KEYBAG ERROR: kb_load`。原版 FTL 已占用测试盘上候选的物理块，诊断保留了现有页。在两块空白盘上分别调整 `fsys` 起始值和标志位，原版仍报告物理块偏移 `1`。13G37 的 AppleSwissPPNFTL 在该探测路径中直接设置这个值。

13G37 恢复环境在一块独立副本上用原版 `newfs_hfs -P` 格式化 Data，并用 `mount_hfs -o protect` 挂载成功。准备好的卷在生成钥匙包前不能创建普通测试文件。原版 `MKBKeyBagCreateSystem` 创建钥匙包并通知解锁后，文件能打开，`F_SETPROTECTIONCLASS` 设置 C 类成功，`F_GETPROTECTIONCLASS` 读回 `3`。随后原生复制系统的 Data 种子目录及本地初始化偏好，两轮均无复制错误，由 D1881 正常关机。

跨版本写入系统卷后冷启动，原版 FTL 报 `Non-zero validity counter Block 133: 24 UECC: 0`。采用 13G37 恢复环境对同版本卷写入后，复测越过该断言。用 `--n94-ios9-restore` 构建同版本恢复程序，`N94_RESTORE=system` 只更新原版系统卷受影响扇区，并给 Data 设置 `protect` 挂载选项。`--n94-ios9-format-data <13G37 boot-media.img>` 生成本地原生格式化和复制诊断，运行对象为测试盘副本。完成标记为 `N94 protected native Data seed copied`。

冷启动时，原版系统成功将新 Data 卷按 `journaled,protect` 挂载。纯原版和带图形桥的两轮都在加载该卷的系统钥匙包时报 `Could not create dictionary from stream` 和 `FATAL KEYBAG ERROR: kb_load`。此前已启动到进度条的测试仍使用 S3 数据卷。受保护卷还需通过同盘钥匙包冷启动，才可用来验收锁屏与安装。

原生生成的 `systembag.kb` 在恢复环境当场读回为 D 类，头部为 `bplist00`。关机后从同一盘重新进入恢复环境，只读挂载 Data，仍能打开该文件并读回 D 类。读出的 8 字节头部已不匹配。对应读取在 FMI0 数据通道上启用了 CDMA AES 上下文，配置为 `0x1a0500`。用该上下文及原版 DMA 描述符内的 IV 解密 4,096 字节后，原版恢复程序重新读到 `bplist00`。N94 CDMA 现根据该描述符执行 AES-CBC，设备回归覆盖已知向量、加密写入、解密读取和传输中快照恢复。

接入内联 AES 后，原版 13G37 从原生格式化的持久 Data 卷冷启动，再次报告 `System Keybag loaded`。确认该保护路径能通过钥匙包启动，后续仍须检查实际锁屏和桌面交互。

在受保护 Data 卷上重复原生 WebGPU 测试，ES 1.1 framebuffer、ES 2.0 IOSurface、着色器三角形和 framebuffer 写回四项均返回 `step 0`。原版触控驱动完成固件上传。纯原版和带图形桥的两轮都观察到 `backboardd` 更换 PID，带图形桥的一轮共确认 63,323 次 retrace 应答和 0 次面板交换。按 Home 和电源键后的截图均为黑屏，像素摘要一致。锁屏、解锁和桌面操作尚未通过。

独立对照盘的原版 `launchd` 记录了多个 `backboardd` 进程以 `SIGILL` 退出。恢复环境确认该对照盘缺少 `/private/var/tmp`、`/private/var/run` 和 `/private/var/root`。对完整复制的受保护卷复查，这三个目录均存在，`/private/var/root/Library/Logs` 仍缺失。该路径由 `containermanager` 在应用容器初始化时使用，恢复诊断现原生创建它。新盘从恢复环境原生关机后用同盘冷启动，已读回该目录和 D 类系统钥匙包的 `bplist00` 头部。完整 Data 卷上的 `backboardd` 重启仍需根据指令追踪定位。

完整 Data 卷冷启动的指令追踪在 `backboardd` 退出前多次捕获 `0xF5A26D82`。指令字节与 13G37 QuartzCore 共享缓存中的 `SUB.W SP, R2, #0x410` 匹配。Cortex-A9 现支持该栈指针赋值，并和现有 Cortex-A8 兼容行为共用解释执行与 JIT 的判断。两种执行模式均通过寄存器和标志位回归。仍须在修改后的发布构建中验证系统面板和触控。

13G37 的发布图形桥使用 `make ios-graphics-assets-n94-refresh IPHONE4S_DYLD_CACHE=<本地 armv7 共享缓存>` 构建。构建产物的分派表、源文件摘要和签名页均通过核验。`make ios-graphics-assets-n94` 将该版本复制到独立的构建目录，诊断探针仅由本地测试构建启用。

用修正 Thumb 栈指令的发布构建分别冷启动两个原生关机后的受保护 NAND 副本。原版和带 WebGPU 图形桥的两轮中，`backboardd` 均保持 PID 63，`SpringBoard` 保持 PID 48。WebGPU 轮次的四项原生像素检查均返回 `step 0`，诊断用的两个 64 × 48 颜色缓冲有对应的创建和销毁记录。两轮各观察到两次原版 640 × 960 CLCD 交换，分别显示 Apple 启动标志与启动进度条。带 WebGPU 的一轮完成了原版 SPI 触控固件上传。进度条出现后再次截图，按电源键前后图像 SHA-256 均为 `53ef58ad420c18a4b4dfe9f4382849ed2f5b90f940ced30612c387753d8c96d2`。独立副本的原版恢复环境成功挂载受保护 Data 卷，但持久 ASL 记录未返回迁移消息。锁屏、触控解锁、桌面交互和熄屏唤醒仍未完成验收。

原版 `AppleLIS331DLH` 拒绝恢复设备树中的全零灵敏度矩阵。N94 现复用 N90 的校准逻辑，仅在缺少数据或矩阵全零时填入单位增益。原版冷启动已读到三个对角值 `65536` 和全零偏移值，未再报缺少校准数据。设备树回归同时核对了用户提供的校准值被保留。

在独立受保护盘上用客体 ASL 检索启动日志。`containermanagerd` 将 `13G37` 保存为当前 build。`com.apple.datamigrator` 记录 stash token 加载失败，随后创建 640 × 960 原版进度窗口并估算通讯录迁移耗时。`backboardd` 已打开原版 HID 会话，在该次采样时报告没有注册的系统应用作为事件接收端。以上日志确认了启动停留的阶段，尚未定位迁移没有退出的原因。

用加上安装日志目录后的测试盘接入 WebGPU。`SpringBoard` 对 IOSurface、着色器三角形和 framebuffer 写回报告 `step 0`，`backboardd` 对四项原生像素探针报告 `step 0`，两次 CLCD 交换再次呈现启动标志和进度条。用 `N94_JIT=1` 按正式控制台相同的页编译阈值运行另一轮，也呈现了相同的两幅画面。初始化期间频繁采样到 `libcorecrypto` 的 ARM 大整数乘加代码，客体日志同期记录 `installd` 逐个创建系统应用和插件容器。

延长 JIT 对照轮后，原版崩溃报告记录 `backboardd` 在 `com.apple.CoreAnimation.IOMFB.primary` 线程执行 `0xF5A06D82` 时收到 `SIGILL`，随后 `backboardd` 与 `SpringBoard` 更换 PID。该指令是 `SUB.W SP, R0, #0x410`。13G37 QuartzCore 的代码段中发现同类栈指令五处，源寄存器为 R0 或 R2。Cortex-A9 现覆盖两个实测形式。

另一轮启用 JIT 和 WebGPU，两进程的着色器三角形和 framebuffer 写回均报告 `step 0`，`SpringBoard` 还通过了 ES 1.1 framebuffer 和 ES 2.0 IOSurface 读回。原版进度条在截图中的 392 像素范围内从全暗增长至 62 个高亮像素，该轮后来到达 2,000,000 个执行片段的上限。使用 `N94_PANEL_COMMANDS=1` 时，可以用 `op: "extend"` 和 `extra_slices` 延长运行，让同一 VM 继续完成原生首次迁移。

覆盖 R0 和 R2 的构建在重新初始化的受保护 NAND 上加载系统钥匙包。接入 Chrome WebGPU 后，`backboardd` 通过两种 GLES API 的原生像素读回，`backboardd` 和 `SpringBoard` 均通过 IOSurface、着色器和 framebuffer 写回探针。两进程保持 PID 63 和 48，越过上一轮崩溃的执行片段。原版进度条在这一轮从 65 个高亮像素增长至 333 个，随后多次截图的 SHA-256 为 `9dc9640e952b7ed1efc8045b78433d14b75e49677ea973c2dfa106b50b9def1a`。Home 和电源键诊断尚未使画面变化。

该轮 WebGPU 追踪中，两个 64 × 48 探针缓冲各自按创建、上传、绑定、IOSurface 读回、销毁的顺序执行。逐个读回都早于相应的销毁命令。面板进度条在客体时间约 1,581 秒仍保持同一截图摘要。到 16,000,000 个执行片段上限时共确认 5,966 次原生面板交换，原版触控驱动读取了按下和抬起报告，跑测停在要求彩色面板画面的验收项。

从另一块原生正常关机的受保护测试盘冷启动，原生 ASL 日志确认系统应用 Data 容器、受管理配置、容器 ACL 和 Bundle 迁移完成。该轮在客体时间约 420 秒记录到 1,582 次面板交换。`CommCenter` 的原版崩溃报告将 `EXC_BAD_ACCESS` 定位到 `libTelephonyBasebandDynamic.dylib` 中对地址 `0x8` 的读取。`identityservicesd` 的多个客户端同时记录连接超时。仍需确认首次迁移的完成信号与锁屏画面。

同一轮稍后记录到 Wi-Fi 偏好迁移和账户导入完成，进度条停在 333 像素。`akd` 多次收到 `SIGKILL`，原版 `ReportCrash` 标记 `CODESIGNING`。在独立、正常关机的同源 NAND 副本上，13G37 恢复环境从原版系统卷读出的 `akd` 文件 FNV-1a 为 `6c2b80d1`，崩溃地址对应页为 `b2be7d83`，与从固件直接提取的文件一致。原版 `aggregated` 的整文件摘要也一致。应用启动时的失败原因仍待定位。

原版恢复环境也成功注册了这两个文件的原始签名，并从可执行映射读到相同的页摘要。移除基带节点的单独对照仍复现 `CommCenter` 崩溃和 333 像素的迁移画面。该轮 `akd` 保持 PID 244，首次迁移仍未退出。

原版线程快照在迁移期间多次捕获到 `[DMMigrator migrateCheckingNecessity:connection:progressHandler:migrationResultHandler:completion:]` 的线程调用 `lockWhenCondition:3`。固件中 `_performMigrationUsingPlugins:progressHandler:` 会发出相应完成信号。仍需定位负责发出该信号的工作线程停在哪个调用。

对原版 `ReportCrash` 快照按 13G37 的 Mach-O UUID 还原后，迁移工作线程先后越过 MobileSafari 的 LaunchServices XPC 请求、容器迁移、账号导入和 CoreLocation 的同步迁移请求。面板同时从 65 像素逐步增长到 333 像素。达到 333 像素后，连续四份快照都显示同一线程停在 `CommCenterMigrator` 的 `_CTServerConnectionPerformMigration` 同步 XPC 调用，线程 CPU 时间保持 `33.431898666` 秒。原版 `CommCenter` 的崩溃点为 `libTelephonyBasebandDynamic.dylib+0x1396`，调用路径正在给基带控制器复位，故障地址为 `0x8`。

N94 系统启动的设备树现保留原版基带控制节点。在私有 NAND 的对照冷启动中，内核匹配了原版 `AppleBasebandN94`，`CommCenter` 保持 PID 25，原版 `CommCenterRootHelper` 和 `CommCenterMobileHelper` 也进入进程表。10B329 恢复环境重新打开同一几何格式的 PPN NAND，报告 `FTL_Open [OK]`。13G37 恢复环境保留基带节点的对照轮完成了 Data 写入，但原生关机未到达 D1881。恢复 ramdisk 继续使用此前的设备树配置。

N94 的 DWI 现将原版 AAB 命令的 11 位亮度设置送入模拟面板。设备测试验证两条命令路径、熄屏状态的快照恢复及旧快照的默认亮度。仍需用原生锁屏上的电源键验收。

13G37 的控制台现可按虚拟机设置启用 WebGPU 图形桥。需要从本地带图形桥的 NAND 启动。无法加载 WebGPU 时仍可冷启动并使用串口，恢复挂起状态时则报告图形桥加载失败。

将 I²C 控制器、端点和参考时钟移出 N94 的显示开关后，串口恢复环境可访问 D1881。用 S3 测试盘副本冷启动，原版诊断读回 `6a9d0742`，随后通过 D1881 正常断电。

保留基带控制节点的 WebGPU 长跑观察到 `CommCenter` 报告启动完成。原版面板从进度条切到加载转圈，随后 `UserEventAgent` 因 `backboardd` 未响应触发重启，面板出现黑帧。同一轮中，`installd` 仍在初始化系统插件容器。按 Home 后仍未获得可操作界面。发布图形桥已通过 13G37 恢复程序写入独立 NAND 副本并由 D1881 正常关机。该盘可用 `N94_GLES_PROBE=desktop` 和 `N94_SYSTEM_GLES_DIR=<发布桥与对应的两个系统程序>` 冷启动做对照。`capture` 在保存原版画面时同时记录 WebGPU 请求、已提交的面板交换和 GLES 错误。当前执行环境拒绝为新 WebGPU 跑测绑定本机端口，发布版的锁屏与触控仍待验收。

从该轮 NAND 的原版 CrashReporter 读回 `stacks+backboardd` 报告。看门狗超时为 130.08 秒。主线程在 `libAccessibility` 初始化期间进入 `_AXBeginListeningToUserDefaultsChanges` 并等待信号量，辅助线程在 MobileCoreServices 的 Launch Services 路径处调用 `_xpc_connection_send_message_with_reply_sync`，`lsd` 的同期采样显示它在等待 MobileInstallation。两条 IOMobileFramebuffer 线程仍在运行循环中等待事件。另一块干净的发布 NAND 在使用传输测试后端的对照轮中完成 11 次原版面板交换及触控固件上传，但再次出现两个界面进程更换 PID，发送 Home 后也没有得到可操作的锁屏。此轮用于复现启动行为，未验证 WebGPU 桌面。

`N94_PREPARED_MEDIA=1 N94_GLES_PROBE=desktop` 现可读取配套的 13G37 发布引导镜像与 NAND，使用镜像内已有的签名记录。另用本地文件诊断页在 Chrome 启动实际 CPU Worker 和 WebGPU，NAND 写入保留在本轮内存。原版触控固件加载后，面板先后累计 2、987 和 990 次交换。首轮观察至客体时间 776 秒，Home、滑动解锁和电源键均未得到可操作界面。接下来以原生应用注册及初始化后再冷启动作为 S4 对照。待锁屏和桌面交互通过后再继续 S5 与 S6。

独立 NAND 的首次启动中，原版 Launch Services 返回 83 个应用，并确认 `com.apple.Preferences` 已安装。系统仍在首次迁移，随后 XNU 在 CDMA 内存到内存传输的通道 1 报 `CSR 0x00040188`。`N94_TRACE_CDMA=1` 可在这个错误发生时记录传输配置、两个通道的字节数和描述符链状态。

13G37 的 CDMA 驱动为 AES-ECB 选择模式 0 或 1。首次迁移的对照重现了通道 1 的 panic，前一笔请求配置为 `0x110100`，输入和输出都为 1,024 字节，两条描述符链有效。模拟器已接入 ECB 加解密。设备回归使用同一配置和长度，并核对 IV 保持和原有 CBC 结果。另一独立盘连续三次返回 83 个应用和“设置”，随后 `launchd` 完成用户态退出，内核报告 `Halt/Restart Timed Out`。从该盘副本冷启动，原版 FTL 恢复了 979 个写入区间并加载系统钥匙包，初始化诊断也读回了此前写入的检查点。面板重新呈现 Apple 启动标志，锁屏尚未验收。

完整启动时，AppleFSCompression 报告 SpringBoard、键盘和地图的迁移插件资源读取失败。原版 13G37 恢复内核从应用注册对照盘及报错盘的独立副本只读检查这三个插件与照片迁移插件。四个文件的解压后长度和摘要、各资源 fork 的首末块摘要均与固件一致。报错盘的副本在启用 JIT 后，由四个原生进程并发执行 64 次解压文件回读与 128 次原始块回读，全部通过摘要检查。完整系统启动时的错误仍需复查。

在应用注册盘的无 WebGPU 对照中，原版触控固件重新加载。面板从 Apple 启动标志切到进度条。客体时间 650 秒及 779 秒分别在按下 Home 和电源键后截图，摘要与此前进度条一致。该轮未呈现锁屏或可操作的桌面。

用应用注册盘的同源副本再次冷启动，复现 `sftl: lba mismatch; lba:0x107005, meta:0x0`。原版 IOP 用 `0xD767` 准备第一 CAU 上的 `0x9900`，再用 `0xD76A` 发起包含第二 CAU `0x89900` 的擦除。此前控制器只擦除 `0x89900`。写入时 `0x9900` 的旧 NAND 位仍为零，读回的 LBA 也因此为零。控制器现在在第二条命令到达时擦除两个块，等待两笔操作完成，并保留任意一笔的失败状态。回归覆盖两条命令之间的快照恢复及首笔擦除失败。修复后同源盘的 `0x9900` 第四扇区读回 LBA `0x107005`，原版内核越过此前的 panic，加载系统钥匙包并继续首次迁移。锁屏和桌面交互仍待验收。

10B329 原版恢复环境再次识别双路 PPN 并报告 `FTL_Open [OK]`。Chrome 中用修复后的 CPU Worker 和 WebGPU 冷启动原生恢复的 13G37 NAND，到客体时间 600 秒累计 11 次面板交换。Home 和滑动操作后面板仍为黑色。另一份 NAND 副本的原生 ASL 日志记录容器 ACL、应用包、Wi-Fi 和受管理配置迁移继续推进，并再次记录 `UserEventAgent` 因 `backboardd` 无响应而重启它。该轮未见锁屏或 SpringBoard 桌面。

`backboardd` 还报告过设备方向检测超时。N94 的 A5 调度器现调用已有的 AK8975B 定时器。设备回归验证截止时间前无读数，截止时产生读数和中断。原版 13G37 冷启动观察到两次由客体驱动发起的采样在客体时间约 91 秒和 101 秒完成。

N94 在 I²C2 的 `0x6A` 接入了原版 `AppleAP3GDL` 接受的 D4 陀螺仪寄存器接口。以静止设备为基准产生角速度采样，通过 FIFO 和 GPIO 向驱动交付。设备树补齐缺失的默认增益和逆矩阵，保留已有校准。原版 13G37 已读取芯片 ID `0xD4` 和两份校准矩阵。回归覆盖采样周期、FIFO 水位、多样本读回和快照恢复。[ST L3GD20 寄存器与 FIFO](https://www.st.com/resource/en/datasheet/l3gd20.pdf)

接通两种传感器后的对照冷启动在客体时间 238 秒仍显示原版迁移进度条。ACL、Bundle、应用组和签名映射迁移完成后，原版看门狗再次因 `backboardd` 无响应将其重启。同期线程栈显示 `0AppMigrator` 正在等待 MobileInstallation，`installd` 正在为这次迁移处理系统应用容器的数据保护。后续日志记录了 Wi-Fi 和受管理配置迁移完成。客体时间 553 秒的画面为黑屏，按 Home 和滑动后，605 秒和 672 秒的截图摘要相同。较早的另一份 NAND 长跑还记录到 `keybagd` 在读取文件保护级别时触发 `Content Protection: uninitialized cnode`。

从这轮测试盘的独立副本通过 13G37 恢复环境读回两份新生成的原版 `stacks+backboardd` 报告，超时分别为 120.46 和 120.09 秒。两次的 `SpringBoard` 均在 `lockdown_copy_value` 中等待，`lockdownd` 的同一主线程均从 Security 进入 `libcorecrypto` 密钥生成，记录的用户态 CPU 时间从约 5 秒增至约 62 秒。第二份报告中，迁移线程已越过 `0AppMigrator`，进入 iAP 插件中的 `lockdown_remove_value`。此轮尚未观察到锁屏或桌面。

延长这轮运行后，日志出现 iAP 之后的 `rolld` 迁移开始与结束记录。客体时间 1,238 秒的截图仍为黑帧。客体诊断在 AArch32 测试板上直接运行 13G37 共享缓存中的乘加例程。解释器和启用 MMU 的分页编译分别以 16,000 组输入核对各字及最终进位，均通过。N94 独立冷启动也确认页编译已启用。完整密钥生成的耗时仍需在 N94 上定位。

通过 13G37 原版恢复环境读到后续看门狗报告。早期耗时较长的 `lockdownd` 密钥生成已返回，主线程重新进入事件循环。迁移线程曾等待日历数据库，随后进入备忘录迁移。在同一盘的独立副本上再次冷启动，新的迁移栈报告记录 `HealthMigrator` 等待 HealthKit 的完成回调。该轮记录 3,447 次面板交换。Home 和滑动之后的面板均为黑帧，截图与输入前逐字节相同。

同一轮留下 25 份原版 `healthd` 崩溃报告。最新一份显示原版系统在 HealthDaemon 的共享缓存代码页处以 `SIGKILL - CODESIGNING` 终止进程。故障页在原版共享缓存中的文件偏移为 `0x1175b000`，本地固件及其 CodeDirectory 的 SHA-1 一致。用独立 NAND 副本从原版恢复内核读取故障页、邻页及签名表所在页，通过裸设备和 HFS 文件均匹配原始摘要。四个并发原生进程的分簇读取和只读内存映射检查也通过。完整用户空间中的故障仍需定位。

N94 的加速度计与 N90 的安装方向相差 90°。按原版设备树校准方向设置初始重力和旋转，并将两路中断状态接到对应 GPIO 输入。两台机器的四种屏幕方向均通过原始寄存器读回。N94 启用图形桥时保留设备树中的 `sgx` 能力节点，原版 IOKit 已从该节点读回 `opengl-standard=0x200`。此节点由图形桥声明兼容类型。

13G37 恢复环境用原版 IOHIDEventSystem 收到 Home 和电源键各自的完整按下和抬起事件。原版驱动也从同版本 NAND 的 `N94.mtprops` 重新加载触控固件。面板诊断现在走控制台使用的输入总线，并记录每次按键、触点、截图的客体时间与截图 SHA-256。S4 仍须以可操作的锁屏、解锁、SpringBoard 翻页、打开设置及熄屏唤醒验收。

面板日志现在为脚本生成的触控帧记录帧号，并在原版驱动读完该帧时以相同命令 ID 记录 SPI 回执。13G37 原版恢复环境的滑动复测中，10 帧均有回执，前后两张截图的文件摘要与日志一致。冷启动前排队的滑动在触控端点就绪后才开始，复测中全部 19 帧均有回执。原版 IOHIDEventSystem 在该环境中未上报 digitizer 事件，完整系统中的解锁仍待验证。

从后续冷启动盘读取的原版崩溃报告把 `mediaserverd` 的一笔 `SIGABRT` 定位在 `HDR.videoprocessor` 初始化调用链。同期 `backboardd` 看门狗报告仍显示迁移线程在 `HealthMigrator` 的信号量上等待。另一次双核传输对照中，`healthd` 保持 PID 60，迁移线程越过该项，进入 `MobileGestaltMigrator`。该轮共确认 4,476 次面板交换，随后 `launchd` 报告 `userspace panic: unexpected exec of non-platform binary`。相同 panic 在早先的原版系统对照中也出现过。

从该盘副本只读回查，`launchd` 和 `xpcproxy` 的整文件摘要与原版固件一致，`backboardd` 和 `SpringBoard` 与配套的图形桥产物一致。再次冷启动并读取 PID 60 的活动页表，此前报错的 HealthDaemon 代码页及后一页在客体 RAM 中的 SHA-1 均匹配原版。该轮两次按电源键后的截图摘要、背光和面板开关状态一致。

用 Chrome 连接本机 WebGPU 测试页后，从原生恢复盘副本冷启动。在客体时间 840 秒，浏览器已处理 51 个 GLES 批次并完成 40 次像素写回，原版面板完成 14 次交换。该轮记录到两次 `glDrawElementsData` 返回 `GL_INVALID_FRAMEBUFFER_OPERATION`。从本轮 NAND 副本读出的原版看门狗报告显示，`lockdownd` 主线程已返回事件循环，`SpringBoard` 和 Safari 迁移线程在等待 `MobileCoreServices` 的 XPC 调用。截图尚未出现锁屏。

从同一 WebGPU 运行盘的副本重现 framebuffer 错误。追踪显示 ES 2.0 的 framebuffer 2 引用了纹理 3 的第 0 层，绘制前该层没有像素存储。宿主返回 `GL_FRAMEBUFFER_INCOMPLETE_ATTACHMENT`。同一上下文在挂接该纹理前没有提交纹理存储或 IOSurface 绑定，仍需追踪原版 EAGL 调用参数和桥接返回值。

在另一份续启盘上观察客体系统调用，`xpcproxy` 以 PID 192 启动 `lockdownd` 时，`launchd` 读取到 `csops` 返回 `0x02005b01`，缺少此前同一调用点正常返回的 `CS_PLATFORM_BINARY` 位。随后原版 `launchd` 在同一个线程触发上述 panic。从该盘副本读出的 `lockdownd` 文件摘要 `b6a519b6` 与此前加载本地诊断库的版本一致，原版摘要为 `683cc386`。本轮 Chrome 使用的恢复镜像中，`lockdownd` 与原版固件的 SHA-256 一致。该服务在 Chrome 冷启动中保持 PID 31，之后仍有 `SpringBoard` 和 `backboardd` 的看门狗重启。客体时间 1,257 秒的面板仍为黑屏，电源键前后截图摘要相同。

用原版恢复内核在旧续启盘的副本中写回 `lockdownd` 与原版不同的三个扇区，原生关机后再次冷启动，`lockdownd` 以 PID 31 运行。Chrome 对照盘继续运行，在客体时间约 1,665 秒注入一次滑动。原版 SPI 驱动读完了全部 17 帧，收发日志中的命令 ID 和帧号逐一匹配。滑动前后的面板截图摘要相同。

Chrome 长跑晚期的原版崩溃报告显示，`SpringBoard` PID 328 被 `SIGKILL - CODESIGNING` 终止。故障指令位于 CoreImage 的 `CIFilterRegistry`，读取 CoreImage `__DATA` 中的全局指针。按本轮共享缓存 slide 还原，目标页在缓存文件的 `0x166a9000`。原版看门狗还记录了 `SpringBoard` 等待 `BKSSystemApplicationClient.checkIn` 的另一轮启动。

从故障盘副本读回，目标页及四个相邻全零页在裸 HFS 设备和共享缓存文件中均返回了缓存第一页的摘要 `640e3997`。这些页所在的全零 16 KiB 块此前被恢复数据流跳过。恢复程序现在将全零系统块写入原版 FTL。回归验证带有全零尾块的 HFSX 系统卷会连续提交每块数据。故障盘副本补写 1,599 个全零块并原生关机，再次从恢复内核冷启动。两条读取路径共核对 14 页，全部匹配固件，故障页的摘要恢复为 `76efddc5`。

随后从另一份修复盘副本启动 13G37 恢复内核，逐字检查全部 1,599 个补写块。所有 16 KiB 块均完整读回且为全零，原生 D1881 关机通过。用 Chrome WebGPU 冷启动同源修复盘，在客体时间 76 秒观察到一次原生面板交换和一个 640 × 960 的 GLES 绘制缓冲。当时面板为黑帧，交互仍待验收。

同源修复盘的原生系统对照载入系统钥匙包，`healthd` 保持 PID 60。看门狗在 131.14 秒超时后重启 `backboardd`，报告中的 `SpringBoard` 在等 `lockdownd`，其主线程已消耗约 69.5 秒用户态 CPU 时间，仍在进行密钥生成。重启后的 `SpringBoard` 又在 AssistantServices 的共享缓存代码页被 `SIGKILL - CODESIGNING` 终止。故障页的缓存文件偏移为 `0x06fd1000`，本地固件与原版 CodeDirectory SHA-1 一致。对该轮 NAND 副本从裸设备和 HFS 文件各读取 19 页，均与原版匹配。锁屏验收仍取决于完整系统中这条路径的复测。

后续崩溃报告再次给出同一 AssistantServices 指令地址。独立复测中，`SpringBoard` 两个 PID 的页表均曾映射该代码页，映射页的内存 SHA-1 均与原版一致。将三个已报故障的共享缓存页交给 13G37 原版 ARMv7 NEON SHA-1 例程，Cortex-A9 解释器和启用 MMU 的分页编译均通过摘要对照。故障发生时内核看到的权限与签名校验状态仍需追踪。

用测试渲染后端继续运行同一轮次后，`SpringBoard` PID 141 启动了原版 Setup 和系统应用。客体时间 386 秒记录到 21 次面板交换，面板处于关闭状态。通过原版 GPIO 分别送入电源键和 Home 的完整按下与抬起，到客体时间 515 秒面板仍关闭，三次截图摘要相同。另一次跟踪在完整系统运行期间核对了故障页对应的 NAND 扇区和两侧扇区，三者的 SHA-1 均匹配固件。

D1881 的原版驱动以描述符 `0x120` 注册 ADC 转换完成中断，对应事件寄存器 `0x02` 的第 5 位。设备模型现在按客体时间完成转换，并经 GPIO 13 通知未屏蔽的事件。用修复盘及正式设备模型从 13G37 冷启动，原版驱动读取了事件 `0x20` 和结果寄存器 `0x44`、`0x45`，随后系统加载了钥匙包。第 3 通道返回固定模拟值。设备测试覆盖完成时序、事件屏蔽、读清除与旧版快照兼容。

启用分页编译并将客体时钟设为 0.65 倍的传输对照中，原版 Setup 已运行。原版 GPIO 驱动读到了电源键和 Home 键各自的按下与抬起。面板在第 152 次交换后收到 DSI 熄屏命令，下一次电源键触发原版唤醒流程。串口记录 CLCD 色彩块软复位超时，随后 MIPI 驱动在 `0x80e71c40` 持续等待时钟就绪。设备模型现在清除色彩寄存器 `0x39200000` 的软复位位，并由 MIPI 时钟 `0x3F110000` 的使能位计算就绪状态。真实 WebGPU 交互仍待验收。

提取 13G37 原版 DSIM 时钟例程在 Cortex-A9 上单独运行。旧寄存器模型复现等待超时，新模型完成使能、禁用及再次使能。正式设备模型的传输对照也记录到 DSI 熄屏、电源键唤醒、面板重新点亮和下一次交换。熄屏与唤醒后的截图摘要分别为 `24d71318` 和 `5359996f`。客体随后在 `AppleMobileCLCD::safe_enable_backlight` 访问了空的背光服务指针并 panic，仍需完成背光匹配和真实画面验收。

原版 IORegistry 查询确认 `AppleMobileCLCD` 与 `ApplePinotLCD` 已发布，也都带有 `BacklightMatching` 字典。ARM 指令跟踪捕获 `AppleARMBacklight::start` 在 `0x8056007c` 等待 `IONVRAM`。原版 FTL 随后发布了 `Content Hint` 为 `NVRAM` 的 `IOFlashMedia` 分区，`IODTNVRAM` 已存在，`IOFlashNVRAM` 的内核模块也已加载。从冷启动跟踪到原生关机，`IOFlashNVRAM::start` 的执行次数为零，背光驱动始终停在等待服务的调用上。

从原版 CoreImage 的 `CIEAGLContextTexImageIOSurface` 跟踪到 framebuffer 的颜色附件绑定失败。该表面的 FourCC 为 `RGBA`，此前图形桥只接收 `BGRA`。图形桥现在支持两种字节顺序，并在 CPU 像素上传、GPU 写回及快照中保留该格式。两种格式的回归用不同的红蓝通道值检查读回，10B329 和 13G37 的图形桥均已重建。

新桥的原版 13G37 冷启动传输诊断记录到 CoreImage 成功获取两个 744 × 1392 的 `RGBA` 表面。该轮共记录 264 次原版面板交换，未记录 GLES 错误。发布桥的另一轮对照在首次合成中通过传输检查，之后在 SpringBoard 重启后记录到一次 `GL_INVALID_FRAMEBUFFER_OPERATION`。这些结果验证了表面格式的传输，桌面画面仍需通过 WebGPU 验收。

在原版 FTL 发布全部分区后再取样，确认 13G37 的 `IOFlashNVRAM::start` 已执行。驱动识别两路 NAND、每路两个 NVRAM 块。首次同步时，分区驱动把四个候选块均报告为不可用，NVRAM 初始化退出，背光服务继续等待。Chrome WebGPU 冷启动对照记录到 Setup 运行、18 次面板交换和滑动的 SPI 回执。电源键唤醒后面板点亮，随后内核在背光路径访问空地址。此轮未通过锁屏或桌面交互验收。

在测试副本上打开原始 NVRAM 分区的写入后，原版驱动擦除了块 8、9，下一次完整启动因 FTL 元数据缺失而 panic。比对确认旧版虚拟 Grdn 的 NVRAM 区与已分配的 SFTL 页重叠。新版在两片虚拟 PPN 的原有 CAU 存储之后各追加两个 NVRAM 擦除块，FTL 可见几何和既有页偏移保持原值。浏览器重新导入旧版原始盘，或用 `tools/ios/pack-nand.mjs` 重新打包时，会为 NVRAM 分配这段追加空间。旧版 `V86N94S1` 打包盘仍按原有几何打开。

用旧原始盘的副本扩展容量并通过正式设备模型启动 13G37 恢复环境，串口报告 `FTL_Open [OK]`，背光驱动离开等待并完成后续初始化。Chrome WebGPU 完整系统对照也打开了 FTL、加载了原生钥匙包，并把 NVRAM 写入追加区域。

在 0.65 倍客体时钟的 Chrome WebGPU 对照中，电源键将已熄屏的面板唤醒。客体画面从全黑变为 13G37 欢迎界面，面板交换计数从 43 增至 170，未复现背光 panic。欢迎界面滑动的 19 帧均有触控回执，滑动后面板点亮但画面为黑色。现场跟踪发现原版内核将 IOSurface ID 3 分配给新的 640 × 960 表面时，宿主仍持有先前 129 × 158 的缓冲。图形桥为不同尺寸或像素格式的表面分别保留缓冲，并按各自的连接引用释放。回归覆盖同 ID 的两代缓冲跨快照读写及释放。将修复应用到这一轮的图形桥后，新表面获得独立缓冲，欢迎文字重新正常绘制，重复出现的 framebuffer 错误停止增长。

原版触控驱动的跟踪确认帧通过校验并进入用户态通知队列。一次点按中，队列写入和读取位置都从 5328 前进到 5712。完整系统的 MultitouchSupport 解析成功，将触点送入 `MTSimpleEmbeddedHIDManager`。同步采样显示，客体启动约 77.6 秒时，HID 管理器记录的事件时间为 77600.636 秒。原版代码把帧时间戳除以 1000 后用作秒值，N94 设备现按毫秒写入帧时间戳。修复后的滑动读回帧时间戳 `314171`，HID 管理器记录对应的抬起事件为 314.171 秒。

0.65 倍客体时钟的 Chrome WebGPU 全系统跟踪中，滑动原版欢迎界面后到达 **Activation Required**。客体接受了关闭飞行模式的触控，显示 **Connect to iTunes**，并响应返回按钮。该机型目前没有可供原版激活使用的 USB 通道，本次 NAND 尚未激活，S4 的锁屏和桌面验收仍待完成。

13G37 离线介质使用经过配对校验的发布图形库和恢复盘，产物位于 `build/iphone4s/s4-13G37-offline.SVr0sG`。引导镜像为 `boot-media.img`，打包 NAND 为 `flash.packed`。重新打开 `V86N94S2` 后，逐块核对了全部 18,426,101,760 字节逻辑内容，两路 NAND 的 Grdn 表均可读。控制台为尚未附加 NAND 的 13G37 VM 提供这两个文件的导入入口。使用配套引导镜像及等字节可写 NAND 副本冷启动，0.65 倍时钟的首轮在 IOP 命令超时处 panic。1.0 倍时钟复测挂载原版根卷、加载系统钥匙包并截取启动画面，首批 15 个 GLES 提交均由 Chrome WebGPU 完成。

Chrome 浏览器对照将两份离线产物复制到 OPFS，由发布控制台的 CPU Worker 从打包 NAND 冷启动。上电后约 16 秒挂载 `disk0s1s1`，25 秒报告 `System Keybag loaded`，随后完成原版触控固件上传。此轮通过冷启动烟雾测试，S4 仍需原版激活后的锁屏与桌面操作。

浏览器内首次设置使用原版设置助理的 Wi‑Fi 路径。10B329 和 13G37 的 N94 设备树均将 WLAN 列在 `/arm-io/usb-complex/usb-ehci/wlan`。接入前，N94 启动代码省略了 USB 控制器节点。N90 继续使用原有 IP 隧道。13G37 可在 VM 设置中开启虚拟 Wi‑Fi，通过网页的 Wisp 中继转发客体 TCP 流量。[N94 设备树处理](../../src/apple/n94_boot.js) · [现有 iOS 网络说明](../ios.md#networking)

启用虚拟 Wi‑Fi 时，N94 把 EHCI 主机控制器接在设备树指定的 MMIO 和 AIC 中断上，并提供 24 MHz 的 USB PHY 时钟。原版 13G37 在 HSIC 第三端口完成 BCM4330 枚举，读取 OTP 后匹配到 USI 模块。在完整系统中，原版加载器向第三端口传了 241,436 字节的 TRX 固件并发出启动命令。原版驱动通过 HSIC 控制端点读取版本、启用无线电并读到默认扫描时间。设置助理里的网络关联、首次激活及断网后的桌面操作仍待验收。

原版欢迎页的状态图标及滑动提示经过多次 RGBA 合成，其中一些绘制会同时取样当前颜色附件。WebGPU 执行器在这些绘制前复制已有像素，保留透明度和前一笔绘制的结果。真实 GPU 回归连续两次读写同一附件并核对最终像素。发布控制台从持久 NAND 冷启动复测时，三个矩形消失，飞行模式图标、电池和滑动提示正常显示。滑动原版欢迎页后到达 **Activation Required**。

关闭客体飞行模式后，原版设置助理在 Wi‑Fi 列表中显示 **v86 Wi-Fi**，并在点选后向原版驱动提交开放网络关联请求。此次观察期间，关联未完成，客体尚未发出 DHCP 或激活请求。

## S5　用真实应用验收安装与持久化

把安装器中的系统版本、架构切片和能力检查移到型号与 build 配置中。为 iOS 9 接入对应的原生安装服务和应用签名校验。先选一个可写文件的自编 ARMv7 IPA，再选一个 2D 应用和一个 GLES 游戏，固定应用版本、架构、测试动作与存档位置。已有 iOS 6 游戏可作为候选，逐个记录 iOS 9 上的结果。[IPA 检查](../../src/ios/ipa.js) · [现有安装流程与用例](ios-ipa-install-plan.md)

**通过条件**

从正式 VM 控制台安装本地 IPA，点主屏图标启动，完成一次有效操作并保存。游戏需进入可操作场景。原生关机，关闭页面，重开同一 VM 后从磁盘冷启动，再次打开应用并读回相同内容或游戏进度。另用仅含 ARM64 的包核对拒绝原因。

2026-11-27 指定候选：用户提供的 `~/Downloads/Dungeon Hunter.ipa`。执行前核对实际本地路径、版本与切片，不以历史候选的检查结果代替该包的安装和运行验收。

本地检查已覆盖按所选固件验证 `MinimumOSVersion`、ARMv7/ARMv6 切片，以及传输前拒绝仅有 ARM64 的包。13G37 缓存中的原生安装入口是 `LSApplicationWorkspace` 的 `installApplication:withOptions:error:`，注册信息从 `LSApplicationProxy` 读取。自编样例用 `V86InstallTest` 1.0，点一次 **Tap and save** 后由 `NSUserDefaults` 同步 `v86.counter`，重开再核对界面上的次数。本地《Dungeon Hunter 3》1.4.0 的 ARMv7 包通过了 13G37 检查，声明的最低版本为 iOS 4.3。4s 控制台的 **Check IPA…** 提供包兼容性检查。原版 13G37 冷启动中，`containermanager` 启动，但串口记录了创建 `/private/var/root/Library/Logs` 和部分系统应用容器查询失败。原生安装、点图标启动和存档回读仍待验收。

在本地副本预建该目录后重新恢复并原生关机，再从 13G37 冷启动。该轮仍记录到系统应用容器查询失败，未观察到 `installd` 达到进程检查的就绪条件。

另用私有测试盘以原版 `lockdownd` 启动 `v86-app-agent`，让客体读取本地 ARMv7 自编 IPA。串口确认加载 MobileCoreServices、取得 `LSApplicationWorkspace` 和 `LSApplicationProxy`，随后调用 `installApplication:withOptions:error:`。原版系统卷中的 `com.apple.mobile.installd` 启动项已设置 `RunAtLoad`，观察窗口内未出现 `installd`，也没有安装回执或已注册应用的检查结果。

使用更正的板级配置复测后，安装请求进入处理原生字符串的代码，`v86-app-agent` 报 `-[__NSCFConstantString UTF8String]: unrecognized selector`。检查本地 13G37 共享缓存后确认，MobileCoreServices 没有链接 Foundation。iOS 9 安装助手加载两个系统框架后再调用 Launch Services。原生安装结果需复核。

带分段日志的复测确认助手加载 Foundation 和 MobileCoreServices，取得了 `LSApplicationWorkspace` 并再次调用原生安装入口。预建原版缓存引用的系统组和应用容器目录后，调用仍未返回安装结果。带显示的另一次冷启动已在进程表中观察到 `installd`。在独立试验盘补充 HFS 根保护扩展属性后，原版 `mount_hfs -o protect` 仍返回 `EINVAL`。

客体线程采样确认安装助手约在第 127,000 个执行片段发出请求。`lsd` 和 `installd` 随后出现在客体进程表中，安装助手等到本轮结束仍没有回执。原版目录保护类初始化同时报告了 `Operation not supported`。

另一轮等待两个原版安装服务到齐后才提交。到第 320,000 个执行片段时，`lsd` 已出现，`installd` 在该轮尚未就绪，探针没有发出安装调用。带 WebGPU 的另一个冷启动观察到两个服务同时运行，据此继续用同一份私有系统卷同时启用图形桥和安装助手做对照。

在私有测试盘中，用原生 `CFPreferences` 写入并回读 `com.apple.migration` 的 `LastSystemVersion=13G37`，以比较同版本迁移路径。该轮观察到三次原版面板交换。`installd` 和 `lsd` 同时运行后，助手调用了原生 Launch Services，日志中没有安装回执。原版容器查询失败仍可复现。

在新格式化的受保护 Data 测试盘上，原版关机后的一次冷启动触发 `Non-zero validity counter Block 147: 24 UECC: 0`。在新副本中，完成文件复制后卸载恢复环境挂载的两个卷，调用 `DKIOCSYNCHRONIZECACHE`，再由 D1881 原生关机。该轮冷启动越过了前次断言并加载钥匙包。另一次受保护卷冷启动中，约在第 297,000 个执行片段同时观察到 `installd` 和 `lsd`，随后通过 Launch Services 提交自编 ARMv7 IPA。尚未收到安装回执。

修正 Cortex-A9 的 Thumb 栈指令后，再次用同版本恢复环境原生准备受保护 Data 卷并关机。随后冷启动，安装助手确认 `installd` 和 `lsd` 同时就绪，并提交 ARMv7 测试 IPA。运行至 650,000 个执行片段后结束，仍未收到回执，也无法确认应用已注册。

客体 ASL 记录原版 `installd` 在迁移旧日志目录时尝试枚举 `/private/var/mobile/Library/Logs/MobileInstallation`，返回 `ENOENT`。该进程之后继续记录当前 build，并开始响应 `lsd` 的已安装应用查询。原生 Data 初始化现预建移动用户日志目录及其 `MobileInstallation` 子目录。更新后的受保护测试盘成功准备并原生关机。新盘冷启动后，安装助手再次确认两个原版服务就绪并提交测试 IPA，运行至 650,000 个执行片段仍未收到回执。

`node tools/ios/prepare-ipa.mjs <输入.ipa> <测试输出.ipa> --target iPhone4,1 13G37` 可按 iOS 9 目标准备本地包。验证了自编 `org.v86.InstallTest` 1.0 和《Dungeon Hunter 3》1.4.0 均产出 ARMv7 测试包及代码摘要。自编样例使用 `--no-graphics`，游戏使用默认图形桥选项。启动栈快照还显示，在系统插件容器初始化期间，`lsd` 等待 MobileInstallation，而 `installd` 在容器管理的同步 XPC 调用中交替运行和等待。冷启动安装回执、图标启动及存档回读仍待验证。

在原生关机的独立受保护 NAND 副本上延长安装对照轮。`installd` 与 `lsd` 就绪后，原版安装器收到了自编 IPA，将它解包到原生安装暂存区，随后 `MICodeSigningVerifier` 返回 `0xe8008014`，助手报告 `result: 1 callback_failed=1`。本机 `codesign --verify --strict` 通过同一文件的签名结构校验，显示它使用 SHA-1 ad-hoc CodeDirectory。iOS 9 侧接受该包的签名、登记应用及图标启动仍待验收。

iOS 9 安装助手现通过原有错误回调返回最内层原生错误的域、代码和说明。已重新构建并核验助手。2D 候选《植物大战僵尸》1.0 的本地准备包通过 13G37 架构及最低版本检查，识别为 ARMv6，最低 iOS 2.2.1。主机检查《Dungeon Hunter 3》1.4.0 的原始 IPA，识别出 ARMv7 和原始 CMS 签名，主程序 3,856 个签名页的 SHA-1 摘要全部匹配。客体是否接受原始签名须以安装回执为准。

原包的 457,291,723 字节已通过本地诊断传输写入独立 Data 卷。复测在原生卸载及存储刷新完成后遇到 `Halt/Restart Timed Out`。从该盘的独立副本冷启动，原版 FTL 打开成功，系统钥匙包加载，原生安装器处理了原包，随后 BOMCopier 报 `Couldn't read pkzip signature` 和 `Not a central directory signature`。`installd` 在暂存目录找不到 `Info.plist`，返回 `MIInstallerErrorDomain` 35。宿主的 `unzip -t` 通过，原包的 `Info.plist` 与 `_CodeSignature/CodeResources` 摘要也与原始 CodeDirectory 对应。原包在客体内的字节回读和签名验证仍须复核。

## S6　浏览器交付与性能验收

在同一宿主、浏览器版本、发布构建和 1.0× 客体时钟下做三轮冷启动。分别记录从上电到首次响应触控的桌面耗时、触摸到画面变化的延迟，以及固定游戏场景 60 秒内的实际呈现帧率和帧时间 P95。首次导入单独计时。协作双核作为基线，在相同盘种子和动作下比较并行 Worker 的正确性、速度与内存占用。首轮实测后按场景确定性能预算。[冷启动测量方法](../perf/ios-cold-boot-performance.md) · [游戏帧率采样方法](../perf/ios-infinity-blade-performance.md)

2026-11-27 补充性能目标原要求 iPhone 4s iOS 6.1.3 的可触控桌面耗时不高于同期 iPhone 4。2026-11-29 用户明确接受最终三轮中位数 71.76 秒与 70.03 秒，iPhone 4s + iOS 6 启动目标据此通过。接下来尽可能优化 iOS 9 启动时间与桌面滑动 FPS，然后提交代码。分别报告首次迁移与迁移后普通冷启动，保留优化前后的配置和数据，不以加速客体时钟替代性能优化；cooperative 保留为对照，发布仍使用 parallel。

交付记录包括 13G37 的导入、双核、用户空间、桌面、应用和冷启动存档结果，并单列性能实测值。共用层改动运行现有 `make ios-tests`，另用本地 N90 固件复查桌面和安装。保存构建标识、输入摘要、测试动作和失败阶段，使两台机器的结果可以分别复现。

发布构建、VM 配置、iOS 回归和 A5 双核测试已通过。向导保存 N94 引导介质后，控制台可导入同一固件版本的本地已恢复 PPN NAND。导入 Worker 检查原始盘大小和 `Grdn`，将已写入的块存为 `V86N94S1`。VM 配置分别向 CPU Worker 传入引导介质和可写 NAND。用磁盘文件模拟 OPFS 访问句柄，实测导入逻辑把 18,408,800,256 B 的 N94 NAND 编码为 2,182,965,760 B，重新打开索引并核对两片芯片和擦除页。用 `N94_PREPARED_MEDIA=1` 和 `N94_RAW_NAND=<恢复后的本地盘>` 运行 `tests/ios/n94-boot.mjs`，已在 Node 中用同一入口启动原版 13G37 到 NAND 根卷和 `launchd`。

浏览器内原生格式化和恢复仍待接通。本轮本地监听成功，无头 Chrome 启动时退出，用 `BROWSER_MANUAL=1` 接入本机 Chrome。正式控制台将测试盘复制到 OPFS 用时 11,137 ms。首轮上电后 111,434 ms 挂载 NAND 根卷，166,284 ms 加载系统钥匙包，261,913 ms 完成触控固件上传。采样同时观察到两个应用核心执行指令。上述用时为并行调试期间的启动诊断，桌面、触控延迟、游戏帧率及并行 Worker 对比仍待测量。

用本地 13G37 恢复诊断回读 Data 文件后发起原生关机，捕获 D1881 执行待机电源轨配置后写 `0x15=0x01`。接到模拟器断电流程后，同盘重开仍读回 `6a9d0742`，原版关机再次令 VM 进入断电状态。浏览器强制重开也从同一 OPFS 盘挂载根卷，随后进入原版 HFS 修复。三轮桌面验收要求各轮之间确认原生关机，浏览器端的关机操作仍待验证。

13G37 原版 D1881 驱动在 I²C 上从 `0x5D` 连读四字节秒计数，并重复读取以确认稳定。模拟 PMU 在每次读事务开始时锁存客体时钟的实时时间。测试检查跨秒的分段读取、恢复快照及下一次事务读取新值。原版冷启动已读到新的秒计数，安装诊断也记录了当前日期。

再从保存的浏览器 VM 入口重开这块测试盘，原版 FTL 报告上次未干净关机，随后持续等待根盘。冷启动诊断现在要求看到系统钥匙包加载。桌面测试可记录指定区域首次像素变化的触控延迟，游戏测试可报告真实面板更新的帧间隔 P95。

随后导入干净的同型号测试盘。浏览器在 11.1 秒挂载根盘、16.1 秒加载钥匙包、27.3 秒完成触控固件上传，约 96 秒时原版 XNU 报 `hw_lock_bit()` 超时并 panic。A5 协作执行的每核心指令份额由 4,096 降为 1,024，客体仍使用 1.0× 正常时钟。裸机回归覆盖两个应用核心在同时可运行时的最大进度差。

缩短时间片后，用正式 Chrome 控制台从新导入的 OPFS NAND 启动。调试期间并行运行原生图形探针，本轮约 141 秒挂载根盘、198 秒加载系统钥匙包、281 秒完成触控固件上传。到 296 秒取样时未重现前次 panic。控制台发出原生关机操作并滑动后，截图哈希与滑动前一致，在 120 秒等待内没有收到断电事件。该轮只验证持久盘能启动到原版用户空间。

修正显示窗口和 D1881 时钟后，正式 Chrome 控制台再次从 OPFS 冷启动。首次复制 14,441 ms，随后在上电后 108,989 ms 挂载 NAND 根卷、162,223 ms 加载系统钥匙包、264,722 ms 上传完触控固件。525 秒观察窗口内未报告 panic，截图未出现可操作桌面。这一轮与其他调试任务并行。

在同一正式 Chrome 控制台复测 iPhone 4（10B329）。CPU Worker 启动后上传自编 ARMv7 `V86InstallTest`，原版安装器完成安装，控制台显示已安装，查询确认注册的版本为 1.0。该轮的屏幕截图为黑色，桌面回归仍需视觉确认。

13G37 原版 IOP 使用 PPN 参数页 `0xEC` 字段作为多页写入的地址准备缓冲区大小。用原先的 4 页配置写入一个 1 MiB 文件，复现了 `fmiss_ppn_write_multi` 断言。配置扩大到 64 页后，原版系统通过写入、`fsync`、关闭和重开校验，冷启动从同盘再次读到 FNV-1a `b1e6495b`。两次均到达原版关机停驻点。可用 `--n94-ios9-write-large` 和 `--n94-ios9-read-large` 构建这两个诊断程序，复用 S3 的原生关机与冷启动验收流程。

扩大 PPN 地址准备缓冲区后，带 WebGPU 的原版冷启动运行了 335,000 个执行片段，未重现该断言。该轮确认两次 CLCD 交换、原版触控按下与抬起报告，以及两路 GLES 的像素回读。

冷启动测试页已能读取本地 `build/iphone4s/n94-cold/boot-media.img` 和 `flash.packed`。后者通过 `node tools/ios/pack-nand.mjs <关机后的N94原始盘> <新packed文件>` 生成。以 `node tests/app/browser_runner.mjs tests/ios/cold-boot.html device=n94 console=1 probe=build/iphone4s/n94-cold isolated=1` 走正式控制台。带发布图形桥的测试介质可用 `webgpu=1` 启用加速。用 `reference` 指定已观察到的同型号桌面截图，用 `max_desktop_ms` 开启验收门槛。同一 VM 每两轮之间必须经过原生关机。三轮均记录桌面参考图匹配、指定触点引起的首次像素变化，并以上电到首次响应为各轮耗时。

经 `N94_RESTORE=system` 将发布图形桥写入私有 NAND 并原生关机后，用 `node tools/ios/graphics-kernel.mjs --n94-media <原版boot-media.img> <该次恢复的图形目录> <新的boot-media.img>` 准备同一套浏览器测试介质。工具核对发布库摘要和两份系统程序与原始系统卷的对应关系。错误版本的图形库在写出介质前被拒绝。用 S3 持久化验收盘的独立副本重新准备受保护 Data 卷，原生关机并打包为 2,252,171,776 B。使用新介质和对应 NAND 通过正式的 `boot_media` 读取入口冷启动，加载系统钥匙包，并观察到 `launchd`、`CommCenter`、`SpringBoard` 和 `backboardd` 保持原 PID。浏览器跑测仍需可监听的本机端口，以及锁屏、触控和真实 WebGPU 画面。

正式控制台可在接入原始 NAND 或 `V86N94S1` 打包 NAND 时选择配套的 `boot-media.img`。Worker 核对引导镜像的机型、固件版本及引导输入摘要，也核对打包索引和 NAND 分区标记。两个镜像导入成功后同一次更新虚拟机配置。用本地发布介质和模拟 OPFS 句柄跑通了 2,146,975,744 B 的引导镜像与 2,252,171,776 B 的打包 NAND 导入，并验证拒绝不匹配的固件和损坏的引导内核或 NAND 索引。`make app-check app ios-tests` 和 `node tests/app/vm_config.mjs` 均通过。正式浏览器启动和性能数据仍待验收。

## iPhone 4 与 4s 的原生 3G 联网

覆盖 iPhone 4 + iOS 6.1.3、iPhone 4s + iOS 6.1.3 和 iPhone 4s + iOS 9.3.6。分别接通 N90 与 N94 的基带控制和数据通道，让原版 `CommCenter` 自动注册模拟网络并建立蜂窝数据会话。浏览器通过现有 Wisp 中继转发 IP 流量。用户打开网页后，由客体自动联网并在原版状态栏显示 **3G**。

三套系统分别从发布网页冷启动。飞行模式关闭且蜂窝数据开启时，验证无需选择 Wi‑Fi，状态栏显示 **3G**，应用通过蜂窝接口完成 DNS 和 HTTPS 请求，且打开联网应用时不出现飞行模式提示。验证关闭蜂窝数据或开启飞行模式会停止转发，恢复设置时能够重新注册。iPhone 4s 的 13G37 单独按 S4 的离线准备流程验收桌面，再在原版系统内开启蜂窝数据验证 3G。

已移除 iPhone 专用的 `utun` 服务、客体助手中的 IP 隧道、`v86 Wi-Fi` 无线设备及对应配置与测试。现有虚拟机的旧网络配置会迁移到 3G。旧网卡快照需要从原持久 NAND 冷启动。Wisp 继续为 3G 和其他现有使用方提供中继。

在 Chrome 的 iPhone 4 测试中，原版 10B329 在状态栏显示过 `v86 3G`，CommCenter 发出过 PDP 激活命令。模型已补齐测试 SIM 就绪通知、温度遥测和原版驱动读取的 3G 信号报告。使用同一测试 NAND 的首两轮 Chrome 原版 Safari 复测均未建立 PDP，状态栏分别显示 `Searching…` 和 `No Service`。CMUX 双向 IPv4 和关闭射频后的断开已通过设备测试。[N90 基带](../../src/apple/n90_baseband.js)

后续冷启动捕获到原版 `BasebandSPIIFXProtocolVersion2` 的 `SRDY Timeout`，当时 MRDY 与 SRDY 均为高电平，SPI 已停止收发。模型现在允许在主机拉高 MRDY 后补发一次 SRDY 上升沿。设备测试覆盖首次边沿在 MRDY 之前出现、重试延时与快照恢复。

IFX 报文捕获确认原版驱动请求新额度后改用裸 AT 探测，原先的模型仍处于 CMUX 模式。模型现在能够退出 CMUX、回复 AT 并重新协商。Chrome 原版 10B329 冷启动已由 CommCenter 发出 `CGACT` 和 `CGDATA`。真实 Wisp 中继已转发客体的 DNS 请求与应答，并观察到双向 TLS 应用数据。锁屏显示 3G，但该轮仍有多次基带重连，Safari 页面加载和无线开关复测仍待通过。

N90 收到 `AT+COPS=0` 后重新发送注册与信号报告，覆盖原版系统对同一运营商发起的再次搜索。设备回归验证收到新报告及关闭射频后的断开。Chrome 复测累计转发 104 个出站和 90 个入站 IPv4 包，之后原版数据会话再次断开。另一次冷启动的锁屏仍显示 `Searching…`。

iPhone 4s 的原版 10B329 和 13G37 均已枚举 HSIC 基带并发布 PDP 接口。模型已提供 13G37 Mav2 所需的五组 QMUX 链路、按链路分配的 QMI 客户端和只读测试 UIM。13G37 的独立恢复诊断验证了 USB 批量端点和控制端点的 QMI 往返，并能发起 PDP 会话。绑定 `pdp_ip0` 的 DNS 诊断超时，原版驱动记录 `Blocking Outgoing Traffic`，请求未到达基带数据端点。整机启动时，两版的 CommCenter 尚无 QMI 请求。浏览器自动数据连接、13G37 首次激活和 S4 仍待验收。[N94 基带](../../src/apple/n94_baseband.js)

10B329 的测试 Data 卷使用与虚拟设备一致的钥匙包。恢复写盘和冷启动均设置 `N94_NO_EFFACEABLE=1`，恢复时设置 `N94_CELLULAR_PROBE=1` 则将飞行模式初始偏好设为关闭。原版恢复环境写入后正常关机。同盘冷启动未再报 `FATAL KEYBAG ERROR: kb_load`，结束时 `CommCenter`、`CommCenterMobile` 和 `SpringBoard` 均在运行。USB 报文仍只到枚举和配置阶段。

N94 现在根据 QMI NAS 订阅发送注册和离网通知，设备回归覆盖按链路投递、快照恢复与释放客户端。13G37 的恢复诊断通过原版 USB 批量接口收到两种通知，随后正常关机。

13G37 的纯批量端点对照和系统启动后的 HSIC 断开重连均完成 USB 枚举，未触发原版 CommCenter 的 QMI 请求。10B329 的重连对照在 USB 重新分配地址后遇到测试盘的系统钥匙包加载错误，未完成该轮整机复测。

从 N90 的原始 IPv4 数据通道和 N94 的 HSIC PDP 端点分别发起独立探针。两条路径均通过实际 Wisp 中继解析 `example.org` 并收到 HTTP 200。N94 的独立探针随后也完成了校验服务器证书的 HTTPS 请求并收到 HTTP 200。启用实验基带选项的启动会选择蜂窝网络，避免与原先的联网设备竞争同一中继。原版应用的 DNS 和 HTTPS 验收仍待通过。

在 Chrome 的同版冷启动中，原版复用器逐条应答新 DLCI 的 CMUX 状态通知。原版进程仍曾约每十秒退出。跟踪定位到 CommCenter 将温度通知中的 25 读作传感器编号，触发编号必须小于 6 的断言。加入编号后，Chrome 冷启动未复现连续退出。另一次原版解释器对照处理了多次温度上报并建立 PDP 会话。浏览器仍曾进入温度保护界面，随后原版 CommCenter 发出注销命令。增加其他传感器上报的对照仍复现保护界面。原版温度监控器按百分之一摄氏度传递数值，基带现以 2500 表示 25°C。锁屏信号和 Safari 验收继续进行。

N94 的 13G37 原版冷启动确认四个 PDP 接口进入通电状态。跟踪记录到原版库成功在 `AppleUSBHSICDevice` 上订阅通知。首次 USB 连接安排在订阅之后的对照完成枚举和配置，仍未出现原版 QMI 请求。

N90 的原版温度监控器将多个 PMU 传感器的异常读数用于保护判断，浏览器对照记录到保护级别 16。根据原版 D1815 驱动的热敏电阻查表和芯片校准公式补齐室温读数后，原版监控器读取到约 25°C，SpringBoard 读取的保护级别为 0。Chrome 冷启动截取了带信号格和 3G 的锁屏及带 `v86 3G` 的桌面。蜂窝数据保持在线至该轮测试结束，收发各超过 5,000 个 IPv4 包。原版 Safari 已能打开，指定 HTTPS 页面、蜂窝数据开关和飞行模式回归继续验收。

N94 的 10B329 基带布局现在按实机登记表为 3、5、7、9 和 11 号接口提供单个中断端点，并在端点 0 处理各接口自己的 CDC 封装控制请求。设备回归检查接口描述符、按链路通知和可恢复队列。用原版恢复环境重建 10B329 的测试 Data 卷并正常关机后，冷启动已枚举新描述符并启动原版 CommCenter。尚未观察到原版 CDC QMI 请求。13G37 的就绪信号和重新枚举对照已观察到原版 HSIC 回调，首次激活仍待通过。[iPhone 4s 实机 USB 登记表](https://gist.github.com/fergy/3844426)

使用原版 iOS 6 设置打开飞行模式，CommCenter 下发 `AT+CFUN=4`，锁屏切换为飞行模式。关闭后下发 `AT+CFUN=1`，锁屏恢复信号格和 `v86 3G`。该轮实际输入 `https://example.org` 后，Safari 报告未连接到互联网，基带也没有收到新的 PDP 激活命令。原版蜂窝数据开关可用，重新建立数据会话仍需验收。

N94 已接通基带的 `RESET_DET` 和状态 GPIO。10B329 的冷启动对照首次在 11 号接口发出 CDC 封装的 QMI `SYNC`，同时打开中断端点。原版驱动随后重发 `SYNC`，尚未完成该接口握手。设备测试覆盖基带启动通知、整机复位及快照恢复。13G37 使用同一硬件信号的对照已加载原版系统钥匙包，整机注册和激活仍待验收。

另一轮 Chrome 冷启动在对照 Worker 中延后入网通知，并在原版恢复射频时重报 SIM 就绪。该轮原版 Safari 完整加载了 `https://example.org`，浏览器跟踪记录到该域名的 DNS 请求和回应，以及双向 TLS 数据。打开飞行模式后，原版 iOS 断开已运行的 PDP。关闭后恢复了注册状态，Safari 再次请求仍未触发 PDP 重建。该 Worker 的时序试验未合入设备模型。

10B329 原版驱动在接收 CDC 中断通知时读取头部后的 32 位序号，用来检测丢包。基带模型已补上按接口递增的序号，并扩大中断端点包长，使这条通知能在一次 USB 事务内传完。设备回归覆盖了连续通知与快照恢复。原版 CommCenter 的同步成功仍待整机复测。


Chrome 原版 iPhone 4 对照记录到关闭飞行模式后重新执行 `CGACT` 和 `CGDATA`。复网时原版驱动先收到分组网络正在搜索，随后收到已注册和 CMUX 载波恢复。设备模型现按此顺序发送通知。发布版控制台冷启动显示信号格和 `v86 3G`，并以基带收发计数证实在线。实际打开、关闭原版飞行模式，数据会话先断开并自动重建。原版蜂窝数据开关也使会话断开并在开启后自动重建。 再次使用发布版控制台冷启动，原版锁屏显示信号格和 3G。原版 Safari 通过 Wisp 加载 `https://example.org`，显示锁图标及网页正文。新建 iPhone 4 的向导默认启用虚拟 3G，准备或重置已启用 3G 的测试数据卷时将初始飞行模式设为关闭。

10B329 原版 CommCenter 已在第 11 号 CDC 接口完成 QMI `SYNC`，然后设置数据格式和省电模式，并分配 PDS、DMS 客户端。当前已实现独立的省电模式状态、闲置定位服务复位和使用虚拟设备时钟的 DMS 时间读数。原版跟踪还发现 DMS 厂商配置读取。整机入网和 PDP 激活继续验收。[DMS 时间格式](https://chromium.googlesource.com/chromiumos/third_party/libqmi/+/refs/tags/1.34.0/data/qmi-service-dms.json)

13G37 原版恢复环境在独立 NAND 上关闭初始飞行模式，保留首次设置，并在写入受保护 Data 卷后正常关机。从该 NAND 冷启动加载了系统钥匙包，CommCenter 与 MobileActivation 均启动。HSIC 已枚举，原版路由库创建了 3、5、7、9、11 号控制接口并订阅 HSIC 通知。重新通电的对照送达设备就绪通知并完成重新枚举，仍无原版 QMI 请求。将此前测试浏览器的持久 NAND 复制到隔离的配置文件再冷启动，欢迎页的信号栏显示 `Searching…`，三个黑色矩形未复现。设置助理进入 `Connect to iTunes`，同时基带数据会话尚未建立。原版 SpringBoard 正常关机后，发布版控制台完成 NAND 刷盘并关闭。用同一块尚未激活的 NAND 直接冷启动，再次加载了系统钥匙包。首次激活和激活后的飞行模式冷启动仍待验收。

N94 现响应原版驱动对开漏基带 PMU 复位线的操作。复位期间断开 HSIC 并清空 QMI 状态，重启后通过 `RESET_DET` 和 `DEVICE_READY` 通知主机，等 `HOST_READY` 再连接 USB。回归覆盖复位时断开、重启中的快照恢复和再次连接。10B329 冷启动跟踪确认原版驱动再次枚举基带及访问 11 号接口，仍反复出现基带启动超时。部分重新枚举在分配 USB 地址后停住，原版 EHCI 驱动此时已将中断使能清零。13G37 的对照跟踪确认内核发布复位和解除复位两项事件，以及原版 CommCenter 已注册监听。该轮仍未观察到用户态复位回调或原版 QMI 请求。两版的蜂窝数据和 Wisp 验收仍待通过。

N94 的 SoC 现在把 EHCI 中断延后一个微帧（125 微秒）送达，给原版驱动留出恢复控制器状态的时间。回归覆盖挂起的中断、快照恢复和取消中断。10B329 用当前设备模型完成初次配置以及八次复位后的重新配置。该轮未再出现驱动清零中断使能，仍未观察到主要控制接口的入网请求。13G37 同一版冷启动成功枚举基带，仍未发出原版 QMI 请求。

10B329 的原版 CommCenter 反复打开 `/usr/local/standalone/firmware/Baseband/Trek/Trek-personalized.zip` 并检查同一目录，随后以 `No firmware data available` 结束基带启动。两版原版系统卷均带有 `/usr/standalone/update/Trek.Release.bbfw`，其内容与各自 IPSW 中的通用基带包一致。对 13G37 的 S3 测试盘副本只读挂载，确认有通用包，个性化 ZIP 与对应票据均缺失。

13G37 的原版 FlashlessBootController 同样在查找 Trek 目录时报告固件不可用。在独立 NAND 副本的原版恢复环境内建立目录，并链接系统卷自带的 Apple 通用包后，基带启动越过目录检查并运行 BBUpdaterPersonalized。该轮连续重试，USB 仍只到枚举和配置，未建立 QMI 控制会话。

13G37 只链接原版通用包时，原版 BBUpdater 返回错误 35（`Firmware data incomplete`）。在独立 NAND 的原版恢复环境内，将同包的六个成员原样展开到启动路径并关机，冷启动的原版更新器成功加载 RestoreDBL、EDBL、OSBL 和 AMSS。10B329 的独立 NAND 在同一路径放入未修改的原版通用包后，也越过了固件查找。两版原版更新器都在 HSIC 批量端点 1 发送 `7e07c7847e` 并等待应答。这是 Qualcomm DLOAD 的参数查询，尚未进入主控制接口的 QMI 入网阶段。[DLOAD 命令定义](https://github.com/openpst/libopenpst/blob/master/include/qualcomm/dload.h)

N94 基带已在 HSIC 批量端点回应 DLOAD 参数查询，并忽略校验码错误的请求。两版原版更新器的对照均接受该应答，继续发送 `0x0c` 读取引导器版本。设备回归、浏览器构建和应用类型检查通过。固件下载、正常 QMI 模式以及原版应用的 3G 联网仍在验证。

两版原版驱动均接受 DLOAD 引导器版本和序列号应答。报告已烧录序列号的对照中，10B329 拒绝载入未个性化镜像，13G37 查找测试镜像中缺少的 `bbticket.der`。改用空白虚拟基带后，两版原版驱动均使用各自 IPSW 的 Apple 通用固件，向 `0x20012000` 完整下载 DBL 并发出启动命令。实际收包分别为 122,916 和 123,256 字节，SHA-256 与原包完全一致。设备模型已支持跨 USB 包重组、CRC 检查、快照恢复和已知 DBL 校验。13G37 随后进入第二阶段准备，10B329 发起第二阶段传输检查。原版入网仍待通过。

用隔离的 HSIC 对照在已校验的 DBL 启动应答后发送 Sahara `HELLO`。两版原版驱动都返回 48 字节的 `HELLO_RESP`，协商到协议版本 1 和镜像传输模式。OSBL、AMSS 和正常 QMI 仍待通过。[Qualcomm Sahara 报文说明](https://github.com/torvalds/linux/blob/master/drivers/accel/qaic/sahara.c)

两版原版更新器均通过 Sahara 完整传输 OSBL 与 AMSS，四份文件的 SHA-256 与各自 IPSW 的原始成员完全一致。13G37 的原版基带启动返回成功，并在五条批量控制链路发送 QMI SYNC。10B329 的原版 CommCenter 也进入服务初始化，并在五条 CDC 控制链路发送 QMI SYNC。基带当前会按固件版本报告修订号，并根据原版 DMS 订阅发送电台模式变化。两版均未建立可用于原版应用的 PDP 数据会话。

13G37 的原版路由器在空闲 QMUX Bulk IN 读取上返回 `0xe00002d6`，随后重启基带。完成 AMSS 校验后，13G37 的基带按虚拟时钟完成空闲的短 USB 传输，让原版读取端继续等待。该传输间隔随快照恢复。

两块隔离 NAND 经原版恢复环境写入托管 APN `internet`，原生卸载、刷盘并关机。Chrome 发布构建的冷启动看到两版原版系统均把电台切到在线，10B329 的控制跟踪还记录了 DMS `Set Operating Mode` 和 WDS 承载查询。两版的浏览器样本均未建立 PDP 会话，基带 IP 收发计数为零。13G37 的浏览器轮使用写入 APN 的隔离 NAND，10B329 的浏览器轮使用 APN 对照前的隔离 NAND；10B329 的 APN 对照另外在原版冷启动中验证了电台模式及承载查询。浏览器原版状态栏 3G、Safari 经 Wisp 联网及原版开关仍待验收。

N94 QMI 已补齐 WCDMA 数据能力、NAS 网络选择偏好和 System Info 查询及订阅、SIM 文件属性与刷新订阅，以及 WDS 当前承载类型。设备回归验证了快照恢复、低功耗断开、分组承载变化和原版 10B329 使用的 CDC 通知。隔离测试盘中的 APN 仅用于对照，尚未进入浏览器的导入和准备流程。[NAS 原始报文结构](https://github.com/linux-mobile-broadband/libqmi/blob/main/data/qmi-service-nas.json)

10B329 的对照把 NAS 通知排入已挂起的 HSIC，原版 EHCI 此时停止调度，CDC 队列没有被原版驱动读取。加入 HSIC 远程恢复后，原版驱动主动完成恢复并读走了五条通知。正式模型现用 EHCI 的恢复信号和端口状态中断唤醒有待收数据的基带端口。回归覆盖了快照恢复和队列清空后的再次挂起。

10B329 的原版 NAS 注册请求未关闭默认的 Serving System 事件，13G37 的部分客户端明确关闭了该事件。模型现按 QMI 默认行为发送注册变更并遵守关闭请求。10B329 冷启动复测确认原版 CommCenter 收到 UMTS 注册通知，并继续查询网络、运营商、信号和基带状态。设备回归同时核对了关闭射频和持久低功耗的 DMS 枚举。原版 CommCenter 暂未发起 WDS Start Network，Safari 和飞行模式整机验收仍待通过。[QMI NAS 默认事件](https://www.scribd.com/document/381746890/Telit-LM940-QMI-Command-Reference-Guide-r1) [DMS 模式定义](https://github.com/linux-mobile-broadband/libqmi/blob/main/src/libqmi-glib/qmi-enums-dms.h)

10B329 原版 CommCenter 已读取托管 APN。含普通上网和 OTA 激活 APN 的对照中，电台进入在线，三条其他数据上下文仍未匹配 APN。原版的 OTA 策略检查把普通上网上下文的可用状态设为关闭。此轮未发送 WDS Start Network。

13G37 的隔离对照使用原版 Cellular 配置格式，将 APN 写入 `_wireless` 的当前主机偏好，刷盘并原生关机。原版 CommCenter 冷启动仍报告三个数据上下文缺少 APN。Chrome 冷启动约 256 秒首次报告电台在线，约 652 秒的最后取样中 IP 收发计数均为零。[Apple Cellular 配置结构](https://github.com/apple/device-management/blob/release/mdm/profiles/com.apple.cellular.yaml) [Core Foundation 主机偏好范围](https://developer.apple.com/documentation/corefoundation/kcfpreferencescurrenthost)

从此前能显示欢迎页的配对 13G37 NAND 准备独立测试盘，加入原版 Trek 固件和打开电台的原版偏好。正式网页控制台的 1.0 倍冷启动约两分钟报告电台在线，655 秒取样时仍停在启动画面，IP 收发均为零。使用同一来源的独立 NAND 副本和发布 CPU Worker，将测试时钟设为 0.65 倍，约 382 秒显示原版欢迎页，能看到五格信号。滑动并继续设置后进入 **Connect to iTunes**。此轮没有建立数据会话。

原版 13G37 的偏好跟踪确认，配对盘只含按主机保存的 Cellular 配置时，CommCenter 的读取返回空。对同源测试盘增加普通偏好文件后，冷启动在进入在线模式前后均实际读取了第一条 APN。该对照尚未观察到 WDS Start Network。10B329 的另一轮对照补入多个 APN 用途后，原版仍报告另外三个上下文缺少 APN，普通上网仍受 OTA 激活策略控制。

补入普通 Cellular 偏好文件的 13G37 配对 NAND 在 0.65 倍发布 Worker 中复测，约 476 秒出现显示五格信号的原版欢迎页。继续后仍进入 **Connect to iTunes**，原版 Home 菜单只有紧急呼叫和取消。完整观察窗口内没有蜂窝 IP 流量。同条件的 10B329 Chrome 对照报告电台在线，未看到原版可操作界面或蜂窝 IP 流量。暂保留 `utun` 和 `v86 Wi-Fi`，等待原版 3G 数据及 S4 浏览器激活验收。

原版 13G37 设置助理在点按「继续」后成功读取 OTA 激活上下文，索引为 0，并从 CommCenter 确认分组网络已附着。随后读取到数据制式 `None`，因此转到 **Connect to iTunes**，未发起 MobileActivation 请求或 WDS Start Network。仅枚举 WLAN 的对照可进入原版 Wi‑Fi 选网页。WLAN 未关联时，该页也没有蜂窝激活选项。独立 N94 探针通过 HSIC 和 Wisp 完成了 DNS 与校验证书的 HTTPS，收到 HTTP 200。

无会话时，基带的 WDS 当前承载查询现返回 `OUT_OF_CALL`，会话建立后仍返回 WCDMA。原版 13G37 只请求旧式 WDS 承载和休眠事件。隔离对照中的新版数据系统事件没有让原版驱动订阅该事件，发布构建继续使用原有 WDS 版本。旧式承载对照进入原版 CommCenter 的 WCDMA 制式处理，设置助理查询 OTA 上下文时仍收到 `None`，没有发起 PDP 会话。独立探针可通过 Wisp 到达 Apple 的激活 HTTPS 端点。[QMI WDS 事件与承载查询](https://pdfcoffee.com/telit-lm940-qmi-command-reference-guide-r1-pdf-free.html)

原版 10B329 的普通数据上下文在电台上线后仍返回 `-2`，受 OTA 激活期间的数据策略限制。使用 10B329 对应 CDC 控制接口的独立探针，经 HSIC 和 Wisp 完成了 DNS 与校验证书的 HTTPS，收到 HTTP 200。写入 OTA APN 的整机对照中，原版电台已上线，尚未出现 Setup Assistant 的 OTA 激活请求或原版应用的 IP 收发。

13G37 原版 CommCenter 已将全局制式设为 WCDMA，同时给每个分组上下文缓存了 `None`。原版漫游策略在三项配置标志均关闭时读取 `_wireless` 的 `InternationalRoamingEDGE`。只把这一项合并到隔离 NAND 的原版偏好后，恢复环境卸载、刷盘并正常关机。浏览器冷启动时，在线 OTA 上下文的制式从 0 变为 3，表示 WCDMA。已有偏好通过合并保留。新建蜂窝测试 Data 卷时，原生准备工具会在缺少系统种子偏好的情况下写入该选项。

Chrome 中的原版 13G37 欢迎页和 **Update Completed** 页显示五格信号和 **3G**。继续后，原版设置助理通过蜂窝能力判断并调用 `_startActivation`。原版崩溃报告将主线程的 `SIGABRT` 定位到蜂窝激活分支构造运营商标识字典的调用。该轮没有 `WDS Start Network` 或蜂窝 IP 收发，也未取得激活记录。10B329 的同类漫游偏好对照已核实 SpringBoard 和 CommCenter 在运行，面板仍未显示可交互的设置流程，普通数据上下文仍受 OTA 策略限制。

N94 模型将 HSIC 端口重新枚举与基带 PMU 重启作为两类硬件事件处理。端口复位清除地址和传输队列，保留电台注册和 PDP 会话。PMU 重启清除固件运行状态和 QMI 会话。设备回归覆盖了这两类事件。Chrome 另一次跟踪捕获到原版驱动主动拉低基带 PMU 复位线，后续又从原版固件启动，周期性的掉线仍在整机验证范围内。

只读跟踪确认原版 Setup 收到的 `CTCarrier` 对象存在，`mobileCountryCode` 和 `mobileNetworkCode` 均为空。另一组原版 Carrier Lab 支持的测试号段已通过基带被客体读入，继续时仍得到相同结果。测试 Data 卷的生成流程现为蜂窝对照提供本地 APN 和原生漫游偏好。13G37 恢复环境已在隔离盘写入种子，原生卸载、刷盘和关机均通过。

第一次用新建 Data 卷冷启动时，原版 BBUpdater 报错 35（固件内容不完整）。配对 System 卷的 Trek 链接指向 Data，格式化清除了六个链接目标。蜂窝测试准备模式现在从配对 System 卷内的原版 `Trek.Release.bbfw` 复制六个组件。13G37 原版恢复环境在独立 NAND 上完成复制、种子写入、刷盘和 D1881 关机。10B329 则在原版恢复环境中从 HFSX 种子写入相同的无线电、APN 和漫游偏好，随后正常关机。

在新建 13G37 Data 卷的浏览器跑测中，原版系统重新完成 Trek 启动，欢迎页显示五格信号和 3G。原版设置助理接受语言和地区的触控输入，随后显示正在激活并选择蜂窝激活引擎。跟踪仍捕获空的订户 MCC 和 MNC，随后在构造运营商标识字典时抛出 Objective-C 异常。未观察到原版 WDS Start Network 或 Apple 激活请求。使用已有配对盘的独立只读跟踪同时确认，CommCenter 曾报告原版 SIM 初始化完成，后续提交给订户回调的 MCC 和 MNC 仍为空。

在 13G37 的独立基带对照中，向原版驱动报告未配置的测试基带状态后，CommCenter 在读取该响应时触发原版断言并重启。本轮没有恢复订户标识，正式基带保留原有响应。10B329 的 `lockdownd` 与项目 iPhone 4 离线准备所用的二进制逐字节一致。隔离的 4s 测试盘复用了现有本地准备流程，经原版恢复环境写盘、刷盘并关机。带钥匙包的测试盘冷启动通过系统钥匙包初始化，随后启动原版用户态服务。

13G37 的另一块隔离诊断盘在设置助理中省略空的运营商字段。该诊断保留原生 MobileActivation 会话创建和票据验证。原版重试通过蜂窝路由进入激活引擎，界面显示无法联系激活服务器。读取设置助理收到的原生错误对象后确认，`com.apple.MobileActivation.ErrorDomain` 的错误 `-2` 来自 `createSessionInfoWithCompletionBlock:`，详细原因是无法加载 `/System/Library/Caches/apticket.der`。诊断盘和检查过的本地 13G37 引导介质均缺少该文件。该轮没有 `WDS Start Network` 或客体 DNS/HTTPS 流量，因此没有 Apple 服务端激活结果。整机仍须使用与测试设备匹配的 Apple 签名恢复票据完成真实激活，再以同一 NAND 验证飞行模式冷启动。[Apple 软件授权与设备个性化](https://support.apple.com/guide/security/secure-software-updates-secf683e0b36/web)

10B329 的离线测试盘在浏览器运行了约 622 秒客体时间。`backboardd` 与 `SpringBoard` 均加载了本地图形桥，原生方法钩子已经安装，检查时两个进程均无 GLES 上下文和可显示的窗口缓冲。按下 Home 后面板仍是黑屏。原生报告记录了 `assetsd` 多次在 `0x3b40700c` 异常退出，尚未建立与黑屏的因果关系。此次观察窗口电台未进入在线，也没有发起 WDS 会话。锁屏、Safari 经 Wisp 联网和飞行模式的整机验证仍待完成。

10B329 中 `assetsd` 的重复故障地址经当次 dyld 缓存滑移换算到文件偏移 `0x0a6de000`，对应原始固件的一张全零页。在隔离 NAND 中用原版恢复环境显式重写了从固件核对过的 1,396 张零页，随后原生关机。浏览器冷启动后，原版 SpringBoard 实际显示锁屏，原版合成器完成了超过 790 次画面交换，检查未重新抓到此前的 `assetsd` 异常。锁屏左上角仍显示 `Searching…`，Home 和电源键可以唤醒面板，原版滑动解锁尚未通过。该轮 10B329 原版驱动暂停 HSIC 后断言基带 PMU 复位，随后反复报告 `forcePower` 超时。抓取窗口内未达到 DMS 在线或 WDS 数据会话，因此 Safari 和飞行模式尚未验收。完整 System 卷恢复路径已包含向原版 FTL 写入全零块的步骤。

同一块 10B329 锁屏盘的只读检查发现，已恢复的 System 卷缺少 CommCenter 查找的 `/usr/local/standalone/firmware/Baseband/Trek/Trek-personalized.zip`，也无法打开通用包的原始路径。在独立副本上通过原版恢复环境向 Data 写入配对引导介质里的 `Trek.Release.bbfw`，在驱动查找位置创建符号链接，卸载两个卷并原生关机。原包 SHA-256 为 `c9e5f2bd91b9e8563eda2fd861788a1c24a6c41de23328cb52159e83a59504ed`。Chrome 发布 Worker 从这组介质冷启动，原版锁屏显示五格信号和 **3G**。观测到客体时间 860 秒时电台仍在线，蜂窝数据会话未启动，发送与接收计数均为零。独立 CDC/QMI 探针经同一 Wisp 中继访问 example.org，通过 TLS 证书校验并收到 HTTP 200。

10B329 的媒体故障也经过原版线程调用栈核实。SpringBoard 等待 Fig 的远程调用，mediaserverd 的主线程阻塞在 `cmsmUpdateAirtunesPortListeners` 的互斥锁，另一个线程在 VirtualAudio 的属性查询中等待互斥锁。超时后媒体服务收到 `FigRPCTimeout_server` 请求，自行发送 SIGKILL。仅关闭“锁定声”的对照仍捕获到相同的媒体服务退出。此时滑动解锁与原版 Safari 的蜂窝请求仍待验证。

在单独的 10B329 副本上，把 VirtualAudio 从 HAL 插件扫描目录移出，并关闭锁屏音效。观测窗口内没有再次捕获媒体看门狗的 SIGKILL，屏幕仍停留在锁屏。滑动生成 47 帧，原版驱动取走全部帧，`MTSimpleEmbeddedHIDManager` 记下最后的时间 140.501 秒，与客体时钟相符。原版 backboardd 的输入线程曾阻塞在 AppleHDQGasGaugeHID 到 UART 的同步调用。另一块副本从设备树省略未实现的电池计量设备后，输入线程回到 Mach 等待，但原版滑块仍未移动。音频和设备树调整均为隔离诊断。两次对照还观察到客体主动重启基带，从在线或已枚举状态退回离线。

BackBoard 的原版输入路径把拖动转换为 `0x0bb9` 手指事件，位置从约 (50, 423) 移到 (203.5, 423) pt，随后发出取消事件。另一次短滑动可在真实 LCD 输出中把滑块推到右侧，当前仍未验收到主屏。基准 NAND 大小为 18,408,800,256 B，对应旧版 PPN 布局。复制并扩展到 18,426,101,760 B 后用发布构建冷启动，原版 `AppleARMBacklight` 记录已找到 CLCD 服务。扩展只为原有两颗 NAND 追加 NVRAM 区，原始盘仍可作为对照。

采用追加 NVRAM 区的副本在发布 Worker 中，从客体约 166 秒到 307 秒连续报告 DMS 在线。原版背光可启停，SpringBoard 仍反复阻塞在 `FigPlayerRemoteClient_Register`，同期 mediaserverd 阻塞在 `cmsmUpdateAirtunesPortListeners`。在静音及省略未实现计量设备的对照中，两个进程均到达原生事件循环。该轮仍发生 HSIC 掉线，进入熄屏后 GPIO 0、1 被原版驱动屏蔽，Home 和电源键的释放边沿留在模拟器队列。原版设备树另把这两个按键的唤醒状态接到 D1881。此次尚未建立经过 WDS 的整机数据会话，Safari 不能作为已通过的验收项。

对追加 NVRAM 的 10B329 基准盘按原版 `pthread_mutex_lock` 的布局读取了两个锁的所有者，并与内核线程 ID 交叉核对。mediaserverd 的主线程 0x24b4 持有属性查询线程 0x24b8 所等待的锁，后者也持有主线程所等待的锁。限制原版内核只调度一个核心后，SpringBoard 仍重启。省略蓝牙设备或仅将 AirTunes HAL 插件移出加载目录也未解除等待。单独移出 VirtualAudio 并关闭锁屏音效的对照，媒体服务越过初始化并进入原生事件循环。

10B329 的本轮 CommCenter 已命中原版 APN 列表处理。OTA 激活策略为普通上网上下文 `0x1` 多次报告 `allowed=0`。相同启动窗口的 QMI 跟踪没有 WDS Start Network。用原版恢复环境只读检查该副本，两条标准 Lockdown 路径均返回 ENOENT。独立探针先前已通过 Wisp HTTPS。后续优先完成 SpringBoard 的原版主屏验收。

使用 18,426,101,760 B 的 10B329 NAND，在原版恢复环境移出 HAL 扫描目录内的 VirtualAudio 插件，并关闭 SpringBoard 的锁定声。Chrome 发布 Worker 使用这份只读镜像及配对的引导盘，独立冷启动两次。两次均在测试标签页位于前台时，从原版锁屏滑入主屏并从 Dock 打开原版 Safari，状态栏显示 3G。首次完成解锁约在客体时间 152 秒，第二次约在 250 秒。原版 SpringBoard 在两次运行中均保持 PID 68，首次解锁后采样显示 SpringBoard 和 MobileSafari 主线程均已进入 UIKit 事件循环。首次在 Safari 输入地址时媒体服务曾重启，SpringBoard 仍在运行。这些调整仅写入测试镜像。

第一次在 Safari 点按地址栏后，原版界面弹出 `Could not activate cellular data network`。复测启动 Safari 后，基带仍报告 DMS 在线，数据会话保持未启动，收发计数均为零。原版 Safari 的 3G/Wisp 网页加载仍等待普通数据会话能建立后验证。

第三次冷启动使用沿用前述两项调整的 NAND 副本，并在原版恢复环境写入 `com.apple.preferences.sounds.plist` 的 `keyboard=false`。原版 SpringBoard 在客体约 189 秒完成滑动解锁。用 Safari 的屏幕键盘输入 `example.org` 并点按 Go 后，Safari 进入 Loading 并弹出同一个蜂窝数据激活报错。提交后的样本仍为 SpringBoard PID 68、mediaserverd PID 21、MobileSafari PID 120。启动到采样期间只出现一次 mediaserverd 的启动记录。基带在线，提交窗口内无 WDS Start Network，收发计数仍为零。保留了这份关闭键盘声的镜像和 Safari 提交后的截图。

使用同一只读 10B329 NAND 的原始构建对照中，AppleUSBEHCI 在异步完成中断之后仍观察到已移除的队列头位于 ASYNCLISTADDR，随后捕获了 CommCenter 重启。现在 EHCI 在活动的异步队列上跟随横向链接，进入仍有效的环后才确认 Async Advance。设备回归覆盖从已摘除队列头切换到剩余环再确认中断。发布 Worker 复测中未复现该条队列头警告，原版仍出现过 HSIC 重试，随后成功入网并显示 3G。原版 Safari 提交 `example.org` 后仍报蜂窝数据激活失败，基带计数为零。[EHCI 规范 4.8.2](https://www.intel.com/content/dam/www/public/us/en/documents/technical-specifications/ehci-specification-for-usb.pdf)

临时 NAND 经过原版恢复环境核实，原托管 APN 使用合并的 `513` 用途。将普通上网和 OTA 激活改为两个独立条目后，发布 Worker 再次冷启动、显示 3G 并打开原版 Safari。提交 `example.org` 后仍无 WDS Start Network，基带没有收发客体 IP 包。同期同一 Wisp 中继的独立 N94 10B329 CDC/HSIC 探针完成了 DNS 和校验证书的 HTTPS，并收到 HTTP 200。

用分项 APN 的只读诊断构建观察原版 CommCenter 查询 Lockdown 的返回值。26 个票据查询样本全部返回无票据，普通上网上下文的 16 个有效策略样本均返回 `allowed=0`。在另一独立副本中恢复 10B329 的 Apple 签名 `lockdownd`，校验散列、核对受影响的八个系统扇区，并移走离线设置助理偏好。原版恢复环境刷盘并正常关机。该副本用于验证原版激活流程。

原版设置助理从滑动欢迎屏进入语言和地区选择，随后通过 3G 启动 OTA 激活。QMI WDS 启动成功。两次尝试均通过同一 Wisp 解析 `albert.apple.com`、建立到 443 的 TCP 连接并收到 Apple TLS 1.2 证书链。客体在发出 ClientKeyExchange 前关闭了连接，设置助理报告无法联系激活服务器。连接所用链根是 DigiCert Global Root G2，原版 10B329 的 `securityd` 内置根中没有它。主机使用相同链验证域名成功。[Apple 公布的服务器证书链](https://valid-gr2-rsa.apple.com/)

在隔离副本的用户信任库中加入同一张公有根证书后，保持原版校验流程，地区选择与前次一致。首次尝试和原版设置助理的 Try Again 重试均启动了 WDS 会话，经 3G/Wisp 完成 TLS 1.2 握手，双向交换了应用数据。原版 Setup 两次均从 Apple 的响应显示 Activation Error，界面报告无法完成激活请求。客体解析到的错误页面没有激活确认或可用的具体错误码。这份测试 NAND 未获得有效激活票据，原版 Safari 的普通数据会话仍未通过验收。

在 iPhone 4 的同源离线 NAND 上重新跟踪冷启动。引导记录确认该盘使用本地离线设置。原版 launchd 将进程记入 CommCenter 沙盒，加载的实际程序是 `CommCenterClassic`。在客体 104.749 秒，N90 接受普通上下文 1 的 `AT+CGACT=1,1`。19 毫秒后接受同一上下文的 `CGDATA` 并打开原始 IP 通道，约 1.4 秒后已经收发 IPv4 包。原版程序只有一处 `lockdown_copy_value` 调用，读取的是 `ActivityURL`。本轮五次捕获到该调用返回对象，首个返回样本在建链约 29 秒后。4s 加载的是另一份原版可执行文件 `CommCenter`，跟踪到 `DeviceHasExistingTicket` 返回无票据后，普通上下文 1 的 OTA 策略返回 `allowed=0`。两条路径的差异发生在普通数据会话建立之前。

4s 的跟踪进一步定位到原版 CommCenter 通过 QMI BSP 查询调制解调器的业务状态。基准运行中三次 `Get Postponement State` 均收到不支持的应答。诊断原型通过 TLV 3 报告虚拟基带的本地业务状态和未发送票据的结果。原型两次成功应答后，原版程序采到了业务状态 0。该轮采到的 49 次 Apple 票据查询均返回无票据。旧记录中一次 `type=1, allowed=1` 来自只按虚拟地址归属的采样，已在后续跟踪中排除。

原版 CommCenter 的 BSP 初始化还读取芯片型号和序号。`Get Chip ID and Serial Number` 的 TLV 1 包含两个小端 32 位值。型号使用 10B329 Trek 固件清单的 MDM6610 芯片编号 `0x5a00e1`，虚拟熔丝值沿用 DLOAD 查询中返回的零。原版 CommCenter 接受了诊断原型中的两次读取，并在后续初始化中将射频切换为在线，状态栏显示 3G。回归覆盖芯片应答的 TLV、拒绝带额外参数的读取，以及读取前后保持未启动的数据会话。

带两项 BSP 应答的试验构建在 0.5 倍客体时钟冷启动。芯片查询成功两次，业务状态查询在客体 149.696 秒成功，初次 Safari 提交 HTTPS 网址时射频仍为 `Offline`。由原版设置开关飞行模式后，CommCenter 发出 DMS 模式切换，虚拟基带进入 `Online` 并返回 NAS 服务系统。客体状态栏变为 `No Service`，普通 WDS Start Network 和目标站点 IP 包仍为零。重发虚拟基带当前的注册通知也未恢复客体服务。该轮原版 Safari 显示无法连接互联网。

同一只读介质的诊断对照在 BSP 业务状态应答中追加 TLV `0x19`，报告虚拟测试网的运营商 OTA 配置服务已停用。原版成功接收应答，飞行模式重连后虚拟射频进入 `Online`。原版设置确认蜂窝数据、3G 和数据漫游均打开。状态栏仍显示 `No Service`，Safari 重试后的 WDS 建链和目标报文计数为零。

在隔离对照中让虚拟射频从冷启动起处于 `Online`，原版仍未完成入网。虚拟基带向已登记的 UIM 客户端重报 SIM 状态，再向 NAS 客户端依次报告搜索和注册，Safari 重新加载 `https://example.org` 后依旧没有 WDS Start Network 和目标站点报文。试验中的 BSP 业务状态应答伴随原版启动后无法入网，已从正式设备模型撤回。正式模型保留了已验证的芯片查询修复。

重新构建正式 Worker 后，0.5 倍时钟复测在客体约 108 秒滑动解锁。BSP 芯片读取成功两次，CommCenter 自行发送 DMS 在线命令，客体约 150 秒进入 3G，无需切换飞行模式。原版 Safari 提交 `https://example.org` 后弹出 `Could not activate cellular data network`。WDS Start Network 次数和基带 IP 收发计数均为零。基于同一正式设备模型的独立 CDC/HSIC 探针经 Wisp 通过目标站点证书校验并收到 HTTP 200。

重新核对 10B329 原版 `server_CTGetPacketContextActiveByType` 后，确认旧的单次 `type=1, allowed=1` 无效。`Controlling dataAllowed to be for OTAActivation` 只在基带激活条件未通过的回退分支打印，日志实参中的 `allowed` 由 `type == 0x200` 直接生成。新跟踪同时核对指令位置和格式字符串地址，普通上网 `type=1` 的有效回退样本为 `allowed=0`。

跟踪点延伸到原版的 PDP 索引查询、最终结果和 WDS 发送。正式模型的 3G 窗口内，原版查到类型 `1` 配置了 PDP 索引 `0`。在 OTA 激活和运营商业务控制分支之后，查询结果是 `-2`。没有进入 WDS 发送，Safari 复现蜂窝数据网络激活报错。静态检查还确认 `DeviceManagement` 分支在运营商业务制备条件未通过、相关配置存在时限制普通数据。引导介质中测试 PLMN `00101` 对应系统自带 `CarrierLab.bundle`，其原始 `carrier.plist` 无该配置字典。运行时还需确认该分支的配置来源。

基带补全测试订户元数据。DMS Get MSISDN 返回 `NotProvisioned`，对应没有分配电话号码的测试 SIM。10B329 原版号码查询回调会处理该状态，原先的 `Unsupported` 则走记录错误后退出的分支。NAS Get Home Network 和在线 Serving System 应答明确报告 `001-01` 是 3GPP 网络，MNC 为两位。回归核对这三项应答和离线注册状态。[libqmi DMS 错误枚举](https://github.com/linux-mobile-broadband/libqmi/blob/main/src/libqmi-glib/qmi-errors.h) [libqmi NAS 应答定义](https://chromium.googlesource.com/chromiumos/third_party/libqmi/+/refs/tags/1.34.0/data/qmi-service-nas.json)

沿用虚拟基带本地业务制备状态的 BSP 对照，原版普通上下文的策略检查通过，共五次返回 PDP 索引 `0`。飞行模式重连后，虚拟电台在线，NAS 服务系统读取成功，原版状态栏仍显示 `No Service`，设置的运营商名称不可用。两次对照均未进入 WDS 发送路径。普通上下文的策略检查和原版认可的蜂窝网络注册是两项独立条件。

正式基线发过一次无参数的 DMS `ExitNoServiceState`，本地业务制备对照没有发出该命令。正式模拟器补上该应答，DMS `Set Operating Mode` 继续负责控制射频。原版运营商选择页触发 NAS `Network Scan`。扫描应答补上后，原版列出本地 WCDMA 运营商 `v86`。点选后原版发送 NAS `Initiate Network Register`，手动目标为 `001-01`，制式为任意。模拟器补上了对本地网络的选择、查询和注册状态通知。[libqmi NAS 扫描与注册定义](https://chromium.googlesource.com/chromiumos/third_party/libqmi/+/refs/tags/1.34.0/data/qmi-service-nas.json)

运营商选择的隔离对照中，原版收到了选网成功应答，并进入 NAS 注册通知处理。状态栏仍显示 `No Service`，Safari 重载目标网址后无 WDS 请求和客体 IP 报文。新版正式模型的冷启动自动进入 3G，原版 CommCenter 在处理 NAS 通知时将 `Data Attached` 重新计算为 `true`。该轮没有发出 `ExitNoServiceState`，说明自动连接无需该命令。随后 Safari 触发的普通类型查询仍因 OTA 限制五次返回 `-2`，界面显示蜂窝数据网络激活失败。新版的独立探针通过相同 Wisp 完成 DNS 和校验证书的 HTTPS，收到 HTTP 200。

新版正式模型也通过原版设置的手动选网复测。NAS 扫描和手动注册各成功一次，原版在 `v86` 行显示选中标记并保持 3G。原版 Safari 重载 `https://example.org` 后报告 `A data connection is not currently allowed`。本轮普通 WDS 请求和目标站点报文均为零，端到端验收未通过。


### 2026-11-27：原版激活请求与 FairPlay 签名

在一份隔离的 10B329 NAND 上恢复 Apple 签名的原版 `lockdownd`，沿用公有 DigiCert 根证书信任库。原版设置助理经 3G/Wisp 完成 TLS 并收到 Apple 的通用 Activation Error。完整请求显示 `ActivationInfoComplete=false`，`ActivationInfoErrors` 为 `Could not sign with necessary certificate`，且缺少 `FairPlaySignature` 和 `FairPlayCertChain`。按原版进程、调用参数和同一栈指针核对，`lockdownd` 在 `0x10F48` 调用其内置签名函数 `0x25634`，两次均在 `0x10F4C` 返回 `-42052`（`0xFFFF5BBC`）。独立 OpenSSL 检查确认请求的 CSR 自签名正确，失败发生在 FairPlay 签名层。

BSP 芯片身份查询存在一个独立的字段顺序错误。原版 `CommCenter` 在 `0x2A0C76` 先读取并倒序保存第一个 32 位值作为基带序号，再在 `0x2A0CC4` 读取第二个值作为芯片 ID。旧模型把两者写反，实际请求因此显示 `BasebandSerialNumber=005a00e1`、`BasebandChipID=0`。修复并冷启动后，原版请求正确报告空白虚拟熔丝序号 `00000000` 和 MDM6610 芯片 ID `0x5A00E1`。

10B329 恢复设备树的 `/product/product-id` 也是全零。该 build 原版 N94 iBoot 在 `0x9FF1B4F2` 调用 `0x9FF27750`，取得 `0x9FF4154C` 的 20 字节机型标识并复制到设备树。直接引导现补上同一行为，仅填充长度为 20 的全零占位；已有非零标识保留。该值是机型数据，不是另一个设备的序列号或密钥。

补齐产品标识后的同盘冷启动，原版 FairPlay 签名函数返回 `0`。按进程页表重组的原版请求为 `ActivationInfoComplete=true`，包含 128 字节签名和 2812 字节证书链。用链中原版 iPhone FairPlay 证书的公钥独立验证 `ActivationInfoXML` 的 RSA/SHA-1 签名成功。此步骤无需外部 FairPlay 私钥或替换签名器。

Apple 对签名成功请求的回复改为 **Device Unknown**。该请求中的 `SerialNumber` 和 `ModelNumber` 仍为空，`UniqueChipID=0`，`UniqueDeviceID` 为 40 个 `f`；本轮没有取得激活记录。不能把机型标识修复或传输成功记为 Apple 已激活。原版 Safari 的普通蜂窝数据端到端验收仍待完成。

`node tests/ios/boot-tree.mjs`、`node tests/ios/n94-baseband.mjs` 和 `node tests/ios/devices.mjs` 通过，正式 `cpu-worker.js` 构建无编译错误。修复后的独立 N94 CDC/HSIC 探针仍经同一 Wisp 对 example.org 完成证书校验并收到 HTTP 200。原版请求、响应、签名验证和截图的本机证据保存在 `n94-ios6-3g-20261126/activation-20261127/`。完成激活诊断后删除本轮 NAND 副本，后续 Safari 对照复用只读主屏基线。

补齐产品标识和芯片字段后的本地业务状态对照复用只读主屏基线。在运行时为 BSP `Get Postponement State` 提供 TLV 3 `[0,0,2,0]` 和 TLV `0x19` 的 `kActivationModeBypass=2`，原版成功接收一次。原版飞行模式开关使 DMS 从低功耗转为在线，系统仍显示 **No Service**。普通上网类型的有效 PDP 查询返回索引 `0`，但没有 WDS Start Network。原版 Safari 使用屏幕键盘提交 `example.org` 后显示未连接互联网，目标 DNS/TCP 报文和基带 IP 收发均为零。该业务状态应答只用于运行时诊断，未纳入正式模型；这轮没有新建 NAND 镜像。Apple **Device Unknown** 和原版 Safari 端到端验收仍未解决。


### 2026-11-27：隔离普通数据激活策略

在保留的原版主屏基线上建立一组隔离 boot/NAND。CommCenter 查询路径的两处 BL（`0x7FF24`、`0x80170`）仅对普通类型 `1` 返回本地数据许可；其他类型尾调用原谓词，保留原参数、SP 和 LR。原版普通 PDP 索引由 `-2` 变为 `0`，但这两处修改本身没有触发 WDS。16 个实际执行的 Thumb 机器码用例核对了分支范围和寄存器保留。

可选的前台 UIKit 诊断 App 从原版主屏手动打开，调用原版 CoreTelephony 普通 PDP 0 断言 API。原版返回 CTError `0/0` 并成功持有断言，CommCenter 进入根据断言激活 PDP 的路径。此前守护进程启动实验已撤回，曾导致启动问题的 launchd.conf 不在当前盘中；rc.server 备用方案被自动审批拒绝且从未执行。前台 App 安装不修改系统启动入口。

扩展只读采样核对到实际 `_SetPacketContextActive` 请求：ID `0`、active `1`，专用标志全为零。`0x7B9A0` 调用 `0x29F4A0` 后返回 `0`，随后 `0x7BAFE` 使用格式串 `0x721B2C` 记录类型掩码 `0x1` 因基带激活状态 `false` 而不支持。该检查早于先前观察的后段业务制备检查，解释了普通 PDP 索引已经有效却仍未发出 WDS 的现象。

第三处本地策略只允许 PDP 0 且 tethering、provisioning、OTA 和 mask-0x1000 标志均为零的调用返回许可。其他调用保留原谓词，不改变设备对 Apple 的激活身份。新增 24 个实际机器码执行用例通过，核对普通与专用用途分支以及原参数、SP 和 LR。

第三处策略的运行时对照使原版 CommCenter 成功发出普通 WDS Start Network，并成功读取 Runtime Settings。HSIC 应答和通知队列随后为空，表明客体已取走消息。该轮原版 Safari 仍显示未连接互联网，基带 IP 收发均为零，不能记为端到端成功。同一策略写入隔离盘后的冷启动直接 Safari 对照也能建立 WDS，无需前台 App 先持有断言，但仍没有客体 IP 报文。

Device Unknown 的身份来源进一步定位到原版 MobileGestalt：序列号读 IOPlatformExpertDevice 的 IOPlatformSerialNumber，型号读 model-number，ECID 读 /chosen/unique-chip-id，这些恢复树字段仍为空或零。40 个 f 的 UDID 是原版计算失败的回退值，计算还需要 Wi-Fi/蓝牙 MAC 及按 UDIDVersion 选择的 ECID 或 IMEI。Apple 后端没有指明单个错误字段；现有证据不能把某一个字段单独认定为官方拒绝原因。

只读原版 SystemConfiguration 对照解释了最后一处阻断：`pdp_ip0` 已有 `192.168.86.100`，服务 DNS 已有 `192.168.86.1`，但运行时服务 `Available=false`、`PrimaryRank=Never`，全局 IPv4/DNS 均未发布，默认路由可达性为零。原版 `0x7E0F0` 接收接口索引 `0`、requestedAvailable `1`，在 `0x7E18E` 调用激活谓词后返回 `0`，`0x7E1B6` 使用格式串 `0x720727` 明确记录因基带未制备或激活而强制隐藏数据服务。下游 `0x38E6A` 因此把服务主路由优先级设为 Never。

第四处策略仅对当前快照的普通接口索引 `0` 且 requestedAvailable 恰为 `1` 返回许可，其他接口及显式不可用请求尾调用原谓词；下游原版无线电和漫游检查保留。新增 16 个实际 Thumb 执行用例通过，四处策略共 56 个用例。901 个受影响的压缩资源分叉扇区全部先校验再写入，经原版恢复内核 flush、卸载和 D1881 shutdown PASS。最终 CommCenter SHA-256 为 `af54d13e11681014f9cafc2c94dd9d458e7e4d81d95deb13f56b768f2d263683`。

四处策略持久化后，使用正式 `build/v86-arm64.wasm` 冷启动，直接通过原版屏幕键盘让 Safari 打开 `http://example.org/`。该次启动没有运行前台诊断 App 或调用 PDP 断言 API。原版成功发出一次 WDS Start Network、读取 Runtime Settings、经 HSIC/Wisp 完成 example.org DNS 往返，并在客体时间 162.565 秒发出带 `Mobile/10B329 Safari/8536.25` User-Agent 的 `GET /`；162.664 秒收到 `HTTP/1.1 200 OK`。状态栏显示 3G，Safari 标题为 Example Domain，正文完整可见。此项普通数据端到端验收通过；这次验收使用 HTTP，没有把独立探针的 HTTPS 成功当作原版 Safari HTTPS 证明。

页面验收后才手动运行前台 App 的只读检查，确认全局主接口为 `pdp_ip0`、全局 DNS 为 `192.168.86.1`、普通服务 Available 为 true，默认路由可达性 flags 从零变为 `0x50003`。同次稳定 3G 下原版 MobileGestalt 仍返回空序列号、空型号、ECID 0 和 40 个 f 的 UDID，但 IMEI 已能读取为本地测试值 `000000000000018`，与 `src/apple/cellular_sim.js` 一致。ICCID/IMSI 的两个长名称查询返回 NULL；未确认这些名称是受支持的 MobileGestalt 键，故不据此断言 SIM 数据不存在。此前签名请求缺少这些字段仍是兼容性线索。Apple 的 Device Unknown 没有字段级错误码，原始设备身份缺失仍未修复，也没有获得 Apple 激活记录。

镜像、启动入口、机器码用例和验收证据保存在 `n94-ios6-3g-20261126/ordinary-data-20261127/`。`safari-acceptance.json`、`cold-four-native-trace.json`、`cold-four-network-identity.json` 和 `safari-example-org-3g.png` 对应本次真实冷启动。保留唯一有效的 `boot-ordinary-isolated.img` / `nand-ordinary-isolated.img`；临时服务路径仅为同一文件的符号链接，没有另存一份 NAND。`launch.sh` 启动本地只读测试入口 `http://127.0.0.1:8260/test.html`。弃用 NAND 及完成测试的恢复镜像已删除，见 cleanup.json；原始基线保留。

### 2026-11-27：WLAN 硬件与 3G 后端分离

恢复 BCM4330 的 USB 枚举、OTP、固件上传及原版控制接口，系统启动时独立于虚拟 3G 选项提供 WLAN。HSIC 第三端口、GPIO 31 DEVICE_READY 与 GPIO 47 HOST_READY 属于 WLAN；第二端口及原有基带 GPIO 继续服务 3G。无线电控制和空扫描由 BCM4329/BCM4330 共用本地控制实现，没有虚拟 AP、成功关联或 net0 收发路径。旧 WLAN 联网快照仍要求冷启动，新硬件快照保留待完成握手、控制应答和中断。

10B329 原版 WLAN 驱动识别出本地 MAC 并上传固件。TRX 声明长度为 240,070 字节，实际上传为 242,458 字节；原模型把 TRX 长度当作整个上传上限而拒绝后续尾部，现对完整传输使用 2 MiB 上限并报告实际字节计数。正式构建冷启动后，原版日志报告 `setupFirmware(): Succeeded` 与 `setupDriver(): Succeeded`，无线电已启用，扫描结果为空，未关联。原版 Safari 的 3G 共存复测结果见本轮验收记录。

iOS 6 的原版扫描器使用 `iscan` / `iscanresults`，已补齐增量扫描完成与零 BSS 结果应答；设备用例及原版扫描器运行时对照通过，正式运行文件包含同一实现。WLAN 无线电开启且未关联时，原版 Safari 经普通 3G PDP/HSIC/Wisp 对 example.org 发出请求，在客体时间 175.528 秒收到 HTTP 200 并显示正文，3G 共存验收通过。本轮复用既有只读镜像，没有新增 NAND 副本；日志、截图及验证边界见 `n94-ios6-3g-20261126/wlan-hardware-20261127/acceptance.json`。

### 2026-11-27：从创建向导生成 iPhone 4s iOS 6 NAND

设备选项按 iPhone 4 iOS 6.1.3、iPhone 4s iOS 6.1.3、iPhone 4s iOS 9.3.6 排列。N94 的 10B329 现在与 N90 一样经过 IPSW、密钥、名称、NAND 和摘要步骤；向导生成并保存独立的引导介质与 packed PPN NAND，默认提供 WebGPU 与虚拟 3G 选项。13G37 保留原有的引导介质准备流程。

系统改动保存在内存稀疏覆盖层中，原版系统卷只提取一次。临时恢复 ramdisk 使用项目自行编译的 ARMv7 PID1，经原版 PPN FTL 完成格式化、所有系统页（包括全零页）、初始 Data、LwVM 表的写入与原生 flush/shutdown。该程序不进入日常启动系统。内核严格核对原版 10B329 指纹，仅向本地信任链增加本轮准备的签名代码。导入失败或取消时清理两个目标镜像。

首次完整对照复现 VirtualAudio 的原版媒体互斥等待及 SpringBoard 重启。N94 准备阶段将 HAL 内的 VirtualAudio.plugin 等长改名为 VirtualAudio.v86off，保留包内容，并更新目录项、线程项和索引键；相邻目录顺序必须保持。Data 中关闭锁定声和键盘声，沿用本地离线设置准备。这些兼容处理用于稳定界面，不代表 Apple 激活成功或普通 3G 数据已获许可。

最终验收通过真实向导读取本地 iPhone4,1_6.1.3_10B329_Restore.ipsw 和密钥，原生恢复后直接以保存配置冷启动，没有初始快照或运行时客体代码修改。默认时钟 rate=1；约 150 秒看到完整原版锁屏、滑动解锁和相机控件。客体约 92 至 202 秒，backboardd PID 15、mediaserverd PID 21、SpringBoard PID 68、assetsd PID 85 均保持不变。通过正常 Home 键维持唤醒，未把滑动解锁或联网作为本次验收项。

本地证据位于 build/iphone4s/create-ios6-20261127/：lock-screen-review.png、lock-screen.png、created-config.json、acceptance.json、stability.json 和 cleanup.json。失败、取消及旧媒体诊断镜像均已删除；只保留最终 VM 的启动介质与 NAND，以及两个 JSON 磁盘记录。新增合成 HFSX 目录改名、稀疏覆盖、PPN 初始表、异步 IOP 完成和分段恢复协议测试；make ios-tests、make app-check、配置测试及 part=ios_dialog 浏览器测试通过。tests/ios/create-n94.html 可再次执行本地原版固件验收；截图核对后才调用 accept_lock_screen() 保存证据并通过。

### 2026-11-27：iPhone 4s iOS 6 原版系统音效

补入 A5 的 CS42L63 寄存器端口、TS3A8235 耳机开关、四个 I2S 控制窗口与采样时钟，以及 AE2 的控制寄存器、192 KiB SRAM、EmbeddedIOP 控制环和 AIC 97 中断。普通启动保留 AE2、I2S 与 i2s-switch 的原版设备树，也保留 AE2 的时钟门控依赖。恢复环境继续省略音频设备。

AE2 仅处理已观测的 nop、休眠、恢复等控制消息，不执行其固件或解密受保护的 AAC。未知 DSP 请求显式失败。控制环游标跨空闲/唤醒保留，完成中断在门铃写入后延迟交付。寄存器和协议参考 [iPhonEmu 的 AE2 实现及硬件记录](https://github.com/kazin1898/iPhonEmu/blob/main/docs/n94/hardware.md)，并用本地原版 10B329 驱动复核。

原版控制轨迹确认 I2S version 3 的 +8 是 TXCOM（0x01ff4a06），不是旧版 IISMOD。NCO 的 +0x114 为 2,822,400 Hz，原生 S16 立体声路径用 64 分频得到 44.1 kHz。错误读取 TXCOM 曾把频率计算为无效值，导致 DMA 不推进。

在隔离 NAND 中撤掉全部实验 HAL 回调拦截、恢复原版 mediaserverd 后，正式 Worker 冷启动并播放原版系统音效。原版媒体服务仅启动一次；AE2 启动 3 次、完成 8 条消息、未知请求 0。浏览器直连扬声器收到 508,050 个立体声帧，35,208 帧非零，峰值 0.558，AudioContext 为 running。没有运行时的时钟或客体代码覆盖。该证据来自硬件 PCM 总线和浏览器音频端口，不是宿主生成的测试音。

证据位于 build/iphone4s/audio-ios6-20261127/ 的 audio-formal-pcm.json、audio-formal-browser.json、audio-formal-system.wav 和 audio-formal-serial.txt。实验 VM 与两块镜像已删除，保留小型证据文件；随后经真实向导从原始 IPSW 完整新建 VM 6611cbc1-9833-4d08-a9cb-918424b42994，普通冷启动显示完整原版锁屏。默认解锁音效通过原版驱动送出 268,144 个立体声帧，其中 31,395 帧非零，峰值 0.229；媒体服务只启动一次，无内核 panic。证据为 audio-clean-pcm.json、audio-clean-browser.json、audio-clean-system.wav 和 acceptance.json。最终只保留该 VM 的一组引导盘/NAND；此前的实验盘与旧测试浏览器镜像已删除。新的 10B329 准备不再移出 VirtualAudio，也不再关闭锁定声和键盘声；已有关闭插件的安装盘需重新导入原版 IPSW。13G37 暂保留原有媒体兼容处理，音频尚未验收。

普通启动还从 UART5 的设备树中省略未实现的 HDQ gas-gauge 子设备，保留 UART 寄存器及 D1881 电池状态，避免原版 HID provider 等待不存在的串口回复。实验 HDQ 实现未通过原生内核稳定性验证，已撤回，不属于发布代码。

### 2026-11-27：iPhone 4s iOS 9 完整创建流程

13G37 选项位于 10B329 下方，现与 iPhone 4 流程一致，经过 IPSW、密钥、名称、NAND 和摘要步骤，生成独立引导盘与 packed PPN NAND。系统写入使用原版 13G37 恢复内核；随后以第二轮恢复启动调用原版 newfs_hfs 的保护卷选项、MobileKeyBag 和 copyfile，建立该 VM 的系统 keybag，并保留原始 Data 种子的所有权与保护元数据。两轮均等待原生卸载、flush 和关机后才普通冷启动，日常配置保持默认双核、512 MiB、rate=1，无初始快照。

系统准备严格校验 13G37 的内核与 lockdownd 指纹，仅信任本次本地签名代码。两个本地 Lockdown 界面状态包装保留原版 `.hactivateoff` 退出路径和原始激活请求实现，不生成 Apple 激活记录或设备身份。Setup Assistant 使用该版本的 SetupVersion=10。WebGPU 适配器使用独立 13G37 资源并只链接 backboardd 和 SpringBoard。iOS 9 音频仍沿用暂时移出 VirtualAudio 的兼容准备，未将 iOS 6 音效验收推广到 iOS 9。

早期测试已显示原版 iOS 9 锁屏，但自动全系统休眠后停在原版 `_ml_arm_sleep` 的复位等待循环，虚拟 A5 尚无相应复位唤醒路径。延迟 PMGR 断电到 WFI 的实验未解决该路径，已撤回。新的独立平台库由原版 root powerd 的弱依赖初始化，一次性设置原生 SleepDisabled 属性，然后继续原版 powerd 主程序；严格核对 powerd 指纹并重新签署受影响页面，不替换 rc.server。新增启动任务受 13G37 的任务缓存限制，两个目录放置实验均未加载辅助程序，已撤回。目录安装支持在已有索引与节点映射均有空间时追加末端目录叶节点。合成 HFSX 用例验证索引访问、前后叶链、位图、空闲节点计数与原文件完整性。

首启的原版语音迁移还复现了预装 CustomVoice CPIO 的 AppleFSCompression `inflate returned -3`，后续原版迁移在 MobileAsset 同步查询中等待。宿主解压得到的原始内容为 138,748,416 字节，SHA-256 为 `ed6d6d6305a1945fe844596b1ae45878f962771ecb92b83202256722c015961f`。准备阶段将这份完整内容写入同一 inode 的普通数据分叉，保留权限、所有权及原始资源分叉，清除 UF_COMPRESSED 并校验内容指纹。原版迁移保持启用；没有将解压错误改写为成功。[同版本 XNU 的 decmpfs 选择条件](https://github.com/apple-oss-distributions/xnu/blob/xnu-3248.60.10/bsd/kern/decmpfs.c) 确认无 UF_COMPRESSED 标志时不走压缩读取。合成 HFSX 用例核对普通读取、inode 与所有权、其他标志及原资源分叉完整性。

最终通过真实向导从原版 IPSW 新建 VM `f574617b-c326-4ca6-9707-0cb4c17625b7`。首次启动的语音包错误为零，迁移进程退出后界面仍停在 Apple 标志；本次没有把首次即达锁屏记为通过。停止该运行后，从同一保存的 NAND 再次普通冷启动，完整原版锁屏显示时钟、日期、状态栏和滑动解锁。没有初始快照或运行时客体代码、时钟覆盖。原版 powerd 初始化平台库，将 SleepDisabled 设为 true，API 返回 `0`；电源键熄屏 95,326 ms 后，Home 键恢复同一原版锁屏，两次画面的时钟从 7:38 正常推进到 7:40，无内核 panic。首轮仍有 AuthKit 与照片流插件的压缩读取警告，未认定系统全部压缩读取问题已解决。

本地证据在 `build/iphone4s/create-ios9-platform-20261127/`：`creation-sequence.json` 明确记录第二次冷启动及第一次停止方式；`display-wake.json`、`ios9-lock-before-sleep.png`、`ios9-lock-after-wake.png`、`acceptance.json` 和 `lock-screen.png` 对应本轮真实画面与原生输入。浏览器创建验收返回 PASS。只保留 boot `3cb0dbae-0632-4c45-b05f-8ccf6276a198` 与 NAND `c7b0f00e-058f-4c91-b91e-4bc230d2aaf0`，失败及弃用的本轮 VM/镜像已删除。`make app`、`make app-check`、`make ios-tests`、24 项 VM 配置检查和创建向导浏览器测试通过；恢复协议与 HFS 准备用例共 10 项通过。S4 的完整交互、两版 3G、S5 安装/存档、S6 性能尚未以该锁屏结果代替验收，首次迁移到界面的交接和重复 RSA 密钥生成也继续跟踪。

### 2026-11-28：S4 原生交互与音频、WLAN 电源握手

保留的 13G37 NAND 在普通 rate=1 冷启动后，原生输入已完成锁屏解锁、SpringBoard 两页切换、打开设置和飞行模式切换。电源键熄屏、间隔 60,824 ms 后 Home 唤醒回到原版锁屏。操作和画面在 `build/iphone4s/s4-ios9-20261127/`，`native-ui.json` 只记录观察值，不凭像素变化自动判 PASS。主屏应用标签仍有缺字；从设置按 Home 返回桌面、完整 GLES/IOSurface 生命周期和两版新建镜像 3G 仍须继续验收。

原生滑动关机曾在 `AppleCS42L63Audio` 的电源回调超时，并触发 `Halt/Restart Timed Out`。原版驱动先设置寄存器 6 的全局断电位，再轮询状态寄存器 `0x62` 的最高位。I2C MAP 的最高位用于自动递增，`0xe2` 也应访问同一状态；原模型既没有状态完成输入，也将该地址当成另一寄存器。补齐地址映射和电源完成状态，保持身份和状态寄存器只读。普通控制、重新上电、快照及原生 FIFO 读取用例通过。

完整修复后的同盘 13G37 原生关机报告 userspace teardown 3693 ms、`standbyok 1`，正式控制台显示 `Powered off. Power on again`，运行停止并释放 CPU Worker，无 panic。证据在 `build/iphone4s/s4-ios9-codec-20261128/` 的 `s4-native-shutdown-map-console.json`、`s4-native-shutdown-map-serial.txt` 与 `s4-native-shutdown-console.png`。早期观察器误用了 `acpi-power-off` 事件名，最终结论依据正式控制台的原生 S5 检查和实际关闭状态，已在记录中注明。该结果不代替 S5 应用存档验收。

BCM4330 复位由原版设备树的 PMU GPIO 10 控制。D1881 `0x6b` 的 0、2 写入现传到 WLAN 复位脚，断开 HSIC、清除固件并等待复位释放及 HOST_READY，快照保留待复位状态。新建 10B329 对照的原版 watchdog 现可重新上传固件并报告 `Succeeded`，不再持续把仍运行的固件当作下载 ROM。无线电依旧没有 AP 或宿主 Wi-Fi 数据路径。基带还补上板上电时的启动延迟；13G37 不必先由 AP 拉低复位脚才会出现 RESET_DETECT。USB 枚举和 3G 数据仍需单独证明。

### 2026-11-28：新建 NAND 的 Trek 固件和 iOS 6 Safari 3G

新建流程原先未建立 CommCenter 查找的 Trek 目录。两版准备现从系统卷自身读取 `Trek.Release.bbfw`，核对完整 SHA-256，验证六个组件的 ZIP 长度和 CRC，然后在私有系统覆盖层建立原版加载器使用的路径。通用原包保持原字节，未生成设备个性化票据；iOS 6 和 iOS 9 的原包摘要分别为 `c9e5f2bd91b9e8563eda2fd861788a1c24a6c41de23328cb52159e83a59504ed`、`1946a09e04d2e1baddc4475a31ba95a01574a5b6fa8a2b81e9d4cbd2846ba5bc`。组件直接存放在 System，Data 格式化不会清除链接目标。

建立该目录还需要拆分已满的 HFSX 中间叶。新增有界拆分要求现有父索引有空间、头节点位图有空闲节点；更新两侧兄弟链接、父索引分隔键和位图，保留既有右边缘追加。合成用例重开卷后逐项核对旧文件、新文件、目录排序、双向叶链与记录计数。两版原始系统卷均在内存覆盖层中完成固件准备及全文件读回，原介质未改写。

已验证的四处 10B329 普通数据检查接入 `cellular=true` 的 N94 创建流程，产物与此前 Safari 通过盘的 CommCenter 逐字节相同。只处理普通数据用途，其余用途调用原谓词；没有添加 Apple 激活记录、设备身份或证书。168 个实际 Thumb 执行用例在三组 ASLR 地址验证参数、SP、LR 和非普通用途分支。

通过真实向导从原版 IPSW 新建 VM `e422457c-f192-4bdf-8cf0-dadd8804d959`，boot `f5506f94-f890-43d4-b221-e0e611985356`、NAND `33d33692-3233-4cc1-8f3a-e086449b7a74`。原版 Safari 经屏幕键盘输入 `example.org`，客体时间 675.680 秒发送 DNS，676.054 秒收到回答，676.213 秒发出带 `Mobile/10B329 Safari/8536.25` 的 `GET /`，676.411 秒收到 HTTP 200。原版正文完整显示，状态栏为 3G，WLAN 开启但未关联。实际 Wisp 连接与输入记录在同轮保存，未使用前台 PDP 断言应用。

证据在 `build/iphone4s/s4-ios6-20261128/`：`s4-ios6-safari-acceptance.json`、`s4-ios6-native-network.json`、`s4-ios6-touch-events.json`、`s4-ios6-wisp.json` 和 `s4-ios6-safari-example-org-3g.png`。本项是 HTTP 验收，不代表 Safari HTTPS 已通过。网页验收后约 800 秒的自动睡眠另触发 `CDMA: ... 8000 active when sleeping`，因此未把整机稳定性或睡眠验收记为通过；通道 15 已定位到未连接蓝牙的 UART3，继续同盘修复复测。

同样通过真实向导新建的 13G37 VM `2e9d2745-5ab8-4f24-b96e-ca3b1c27b18f` 已通过原版 Sahara 加载和多组 QMI 初始化，注册在线。首次迁移后原版 UI 服务重启，首次冷启动约 976 秒观察到完整原版锁屏和 3G。证据在 `build/iphone4s/s4-ios9-firmware-20261128/first-cold-lock-observation.json`；并行诊断轮不作为 S6 正式启动基准。原版 Safari 数据会话仍未通过。

### 2026-11-28：iOS 6 的显示待机策略、声音及同盘冷启动

此前 10B329 在自动睡眠时报告 CDMA channel 15 仍活动。UART3 没有连接蓝牙控制器，系统启动现与 N90 一样只移除这个未实现的 Bluetooth 子节点，保留 UART3 硬件。独立复测越过了 CDMA panic，但两个 AP 随后停在原版完整 SoC 睡眠的停驻指令，Home 无法唤醒。这个对照未算作修复通过；PMGR 的试验改动已撤回。

10B329 现采用 13G37 已使用的原生 `powerd` 弱依赖方式，由 ARMv7 平台助手向原版 IOPMrootDomain 写入 `SleepDisabled=true`。原版 LCD 熄屏、锁屏、Home 唤醒和关机仍由系统处理；此策略不表示已经实现完整 SoC 深睡眠。两版 `powerd` 分别核对完整原始 SHA-256，未替换原版 `rc.server`。

通过正式向导重新导入原始 IPSW，生成 VM `87466fda-d6e2-45ae-bb4d-b98799528a74`。原版 `powerd` 报告 `disable system sleep result 0x0`。在正常 1.0× 时钟下，显示从客体约 219.3 秒熄屏到 297.6 秒经 Home 唤醒，锁屏正常、无 panic。唤醒后原版 Safari 经蜂窝接口发出 example.org 的 DNS 和 GET，在约 405.9 秒收到 HTTP 200，Wisp 记录对应 80 端口连接；WLAN 保持硬件运行但未关联。原版锁定与解锁声音经过 I2S 产生 495,863 帧 PCM，其中 35,208 帧非零，峰值 0.558。之后用原版电源菜单滑动关机，系统到达 S5、运行停止、无 panic；释放 VM 内存后同盘第二次冷启动再次显示原版锁屏。

本地证据在 `build/iphone4s/s4-ios6-no-bt-cold-20261128/`：`s4-ios6-platform-display-off.png`、`s4-ios6-platform-display-wake.png`、`s4-ios6-platform-safari-example-3g.png`、`s4-platform-network-cdp.json`、`s4-platform-wisp.json`、`s4-platform-audio-cdp.json`、`s4-platform-shutdown.json` 与 `s4-ios6-platform-second-cold-lock.png`。文件名包含未通过的前期无蓝牙睡眠对照，最终结论仅采用上述平台策略轮。旧音频 VM `6611cbc1-9833-4d08-a9cb-918424b42994` 及其两块盘已在新轮通过声音、联网、唤醒和关机后删除；保留当前配套 boot 与 NAND。第二次冷启动的蜂窝重连和其余 S4–S6 仍需独立验收。

本轮缺少固件准备的弃用 VM `818aec62-caaa-48f4-a55b-401fb271473f` 及其两个镜像和 JSON 记录已删除，见 `cleanup-no-firmware-pair.json`。当前测试复用保留的 NAND，未为每次冷启动复制镜像。

### 2026-11-28：N94 本地安装、原生关机与存档回读

N94 安装服务现按型号和 build 选择原生助手、内核代码摘要表及运行时发布地址。6.1.3 与 9.3.6 均保留原版安装器；本地代码先核对签名页，再进入 libmis 的原生 ad-hoc 验证。N94 引导介质的保留区改为两份 16 MiB 提交区，精确压缩内核以容纳 13G37；先刷新 NAND 和新一代载荷，最后提交头部并读回核验，再恢复执行。旧 N90 元数据和原有 N94 非安装介质继续可读。损坏载荷、损坏提交头和模拟断电均回退到前一代。

正式向导从原始 10B329 IPSW 新建 VM `843e56c3-cfe1-4894-8d04-33679ecb94bb`。原版安装器注册自编 ARMv7 `org.v86.InstallTest` 1.0，持久化提交从 generation 1 到 3。客体按钮将计数从 0 保存为 1；之后用原版电源菜单滑动关机，到达 S5、无 panic，销毁 CPU 和内存。同盘由正式控制台重新冷启动后查询仍为 1.0；前台画面显示 `1 taps`，Home、翻页并从图标重开后仍显示 1。证据在 `build/iphone4s/s5-ios6-create-20261128/` 的 `s5-install-test-native-receipt.json`、`s5-install-test-native-shutdown.json`、`s5-console-cold-native-counter-readback.png`、`s5-console-cold-icon-relaunch.png` 和 `s5-install-test-cold-acceptance.json`。

13G37 原生 libmis 对批准的本地 ad-hoc 包返回 0，随后 `MICodeSigningVerifier` 因没有签名者证书而报 `Failed to extract signer identity`。对应版本现只为此种无证书情况提供明确的 `v86 local ad-hoc` 描述；有证书时保留原有解析、摘要及错误返回。修改前核对完整原版 installd SHA-256。真实 Thumb 执行检查覆盖三个加载偏移及有、无证书两条路径。在独立诊断进程中验证该改动后，原生 installd 已注册测试应用，提交到 generation 9；诊断修改随后恢复。证据为 `s5-ios9-native-install-logs.txt`、`s5-ios9-native-installer-diagnostic-receipt.json` 与 `s5-ios9-installer-route-restored.json`。该诊断盘首次迁移仍等待照片库服务，未到达锁屏，未算作 iOS 9 的完整 S5 通过；弃用盘已删除。

随后由正式向导重新导入原始 13G37，生成 VM `8b796b31-7430-4292-bf83-79be78f68f5d`。静态准备的原生安装器注册 `org.v86.InstallTest` 1.0，持久化提交到 generation 3；没有运行时指令修改。证据为 `s5-ios9-static-native-install-receipt.json`。iOS 9 的图标启动和保存、关机、冷启动回读仍待验收。共用代码另用原始 N90 10B329 完整新建对照 VM，已确认锁屏、滑动解锁、完整 SpringBoard，以及原生安装测试应用并打开计数器；证据在 `build/iphone4s/s6-n90-create-20261128/` 的 `s6-n90-native-springboard-reference.png`、`s5-n90-native-installed-counter-regression.png` 与 `s5-n90-native-install-regression.json`。

以上仅完成 iOS 6 自编应用的保存和冷启动回读，以及 iOS 9 原生安装失败原因的定位与修复验证。《Dungeon Hunter 3》、2D 游戏、完整 S4 合成与交互、双版本 3G 和 S6 性能比较仍须分别验收。替代轮通过后，旧平台策略 VM `87466fda-d6e2-45ae-bb4d-b98799528a74` 的配套盘已清理；保留小型截图、串口与回执，不复制整盘做重复冷启动。

### 2026-11-28：iOS 6 原生 GLES 窗口、H4P 合成与冷启动复测

10B329 的原版 sharegroup 在调用 `loadGLIPlugin:` 前先枚举物理 GPU。N94 没有对应物理插件时，旧 provider 没有机会建立上下文。现为 ES 1/2 非 compute 请求建立代理 sharegroup，保留原版 EAGL 对象、一次性 TLS 初始化和析构；不持有未取得的物理插件枚举引用。GLEngine 在分派表存活期间保持加载。QuartzCore 的延迟交换入口按本镜像 UUID 和可写导入节定位；同一 QuartzCore UUID 在 N90、N94 的缓存布局不同，不能共用缓存绝对位移。原版 COW 已核对两个系统进程使用各自的可写导入页。

应用的原生 `presentRenderbuffer:` 和像素检查曾均成功，但实际面板全黑。读取原版 LCD 寄存器和扫描内存后，确认 H4P 使用 `0x60/0x70` 的源裁剪角与 `0x58` 的目标尺寸，旧模型误用了 N90 的位置。修复原生双层及单层缩放，保留 13G37 线性全屏的隐式行跨度。回归逐像素核对 320×300 图案放大至 640×600、UIKit 透明覆盖、两层独立开关，并复查 H4P 页表和 N90 路径。

VM `da000908-19e1-493f-81a5-2502e8c79cdf` 在原生 S5、释放 CPU 后，以编译的静态模型同盘普通 1.0× 冷启动。ES1 的矩阵、光照、数组、VBO、纹理和已知像素通过，原版窗口显示红、蓝、青图案；ES2 显示橙色三角形并核对中心、角落像素和实际 present 返回值。按钮触发第二帧，背景从蓝变绿；Home 销毁后重开，重新创建上下文并保留该状态。一次资源对照中，上下文从 6 降至 4、颜色缓冲从 85 降至 76。原版触控解锁、两页切换、完整设置页面、Home 返回、熄屏 15 秒后唤醒回锁屏均有画面和输入记录。

同轮原版 Safari 经过蜂窝接口取得 example.org 的 DNS 应答，发出原版 6.1.3 User-Agent 的 GET 并收到 HTTP 200，最终显示正文。Wisp 记录对应 80 端口连接，WLAN 固件运行但未关联。证据在 `build/iphone4s/s5-ios6-create-20261128/`：`s4-ios6-static-cold-es1-unlocked-gated-stable.png`、`s4-ios6-static-cold-es2-unlocked-gated-stable.png`、`s4-ios6-static-es2-second-present.png`、`s4-ios6-static-es2-context-recreated.png`、`s4-ios6-static-settings-settled.png`、`s4-ios6-static-ui-display-off.png`、`s4-ios6-static-ui-display-wake.png`、`s4-ios6-static-safari-after-native-unlock.png`、`s4-ios6-static-cold-network-proof.json` 和 `s4-ios6-static-cold-wisp.json`。早期运行时硬件对照与临时输入时钟实验不作为此轮静态冷启动验收。

13G37 的静态安装盘在后续普通冷启动已再次呈现原版锁屏，但当前解锁后的完整合成与 3G 尚未通过。原生 ASL 还记录 `CoreAnimation: rendering error 502`，继续追踪。日志助手和内核日志开关的临时修改均已恢复，未关闭系统签名页校验。旧 iOS 6 安装参考 `843e56c3-cfe1-4894-8d04-33679ecb94bb`、旧 iOS 9 锁屏参考 `f574617b-c326-4ca6-9707-0cb4c17625b7` 及其四个镜像已在替代盘通过相应复测后删除，保留原有小型证据。S5 游戏、iOS 9 完整交互与联网，以及 S6 三轮性能比较仍未完成。

共用桥以原始 N90 IPSW 重新走正式创建向导，生成 `8f4e4c74-2fff-46ef-b3ff-2c5d3a78a291`。原版锁屏、触控解锁、桌面和原生安装 ES2 11.0 通过，实际画面显示像素检查与呈现 PASS 的橙色三角形。证据为 `build/iphone4s/s6-n90-create-20261128/s6-n90-current-native-es2-regression.png`。该轮首次迁移不计入 S6 普通冷启动比较；后续使用同一当前桥版本的 N90、N94 参考盘测量。

### 2026-11-28：原生 2D 游戏存档与 DH3 的 A9 指令异常

正式控制台在同一 10B329 持久盘原生安装本地《Dungeon Hunter 3》1.4.0，注册回执的 bundle 为 `com.gameloft.DungeonHunter3`。从原版桌面图标启动后显示 Gameloft 标志，随后原生崩溃报告给出 `EXC_BAD_INSTRUCTION (SIGILL)`，指令为 `0xe1040095`（SWP）。客体 `SCTLR=0xc53c7d`，SW 位已经开启；模拟器的同步指令解码仍仅允许 A8。现按 Cortex-A9 的 SW 位处理 SWP/SWPB，关闭时继续产生 UNDEF。解释器、JIT、条件执行、大小端、字节交换、未对齐和只读页异常回归通过。重新冷启动后的原版 DH3 已越过该异常，进入标题、开场剧情及有动画的 3D 职业选择；游戏进度保存和冷启动回读仍须继续验收。

新增 UIKit ARMv7 小游戏 `V86TilesTest`：依次点击绿色格子得分，用原版 NSUserDefaults 保存分数和下一个目标。通过真实安装器注册后触控得到 3 分，使用原版电源菜单滑动关机，正式控制台观察到 S5 并关闭 CPU Worker。释放内存后从同一 NAND 普通 1.0× 冷启动，前台仍显示 `Green tiles: 3 saved`，绿色目标也一致。证据在 `build/iphone4s/s5-ios6-create-20261128/` 的 `s5-tiles-native-score-three-saved.png`、`s5-tiles-native-shutdown.json` 和 `s5-tiles-cold-native-score-readback.png`。原生文件写入程序及这项 2D 存档检查已通过；不能据此替代 DH3、iOS 9 或 S6 的验收。

### 2026-11-28：iOS 9 原生对象完成等待

原版 Core Animation 的下一处未接通入口定位到 `glFinishObjectAPPLE`。客体桥现为纹理对象（含默认对象 0）执行完整上下文完成等待：先发布 IOSurface，再发送原生 `glFinish`，最后等待宿主确认。实际 WebGPU 队列完成后才回复；渲染器丢失会结束等待并报告传输失败。对象标签另保存于共享组，帧缓冲标签保留上下文归属，删除和析构时释放。两版原版 OpenGLES Thumb 入口的标签、栈参数、对象校验及完成应答检查通过；`make ios-tests app-check` 和 `make gles-tests` 通过。GPU 等待不计入提交 CPU 耗时。

同一隔离 13G37 测试盘更新自有签名库前，备份并核对两个引导提交区的全部 32 MiB。原版恢复内核经原生 HFS 核对旧库、写入及读回新库，卸载系统卷并到达原生关机停驻点，之后将引导 generation 7 提交为 8。库 SHA-256 为 `7b13c7fcbe904cf060fe7eea36b5b14f5ca79895a773dd958a81d134e7f28482`。未新建整盘副本；核验二进制回滚备份后删除四份重复编码分块，释放 44,739,712 字节。证据为 `build/iphone4s/s5-ios9-create-20261128/s4-ios9-own-library-finish-update-status.json`、`s4-ios9-own-library-finish-update-serial.txt` 和 `s4-ios9-finish-backup-cleanup.json`。

更新后的同盘普通 1.0× 冷启动已加载系统钥匙包；真实 WebGPU 完成 10 个批次和 11 次绘制，无拒绝、未知命令或渲染错误。此时 SpringBoard 等待 `lockdown_copy_value`，lockdownd 仍在原生 `ccrsa_generate_key` 路径，尚未验收到可操作锁屏。该中间结果不能替代 iOS 9 解锁、原生 GLES 应用像素或 Safari 3G；S5 游戏与 S6 性能仍须在这些前置验收通过后继续。

同轮继续运行后，原生 Home 唤醒和滑动已进入 SpringBoard。GLES2 探针显示 `ES2 PASS: pixels and present` 与橙色三角形，触控第二帧将背景由蓝变绿；随后重开也再次建立上下文。原生设置完整显示蜂窝数据开启、漫游开启、Wi-Fi 未连接。对应画面为 `s4-ios9-finish-native-unlock-settled.png`、`s4-ios9-finish-native-es2-unlocked.png`、`s4-ios9-finish-native-es2-second-present.png`、`s4-ios9-finish-native-es2-context-recreated.png` 和 `s4-ios9-finish-cellular-settings-settled.png`。主屏应用标签仍有缺字。

ES1 探针在第 5 步失败：13G37 的四个 `glDrawTex*OES` 入口把大于 `0xfff` 的 TLS 槽偏移先装入寄存器，再以寄存器寻址。旧生成器将它们误列为非 TLS 入口。生成器现识别 MOVW、Thumb 修改立即数及寄存器偏移加载；实际原版 Thumb 入口检查覆盖四种向量和四种标量形式，两版均与独立协议编码器逐包一致。补齐既有测试夹具的缓冲映射结构后，原生 ES1 数组与 VBO 检查也通过。新库经同一原生更新流程将 generation 10 提交到 11，SHA-256 为 `d91d457f33664dfbbc73f058e6be76101431287d3c51427bab2e5294880babcd`。此前正常系统已通过原版电源菜单滑动关机，观察到 S5、运行停止和 `standbyok 1`；第二轮更新也原生卸载并关机。未增加整盘镜像，另清理 44,739,712 字节重复备份分块。新库的完整系统 ES1 像素复测仍在进行。

原版 Safari 已经由屏幕键盘正确输入 `example.org`，另用自有前台程序的原生 NSURL 打开同一 HTTP 地址，两次均提示未连接互联网。实际观察为基带在线、无数据客户端、IP 收发为零、没有 WDS Start Network、DNS 或 Wisp 连接。限定 ASL 日志还记录 QMUX 接口 3、5、7 的 `0xe00002d6` 读超时和基带重新初始化。日志读取仅临时改动自有助手并逐字节恢复，未修改原版 CommCenter 或系统签名校验。证据为 `s4-ios9-finish-safari-example-result-corrected.png`、`s4-ios9-finish-network-observation.json`、`s4-ios9-finish-cellular-native-asl.txt` 和 `n94-nine-cellular-log-restored.json`。iOS 9 的 3G 验收仍未通过，S5、S6 和代码提交继续等待这些前置项。

更新 `glDrawTex*OES` 分派后的普通冷启动已再次触控解锁。原生 ES1 探针完整显示 `ES1 PASS: matrix, light, arrays, VBO, texture, pixels`，面板的左侧红色、右上青色、右下蓝色区域正确；该检查包含原生 `presentRenderbuffer:` 成功后才显示的通过标记。证据为 `s4-ios9-drawtex-native-es1-final.png` 和 `s4-ios9-drawtex-native-es1-diagnostics.json`，未以两路传输模拟后端代替实际 WebGPU。

同一冷启动的 ES2 回归也显示 `ES2 PASS: pixels and present`，触控后再次呈现第二帧，见 `s4-ios9-drawtex-native-es2-regression.png`、`s4-ios9-drawtex-native-es2-second-present.png` 和 `s4-ios9-drawtex-es2-regression-observation.json`。替代盘的两种原生 GLES 探针通过后，删除旧安装参考 VM `8b796b31-7430-4292-bf83-79be78f68f5d` 及其配套 boot、NAND，释放 5,204,749,312 字节；删除前取得机器锁并核对型号、build、磁盘路径及其他配置引用。证据为 `s4-ios9-cleanup-retired-installer-reference.json`。当前测试继续复用同一套磁盘。

原生前台 CoreTelephony 诊断对普通 PDP 0 返回 CTError 0/0 并持有断言，但仍无 WDS Start Network。只读宿主 JIT 观测保留原执行函数和返回值，捕获到 CommCenter 将接口的 `kActivation` 可用性设为 false，而 `kDataPlan` 和 `kThrottling` 为 true；没有伪造激活票据或设备身份。仅限接口 0、来源 `kActivation` 的内存策略原型正在隔离盘验证，尚未计为正式冷启动或 3G 验收通过。

该限定策略已接入 13G37 介质准备。修改前核对原版 CommCenter 完整 SHA-256，包装器只调整普通接口 0 的激活来源，其他接口、数据开关、漫游及限流来源继续执行原版聚合；660 组真实 Thumb 用例覆盖三个加载偏移并核对原生栈帧。`make ios-tests app-check` 通过。原版恢复内核在同一 NAND 上逐字节核对原始 CommCenter、写入并读回新文件，原生卸载和关机后把 generation 15 提交到 16；新文件 SHA-256 为 `f9cba370510264a377aea13e8b1646514d30dacfaec6d2fc00d3736fd2d2f3c8`，现进行普通冷启动联网复测。证据为 `s4-ios9-ordinary-policy-native-update-status.json` 和 `s4-ios9-ordinary-policy-native-update-serial.txt`。

此前长期内存诊断会话的电源菜单未稳定显示，结束时明确记录诊断强停；恢复内核记录 FTL 采用未清理的 spans，随后完成原生文件更新、卸载和关机。这次诊断强停不计为 S5 或 S6 的正常关机。更新前新保留并核验了 generation 15 的 32 MiB 引导提交区；核验后删除 44,739,712 字节重复编码分块，并清理被替代的旧 32 MiB 提交区备份，没有复制新的整盘镜像。

原版 CoreImage 的另一条片段着色器因采样器函数参数报 `SPIR-V: InvalidId(47)`。组合采样器转换现同时拆分函数签名、形参和调用实参，并保留数组元素与嵌套转发的纹理/采样器配对。原生失败样本重放通过；新增自编着色器语料的 4 个阶段均通过 SPIR-V、Naga 与 WGSL 校验。真实 WebGPU 像素检查验证了参数换序后两种不同纹理的通道值，`gles3_executor_browser_test.html` 的 109 项检查及 `make test-glbridge` 的 315 项测试通过。当前原生会话只热更新宿主转换器进行诊断；正式普通冷启动复测仍须使用构建后的静态资产，不能以这次热更新代替 S6。

原生 `_CTServerConnectionSetPacketContextActiveByServiceType` 请求确实进入普通 Internet 激活，原调用输入掩码为 0，收集连接后的掩码为 1。新增包装只在后者恰为 1 时采用本地普通数据策略，其他掩码继续调用原生谓词；48 组实际 Thumb 用例同时验证两种掩码不同、栈对齐、异常状态写入及 SP/LR 保留。没有修改全局激活状态、激活票据或设备身份。隔离运行时原型已得到 WDS StartNetwork 成功应答。

原生 libBasebandUSB 观察确认空 USB 读可以成功完成，但原有 250 毫秒间隔仍使排队的读请求超时并重置基带。间隔改为 50 毫秒，真实 QMI 应答优先，不注入空闲 QMI 消息，CDC 和 raw-IP 的空闲行为保持原样。设备用例覆盖排队空读、应答优先及快照剩余时间。正常 rate=1、默认 JIT 设置下，运行时原型的原生 NSURL 探针完成 example.org DNS、HTTP 200、577 字节解压正文及 Example 内容检查，WLAN 无线电开启且未关联；证据为 `s4-ios9-native-http200-prototype.png` 和 `s4-ios9-native-http200-runtime-prototype.json`。Safari 本轮尚未看到正文。该结果仍是运行时诊断，须在同盘写入签名后的静态策略并普通冷启动复测后再推进 S5/S6。

本轮 `make ios-tests app-check` 和 `make gles-tests` 完成通过（本地没有 dEQP APK，未运行其语料）。着色器语料测试原先强制退出，触发本机 Node 25 的 Maglev 后台编译/退出清理死锁；保留原失败状态码并改用自然退出后完整测试结束，已清理两个退出等待中的旧测试进程。未增加整盘镜像。

用户补充将 Dock 标签黑色矩形列为 S5 的前置修复。逐绘制阶段 GPU 回读确认主字形纹理无图像，采样落入不完整纹理的黑色不透明值；原生 backboardd 的拒绝记录和 IOSurface 元数据进一步确认字形采用 `LA88`（亮度/覆盖率双字节，含行填充），现有桥仅接通 RGBA/BGRA。客体导入和发布现按两字节处理，宿主保留 LA 格式、核对有效负载并展开亮度和 alpha，原生回读还原两通道；LA 不作为颜色渲染缓冲。协议回归、两版原生 GL 标签入口、`make gles-tests`、`make ios-tests app-check` 和静态资产重建通过。真实 GPU 的 208 项检查通过，包含 LA88 上传、回读及字形纹理零/半/全覆盖率采样；主屏视觉结果须等写入新库后的普通冷启动，尚未计为修复验收。

更新前通过 UUID 与指令字节核对的自有空闲安装助手调用 XNU 原生 `reboot(RB_HALT)`，约数分钟后观测到 `standbyok 1`、S5 和 CPU 停止。这是维护关机，未计为 S5 触控关机通过。保留并读回 generation 22 的完整 32 MiB 引导区（SHA-256 `8e38d82caf3b839433d7b7dfe4fb0f02dcd1def718956ff08026e67f1b9485d9`）后，删除过期 generation 15 备份、重复编码分块和未使用的旧诊断元数据，共释放 78,294,487 字节。未增加整盘 NAND 镜像。

LA88 与普通 Internet 静态更新已核对两份旧文件、写入并读回新文件，原生卸载系统卷并再次得到 `standbyok 1` 后提交 generation 22→23；新 GL 库 SHA-256 为 `85d711fc41b5397317f41358fe22cf6699bafd6d36d6ea73e4eae76ecf401008`，CommCenter 为 `f43adaeb203d77d00ec93b7d9c68168cf41cb81ed34886f795471572ccfeb306`。第一次维护助手漏带既有 `com.apple.private.security.disk-device-access` entitlement，打开系统盘前被拒绝，尚未写入更新文件便终止；重试记录 FTL 收纳未清理 spans，随后原生验证、卸载和关机完成。这次普通冷启动已确认 HFS `FILESYSTEM CLEAN`，以静态资产、默认 JIT、normal rate=1 继续前置复测。

同轮原生主屏已实际显示 Phone、Safari、Mail、Music 及其他应用的白色标签，黑色矩形消失，见 `s4-ios9-la88-dock-native-final.png`。ES2 显示 `ES2 PASS: pixels and present` 和橙色三角形，真实触控后蓝底变绿，见 `s4-ios9-la88-native-es2-request-state.png`、`s4-ios9-la88-native-es2-second-present.png`。图形使用静态 generation 23 库与构建资产，normal rate=1、默认 JIT，无图形错误。唤醒阶段曾只在设备模型中对原生 `0x19C1` 触控固件重载命令试验清空旧报告/序号，未改客体图形代码，现已恢复；该输入原型没有提交，也不计为完整静态输入验收。仍须完成原模型下的解锁/交互复核、ES1 和原生 3G 正文，之后再推进 S5/S6。

恢复原设备输入实现后，ES1 原生探针显示 `ES1 PASS: matrix, light, arrays, VBO, texture, pixels`，左红、右上青、右下蓝的实际面板像素正确，见 `s4-ios9-la88-native-es1.png`。随后进入同盘静态 3G 复测；此时基带在线但尚无数据客户端，WLAN 固件运行、无线电开启且未关联，未将状态栏 3G 图标当作联网通过。

同盘静态普通 Internet 请求已建立数据客户端，原生 NSURL 显示 HTTP 200、577 字节和 Example 正文。原版 Safari 随后显示 example.org 正文。首个 NSURL 结果可能复用了原生缓存，因此未仅凭该标记声称新的 HTTP 事务；现通过 Safari 原生重新载入补齐新事务证据。WLAN 固件运行但未关联，未把后台其他域名流量算作 example.org 通过。

原版 Safari 的初次请求和原生重新载入均取得新 HTTP 200，抓到 iOS 9.3.6 / Mobile/13G37 Safari User-Agent；重新载入带 `Cache-Control: max-age=0`，同一流收到 200 与压缩正文，独立的 /s.js 条件请求为 304。实际 DNS、GET 与应答见 `s4-ios9-la88-static-safari-network.json`，正文见 `s4-ios9-la88-static-safari-3g-body.png`。基带在线、有活动数据客户端及真实收发，WLAN 运行但未关联。此项已用静态普通 Internet 策略和 50 毫秒空 USB 读完成；未以运行时策略覆盖或缓存显示代替本次新事务。

原生触控固件重载 `0x19C1` 的诊断已落实为设备模型重置，避免跨固件会话回放旧接触与序号；N1F55、N1F56 的排队旧帧、重用序号、加载门槛和快照用例通过，`make ios-tests app-check` 与应用重建通过。输入探针的拖动结束另留 100 毫秒采样间隔，避免最后移动与抬起在同一 Worker 周期使用相同时间戳。真实按键唤醒、触控解锁后再按 Home 已返回完整原生主屏，标签保持正常，见 `s4-ios9-la88-separated-release-desktop.png`。正在用原生电源菜单关机并准备无运行时设备替换的最后普通冷启动；本次触控候选的热验证不会代替该最终静态确认。

最终静态构建重新启动 generation 23 的同一持久 NAND 后，通过原生 Home 与滑动解锁进入完整主屏，Dock 和其他图标均显示白色文字，见 `s4-ios9-final-static-desktop.png`；此轮没有运行时客体或设备原型替换，normal rate=1。此前测试浏览器和本地监听服务曾同时中断，未将该中断后的重启计入 S6 普通冷启动轮次。S5 指定游戏的实际本地文件为 `~/Downloads/Dungeon Hunter 3 1.4.0.ipa`，本轮重新检查确认 ARMv7、最低 iOS 4.3、bundle `com.gameloft.DungeonHunter3`、版本 1.4.0、大小 457,291,723 字节，SHA-256 `ce85dd81bc2ede28377f089e37c83b5566f6e6843ceda81da672bbb5d16b4ba0`；没有以历史候选包替代此检查。

最终静态输入复测同时确认 ES1 的矩阵、光照、数组、VBO、纹理与像素检查 PASS，ES2 的像素与呈现检查 PASS，见 `s4-ios9-final-static-app-ready.png`、`s4-ios9-final-static-es2-next.png`。原生 NSURL 显示 HTTP 200、577 字节及正文内容通过，Safari 实际显示 example.org 段落正文，见 `s4-ios9-final-static-cellular-http.png`、`s4-ios9-final-static-safari-late.png`；被动观察确认 WLAN 未关联、蜂窝数据连接及实际收发。新一轮 Safari 重载未捕获到 example.org 的新请求，故本轮 NSURL 和 Safari 画面不单独充当去缓存的网络证据，沿用同一静态 GL/CommCenter 版本此前保存的真实 Safari GET→200 观察。至此，原生解锁、LA88 标签、ES1/ES2 和静态 3G 的 S5 前置项通过，开始在正式 VM 控制台继续安装与持久化验收。

最终静态输入轮通过原版电源菜单，唤醒后确认滑块实际显示，再触控滑动并观测原生 userspace teardown、`standbyok 1`、S5 及 CPU 停止；正式 VM 控制台随后从同一 OPFS NAND 冷启动。先前一次在屏幕已休眠时发出的关机手势没有进入菜单，未计为关机通过。另核对并清理 13 个已退役、无打开句柄的本地生成诊断镜像，释放 31,106,433,024 字节，保留其日志、当前三台测试 VM 的持久盘及 generation 22 回滚区；清单为 `cleanup-retired-generated-diagnostic-images.json`。

S5 的 iOS 9 正式控制台安装自编 `org.v86.InstallTest` 1.0 成功，原生验证回执和引导代次 24→25 均完成，见 `s5-ios9-console-counter-install.json`。从第二页主屏图标启动，实际界面先读到 0 次，连续真实触控后显示 3 次，见 `s5-ios9-console-counter-motion-tap.png`，将以 3 次作为冷启动回读目标。ARM64 专用测试包在检查阶段被拒绝，原因为 `application requires arm64, which iPhone 4s does not support`，未显示安装按钮，见 `s5-ios9-console-arm64-rejection.json`。这些结果仍未替代冷启动回读和 3D 游戏操作。

iOS 9 正式控制台原生安装 `org.v86.TilesTest` 1.0，提交代次 26→27；从主屏图标启动后，真实触控三个绿色目标，界面显示 `Green tiles: 3 saved` 且下一个目标为第 6 格，见 `s5-ios9-console-tiles-three-saved.png`，冷启动回读仍待执行。iOS 6 旧库更新前保存 32 MiB generation 19 引导区，SHA-256 `021b6fd0af5b96220735f1147ca07cc1b4af75ed29471d04df26dae729ecf3d1`，分块核验后删除重复分块。维护助手早期缺磁盘 entitlement，后续又因未触及不对齐接收缓冲的最后一页而提前失败；未达到旧文件比较，也未提交新代次。补齐末页后，原生读出的旧库 97,872 字节与引导区逐字节一致，完成新库写入、读回、卸载和原生停驻后提交 generation 19→20，SHA-256 为 `ce307f4a0ae22aec72b712caf517ecdd8350c468c7dccd249fb0a299e99787a8`。最初失败诊断曾在原生关机前结束，下一轮原版 FTL 记录收纳 58 spans；未将这次诊断轮算作 S6 普通冷启动。最后正常更新后的同盘冷启动正在复核。

随后清理另外 8 个退役的迁移、effaceable、PPN 和旧 N90 参考镜像，删除前再次确认无打开句柄，释放 16,997,150,720 字节，见 `cleanup-retired-pre-current-reference-images.json`。当前三台 VM 的持久盘、固件输入、常用回归种子和日志继续保留。

iOS 9 正式控制台已从用户原包准备、传输并原生安装 DH3 1.4.0。最终归档为 468,386,957 字节；原生注册与版本校验成功，完成 generation 28→29，见 `s5-ios9-console-dh3-install.json`。宿主 IPA 临时目录复核为空，准备归档已自动清理。原生 installd 的等待采样停在 BOM 文件写入，最终正常返回；未用标题或安装成功代替可操作场景与存档验收。iOS 6 新库冷启动的主屏及原生 ES2 像素回归通过，见 `s5-ios6-current-console-desktop.png`、`s5-ios6-current-native-es2-touch.png`。另外清理没有 VM 引用的旧修复前 OPFS NAND `7fdc3432-cdae-4e2a-837b-c731dc70da61`（4,246,440,960 字节），当前修复盘及引导盘均保留，审计为 `cleanup-retired-pre-repair-ios6-nand.json`。

游戏加载期间的原生 1 分钟自动锁屏会暂停前台场景；已通过 iOS 6 原版 Settings → General → Auto-Lock 将测试机设为 Never，实际勾选见 `s5-ios6-native-autolock-never.png`，后续 S6 各机型统一这一条件。当前 iOS 6 DH3 从主屏图标回到有动画的 3D 职业选择，真实触控选定 Warlord 并确认性别后进入角色命名，见 `s5-ios6-current-dh3-class-confirmed.png` 和 `s5-ios6-current-dh3-gender-confirmed.png`。仍须进入可操作关卡、保存并冷启动回读。

iOS 9 原版 Auto-Lock 也已实际勾选 Never，见 `s5-ios9-native-autolock-never.png`。iOS 6 DH3 通过原生屏幕键盘输入角色名 `Test` 并确认，开始新角色关卡加载，见 `s5-ios6-current-dh3-name-test.png`、`s5-ios6-current-dh3-character-created.png`。该角色为男性 Warlord，后续以名称、职业及关卡进度核对真正冷启动的存档回读。

iOS 6 DH3 新角色进入原生 `Tower of the Final Watch` 关卡，已实际拖动虚拟摇杆移动、按住攻击击败敌人并切换武器，教学提示随操作推进。画面中的角色为 `Test`、男性 Warlord，等级 1，暂停时星标计数显示 766（含义尚未独立核对）、金币 500、宝石 10、钥匙 9，见 `s5-ios6-current-dh3-playable-entry.png`、`s5-ios6-current-dh3-joystick-moved.png`、`s5-ios6-current-dh3-native-combat.png`、`s5-ios6-current-dh3-pause-menu.png`。输入参数另存 `s5-ios6-current-dh3-action-parameters.json`；这些动作发生在正常 rate=1 时钟下，但本轮与另一个 VM 的安装/游戏启动重叠，不作为 S6 FPS 数据。教程阶段 Main Menu 为禁用状态，现通过原生 Home 离开并关机，实际冷启动回读来确认游戏是否已自动保存该进度；尚未计为持久化通过。

iOS 6 游戏操作后从原生 Home 回主屏，使用电源菜单滑动关机；原版 launchd 完成 userspace teardown 并调用 `reboot(RB_HALT)`，正式控制台显示 Powered off 并关闭 CPU Worker。随后实际关闭旧浏览器页面，新建页面重开同一 VM `da000908-19e1-493f-81a5-2502e8c79cdf`；新 Worker 从同一 generation 20 引导盘和 NAND 冷启动，无内存快照。证据为 `s5-ios6-current-dh3-native-save-shutdown.json` 与对应串口。冷启动回读结果仍待确认，未把原生关机本身当作游戏自动存档通过。

iOS 9 同一原包的男性 Warlord `Test` 也已进入原生 3D 关卡，完成摇杆移动和按住攻击，界面星标计数达到 511 并推进到切换武器教学，见 `s5-ios9-current-dh3-playable-entry.png`、`s5-ios9-current-dh3-joystick-moved.png`、`s5-ios9-current-dh3-native-combat.png`。逐事件输入和当时正常 rate=1 诊断保存在 `s5-ios9-current-dh3-native-input.json`。iOS 6 的新页面冷启动已重新解锁并实际到达主屏，再点主屏 DH3 图标启动，当前仍是游戏标题加载；此前探针所命名的 desktop/role-observation 截图仅是采样位置，曾分别停在锁屏、Spotlight 和标题，均未据此标记桌面或存档通过。真正主屏为 `s5-ios6-game-cold-main-screen.png`，存档回读仍待实际游戏画面确认。

S5 冷启动回读已完成：iOS 9 的计数器显示 3 次，Tiles 显示 `3 saved` 且下一目标仍为第 6 格；两版 DH3 均从原生关机后关闭的页面重新打开同一持久盘，直接恢复男性 Warlord `Test` 和 `Tower of the Final Watch` 关卡入口，无需重新创建角色，金币 500、宝石 10、钥匙 9。实际画面见 `s5-ios9-cold-counter-readback.png`、`s5-ios9-cold-tiles-readback.png` 和两版 `s5-ios*-game-cold-after-title-touch.png`。据此通过应用内容与角色/关卡入口检查点持久化；关卡内星标计数 766→0，早期称其为 XP 缺少独立依据，不计为战斗计数保存成功。S5 范围与这一限制单列于 `s5-native-persistence-acceptance.json`。随后进入 S6，性能窗口将单机运行、正常 rate=1，并与先前双 VM 并行诊断数据分开。

S6 的 iOS 6 已完成三轮正式控制台普通冷启动与原生关机：首次桌面触控响应分别为 87,022、83,460、86,912 ms，触摸到首次像素变化为 118、104、351 ms；三个桌面参考图均实际核对。原测试页末尾把 13G37 的 `System Keybag loaded` 日志硬用于 10B329，完成后误报失败，现按 build 选取实际 FIPS 用户态标记；原三轮时序、截图、触控和关机数据未变，补充验证为 `s6-ios6-cold/corrected-userspace-marker-validation.json`。独立 60.002 s DH3 教程等待场景的全屏面板为 11.966 fps，帧时间 P95 为 101.5 ms；DH3 持续退役 IOSurface，存活 drawable 的计数不能相减为累计游戏帧数，因此只报告该全屏场景的实际面板更新，未声称战斗或 60 fps 达标。另清理无打开句柄的旧 WLAN 原型浏览器副本 2,295,525,376 分配字节；新 N90 对照正用当前发布图形库从用户原始 IPSW 创建，首次导入单列。

2026-11-28 用户明确要求 iPhone 4s 发布配置使用 parallel，协作双核只作为性能对照基线；4s + iOS 6 应在同条件下争取优于 iPhone 4 的启动与系统运行速度，不能仅凭两核数量判定性能通过。副核心传输新增调用核心自身的 EL0 地址/权限检查及共享物理页转发，保留空读 AGAIN、错误连接与不消耗失败响应的行为；A5 本地 AIC 选择实际发起 MMIO 的核心。自编 ARM/Thumb、解释器/JIT 四组真实副核心检查已通过跨页、未映射/只读目标、空读与本地核心编号；`make app-check app ios-tests` 通过。新建 A5 配置默认 parallel，正式控制台在冷启动边界将旧配置升级为 parallel，读取配置和恢复 RAM 时保留原模式及配置摘要。完整原生 parallel 冷启动、GLES、输入、游戏与存档验收仍在进行，尚未提交。


parallel 原生冷启动补充：修正副核心总线的高位 RAM 基址，并让机器线程继续运行独立 IOP；运行时锁、代码发布和 TLB 确认按宿主实例归属，IOP 上下文不再被误认为第 7 个宿主 Worker。新增真实 ARM/Thumb、解释器/JIT 四组跨页 EL0 传输、高位 RAM、IOP 自修改代码、深度休眠与显式 PMGR 停驻回归。A5 的 24 MHz 只读计数器使用共同机器时钟，parallel 运行时不再由单个线程丢弃其他核心已观察到的宿主时间；显式暂停仍排除暂停区间。`make app-check app ios-tests a64-parallel-tests` 通过。

共享时钟版本的正式 iOS 6 parallel 三轮首次桌面触控为 71,457、70,464、74,624 ms，触控延迟 321、333、158 ms，三轮均原生关机，无回退、无 panic、无丢弃宿主时间。当前库的 N90 对照为 69,290、67,225、75,415 ms，三轮均原生关机；中位数 69,290 ms，仍优于 N94 的 71,457 ms，故尚未通过 4s 启动不慢于 4 的目标。记录在 `s6-ios6-parallel-clock-final/cold-acceptance.json`、`s6-n90-cold-current/cold-acceptance.json` 与 `s6-current-cold-comparison.json`，不以历史 N90 数据或两核数量代替此对照。随后 41.185 秒的独立诊断观察中，AP1 请求包括 AIC 事件读取 27,441 次、L2 `0x7f0` 写入 23,814 次及大量纯 PMGR 寄存器读取；GLES 空读仅 280 次。IOP 嵌套时间 1.874 秒，机器片段包含时间 29.521 秒，两者不相加。现将 L2 的既有一致内存语义和 PMGR 只读视图共享给副核心，PMGR 写入副作用仍由主线程执行；此优化后的正式性能仍待重测。

13G37 parallel 首次冷启动真实解锁并响应桌面触控，耗时 238,291 ms；Dock 四项白色文字正常，见 `s6-ios9-parallel-final/desktop-0.png`。第二轮也在 303,761 ms 响应桌面，但关机脚本在电话界面仍加载时过早发出手势，未看到原生关机菜单而最终超时，不能算作完整三轮验收。此副本及额外 CPU 诊断均标为不计性能验收。快照中原生安装助手 PID 77 仍存活，同时有重复启动的助手；仍需核对与 lockdown bootstrap 重启的关系，未将它直接判为副核心传输崩溃。关机测试现先回到实际匹配的主屏，再核对 iOS 6 红色按钮或 iOS 9 白圈红色电源符号，确认原生菜单呈现后才滑动。后续仍须完成新版本的 iOS 9 原生 GLES、公共 NSURL 的 HTTPS 与无线开关、应用回读和独立帧率窗口，尚未提交代码。

13G37 parallel 原生图形复测：ES1 矩阵、光照、数组、VBO、纹理及已知像素检查通过；ES2 显示橙色三角形，实际触控按钮后背景由绿变蓝。Dock 的 Phone、Safari、Mail、Music 均为正常白色文字，证据在 `s6-ios9-parallel-native/parallel-native-desktop-settled.png`、`parallel-native-es1-pixels.png`、`parallel-native-es2-first-pixels.png` 和 `parallel-native-es2-touch-pixels.png`。副核心另新增宿主改写已由 AP1 编译的代码、复位并重新执行的 ARM/Thumb、解释器/JIT 四组回归，均通过。

联网验收边界更正：此前使用私有 CT PDP 断言的 HTTP 成功不足以证明普通应用可自动联网。新 ARMv7 公共 NSURL 探针 6.2 通过正式原生安装器安装，但未设置私有 PDP 断言时返回 `-1009`，Safari 同样未连接。蜂窝数据开关确认开启后，双 AP 原生日志显示普通接口已发布可用，CommCenter 的连接判定仍认为数据未附着；飞行模式恢复后现有注册通知可解析出 `kWCDMA`，仍未完成数据连接。证据在 `s6-ios9-parallel-native/native-both-aps-data-really-on.json`、`native-qmi-airplane-cycle.json` 和 `native-registration-replay-log.json`。该项仍未通过，不能据此前 HTTP 结果放行新的 S5/S6。诊断观察器均已恢复；一小时测试运行器到期关闭浏览器的轮次不计原生关机或性能通过，当前另用同盘恢复轮继续定位。已删除关闭且无打开句柄的旧 `s6-ios9-parallel-final/chrome` 副本，保留外部小型证据、原始干净盘和回滚数据，清理记录为 `s6-ios9-parallel-final/retired-profile-cleanup.json`。

公共网络探针 6.3 另确认可达性标志为 0、PDP IPv4 地址数为 0，普通 NSURL HTTP 仍返回 `-1009`。原生返回值观察在两个 AP 上记录到 48 次 `DataConnectionInternet` 选择覆盖，均将上下文写成 `-2`。原始 13G37 虚表中，`0x9CCF00` 只属于该连接类；新增本地普通 Internet 策略让它拒绝这个负数覆盖，后续上下文选择与可用性检查继续由原生代码完成。实际诊断已观察到原生选择 PDP 0，但同轮 CommCenter 退出，未计为联网通过。临时观察器的映射失效时拒绝恢复写入，整轮内存已销毁；后续崩溃报告检查使用 RAM 写入覆盖层，源盘写入为 0，未找到该时段的 CommCenter 报告，退出原因仍未确定。

新增 15 组实际 Thumb 执行检查覆盖三个加载偏移、返回状态、全部通用寄存器、SP、LR 和原生输出参数；与既有 876 组蜂窝策略检查及 `make app-check app` 均通过。新的静态 CommCenter SHA-256 为 `12a61eabd44103c07f5200a7cc0e3d9dc7b16238e483452c201a6467a01ada3d`。隔离测试盘已完成原生文件比较、fsync 与卸载，但恢复环境关机回调报 `Halt/Restart Timed Out`。随后独立原生回读核对完整新文件，在再次同步和卸载后由宿主停止维护 VM，提交并验证 generation 38 的配套启动信任；回执明确为 `nativeHalt: false`，此维护停机不计 S5。原始干净盘不变；更新前 generation 37 的 32 MiB 启动银行已保存回滚，SHA-256 为 `9a5e2ea7b3f0d262abb24f3db9a5ddab8efb0029c61490510202cf8a1822d6ad`。新的静态冷启动、自动公共 HTTP/HTTPS 与数据开关恢复仍待验收，S5/S6 与提交继续等待。

generation 38 静态 parallel 冷启动已完成用户要求的前置复测：原生触控解锁到桌面，Dock 四项白字正常；ES1 矩阵、光照、数组、VBO、纹理与像素通过，ES2 像素和 present 通过，实际按钮将蓝色背景改为绿色。公共 NSURL 探针 6.3 未调用自定义私有 PDP 断言，读到 WWAN 可达和 `pdp_ip0` 的 `192.168.86.100` 地址；HTTP 返回 200、577 字节，HTTPS 返回 200、68 字节，正文检查均通过，Safari HTTPS 实际显示 `Success`。同轮有 example.org/www.apple.com 的 DNS、HTTP GET/200、TLS SNI 与双向加密流量和 Wisp WebSocket 证据，WLAN 未关联。关闭蜂窝数据、开启飞行模式时各自请求返回 `-1009` 且收发计数不增长；重新启用数据后 HTTP 恢复 200，退出飞行模式后 HTTP、HTTPS 均恢复 200。手动熄屏 15 秒、Home 唤醒回锁屏及再次触控解锁恢复应用也通过，时钟保持正常 rate=1、无宿主时间丢弃。原生 CommCenter/SpringBoard/backboardd 在公共网络复测后仍为 PID 25/48/63。证据汇总为 `s6-ios9-native-context-cold/static-prerequisite-acceptance.json`；该轮没有修改客体指令，QMI 观察包装已恢复。`make app-check app ios-tests` 通过。接着复查 parallel 的 S5 保存及原生关机冷启动回读，并完成 S6；此轮诊断未计为性能样本，尚未提交。

parallel S5 的 iOS 9 写入轮：正式控制台在传输前拒绝 ARM64-only 包；原始 ARMv7 `V86InstallTest` 1.0 经原生安装器完成更新，generation 38→40。点主屏图标后保留原计数 3，再实际保存为 4；既有 Tiles 从图标打开后读到 3 分，触控保存为 4 分，下一目标为第 15 格。既有 DH3 1.4.0 从图标恢复 `Test` 与 `Tower of the Final Watch`，实际移动和攻击可见，金币 500、宝石 10、钥匙 9。此次关卡内星标为 25，未将其计为已持久化进度。首次关机滑动在 x=600 停住，触控释放已被客体读取；将可见滑块补滑到 x=639 后，原版 launchd 完成 userspace teardown，记录 `standbyok 1`，控制台显示 Powered off 并自动销毁 CPU，无 panic、无宿主强停。证据为 `s5-parallel-counter-native-install.json`、`s5-parallel-counter-four-saved.png`、`s5-parallel-tiles-four-saved.png`、`s5-parallel-dh3-native-combat.png`、`s5-parallel-native-shutdown-right-edge-result.json`。现已关闭原页面，从同一 generation 40 持久盘冷启动；4/4、角色检查点与同盘第二次交互的回读仍待实际画面确认。

parallel S5 的 iOS 9 同盘冷启动回读完成：原生主屏图标启动后，Counter 为 4，Tiles 为 `4 saved`、下一目标第 15 格；DH3 实际恢复男性 Warlord `Test`、`Tower of the Final Watch` 入口和 500/10/9 货币。关卡内星标 25→0，仍明确不计作战斗进度持久化通过。证据汇总为 `s5-ios9-parallel-cold-readback/s5-parallel-persistence-acceptance.json`。收尾再次观察原版电源菜单并滑动，原生 launchd 完成 17,742 ms userspace teardown、`standbyok 1`、S5 与 CPU 销毁；该次没有宿主强停，见 `s5-parallel-readback-native-off-final.json`。iOS 9 前置与上述范围的 parallel S5 通过，继续 iOS 6 parallel S5 及独立 S6 性能验收，尚未提交。

parallel S5 的 iOS 6 写入轮已通过正式原生安装器安装 ARMv7 `V86InstallTest` 1.0，generation 20→22；从图标打开后 0→1 并保存。Tiles 从图标读取旧 3 分并保存到 4 分，下一目标第 15 格。DH3 从图标进入 `Test` 的同一关卡，实际摇杆移动和攻击动画可见；随后原版电源菜单滑动完成原生 userspace shutdown 与 CPU 销毁，无宿主强停。证据在 `s5-ios6-parallel-native/`，此轮不是 S6 性能样本；现重新从同盘普通冷启动进行读回。

iOS 6 parallel 从同一 generation 22 持久盘、新 Chrome 页面冷启动后，实际主屏图标启动读回 Counter 1、Tiles `4 saved` 与第 15 格目标，DH3 恢复 `Test` 男性 Warlord、同一 `Tower of the Final Watch` 入口及 500/10/9 货币。关卡内星标 255→0，不计作战斗计数持久化通过。证据为 `s5-ios6-parallel-cold-readback/s5-parallel-persistence-acceptance.json` 及该目录实际截图；上述范围的两版 parallel S5 通过，继续 S6。

公共数据策略完成后的 iOS 6 parallel 正式三轮为 80,255、74,445、75,526 ms，中位数 75,526 ms；触控延迟 127、297、401 ms，三轮均原生关机，normal rate=1、无回退及宿主时间丢弃，实际三张桌面已核对，见 `s6-ios6-parallel-context-cold/cold-acceptance.json`。新 N90 对照首轮 73,626 ms，但后续 4 秒电源长按未出现滑块，整组三轮不计通过；原生 Home 唤醒、6.5 秒长按后实际显示红色滑块并完成原生关机，无宿主强停，失败及收尾证据保留在 `s6-n90-context-cold/`。正式控制台现采用实测长按时长（iOS 6 为 6.5 秒、iOS 9 为 5 秒），测试关机前另要求唤醒状态下的稳定主屏。此变更位于计时窗口之后，不改变上电到首次响应的采样逻辑。仍须完成 N90/iOS 9 三轮及工作模式帧率、内存对照，尚未通过 S6 或提交。

修正原生关机长按后的 N90 正式三轮为 70,447、73,837、70,235 ms，中位数 70,447 ms；三轮均实际桌面、触控响应及原生关机通过，normal rate=1、无宿主时间丢弃，见 `s6-n90-native-hold-cold/cold-acceptance.json`。对照同 CPU/图形资产的 N94 中位数 75,526 ms，仍慢 5,079 ms（7.21%），`s6-context-cold-comparison.json` 明确性能目标未通过。随后在相同 generation 22 盘种子、parallel 和正常时钟下做单独 JIT 阈值诊断：32768 对照的图标桌面匹配为 80,165 ms，SpringBoard 滑动 22.906 fps、P95 66.355 ms、Chrome 各进程 RSS 合计约 1142.8 MiB；该桌面匹配不是正式首次触控响应，不混入三轮中位数。RSS 含共享页，非私有内存或峰值。对照已原生关机，现测 8192 候选，发布阈值尚未变更。

相同 generation 22 种子的 parallel JIT 阈值 8192 诊断取得桌面匹配 87,462 ms、SpringBoard 16.051 fps、P95 117.125 ms、Chrome 进程 RSS 合计约 1199.5 MiB，本次未显示收益，因此不调整发布阈值。额外截图发生在第一个实测窗口前约 2.3 秒的预热阶段；滑动期间曾观察到 Spotlight，相关帧率仅作为这组相同动作的 SpringBoard 诊断，不升级为严格页面 1/2 场景验收。后续单独检查 50 微秒 TLB 宿主等待的调度成本，保留原生 TLBI/DSB 确认协议，不改客体指令或时钟。

现有 parallel 的独立 DH3 场景已实测 60,003 ms、573 次面板更新、9.550 fps、P95 133.695 ms；窗口前后均为 `Test`、Tower 入口、500/10/9 和星标 0，期间无宿主输入，normal rate=1、无回退或丢弃时间。副核心有 442,166 次设备请求、18,072 次 TLB 宿主等待。窗口后的 20 秒线程采样没有暂停调试器，不计入该 FPS；主线程的高频音频 `poll` 消息发送和 JS 显示扫描占用明显。随后原生关机完成，证据在 `s6-ios6-parallel-game-qualified/`。此为优化前基线，尚未计为 S6 性能通过。

按线程采样修正两处开销：I2S 仍逐次轮询推进原生 DMA 和 IRQ，但宿主 PCM 合并为最多 128 帧的消息；停止、变更采样率、DMA 尾部和旧/新快照的未发送样本均有回归。512 次单帧轮询在旧实现发送 512 包，新实现发送 4 包，完整立体声样本逐个核对一致。parallel 的 CLCD 现在先复制一份私有像素，再由同一副本完成比较、JS 影子和转换；只有机器实例可使用原生 SIMD 暂存，副核心仍拒绝操作它。回归在比较后改写原始像素，确认当前显示保留蓝色副本、下一次扫描再显示绿色，覆盖满亮度与缩放亮度；普通与共享 Wasm 均通过。独立显示微基准 600 次不变扫描约为 JS 417–450 ms、原生 123–124 ms，300 次变化约为暂存 JS 254–256 ms、原生 149–169 ms；这是局部基准，不代替原生系统性能验收。`make app-check app` 已通过，完整 iOS/并行回归与新版本原生性能仍待完成。

显示/PCM 候选的完整回归通过：`make app-check app`、`make ios-tests a64-parallel-tests`，另以共享 Wasm 明确启用 parallel 主实例核对原生显示暂存。新 N94 三轮实际响应 81,079、78,689、71,457 ms，中位数 78,689 ms；同版本 N90 为 72,457、77,676、69,187 ms，中位数 72,457 ms，两组三轮均实际桌面、触控与原生关机通过，normal rate=1、无时间丢弃。当前仍慢 6,232 ms，性能目标未通过，见 `s6-staged-pcm-cold-comparison.json`。这些局部改动没有证明普通冷启动收益，继续核对新版本固定游戏窗口和设备访问开销，尚未提交。


显示/PCM 候选的固定游戏对照补齐：同一关闭后的 generation 22 种子，parallel 窗口为 60,004 ms、704 次实际面板更新、11.733 fps、P95 116.705 ms；cooperative 有效窗口为 60,002 ms、715 次更新、11.916 fps、P95 100.920 ms。两版实际图像均为 Test、Tower 入口、500/10/9、星标 0，normal rate=1。cooperative 首个窗口因提前发出宿主 RSS 查询而排除，保留原始记录，以独立完整 60 秒复测计入；RSS 为浏览器各进程之和，含共享页，不是私有内存或峰值。该单窗口对照没有证明 parallel 优势，见 `s6-staged-pcm-game-mode-comparison.json`。同轮新扫描输出的原生 ES1、ES2 像素与点击变色、白色 Dock 标签通过，随后两种模式均原生正常关机，已清理不再使用的 cooperative COW 镜像并保留证据。

窗口后的只读设备统计显示 CLCD 命令 FIFO 存在大量逐字跨线程请求。新增 64 字有界宿主 FIFO，所有原始命令仍依次由设备线程解析，后续寄存器访问、原生内存屏障及暂停/快照前均排空。实例局部的待处理标志使无设备写入的屏障无需 JS 调用，A64 JIT 屏障在存在待处理写入时转入原生屏障处理。FIFO 的回绕、满队列、退出与 flush 用例，以及 ARM/Thumb 解释器/JIT 的延迟设备 DMB 发布顺序测试均通过；`make app-check app ios-tests a64-parallel-tests` 通过，日志为 `/private/tmp/n94-clcd-fifo-full-regression.log`。新候选的普通三轮冷启动仍在验收，环境为 `s6-clcd-fifo-environment.json`，尚未通过 S6 或提交。


CLCD FIFO 候选的三轮为 71,445、71,397、77,140 ms，中位数 71,445 ms；同期 N90 为 70,089、72,278、65,091 ms，中位数 70,089 ms，仍慢 1,357 ms，目标未通过。三轮实际桌面和正常原生关机均通过，见 `s6-clcd-fifo-cold-comparison.json`。随后独立、排除性能验收的启动 CPU 采样中，副核心的短宿主 `parallel_wait` 占 20 秒样本中的 1,262 ms；第二段 `Profiler.enable` 超时，保留失败记录，该诊断轮仍完成原生关机。现撤回之前实验性的短 ACK 休眠及其通知/计数通路，恢复原有有界自旋确认，保留 TLB 实际失效先于 ACK 发布的顺序修复。`make app-check app ios-tests a64-parallel-tests` 再次通过，三种 JIT 随机种子均零差异；新正式对照继续，环境与回归记录为 `s6-fifo-native-ack-environment.json`、`s6-fifo-native-ack-full-regression.log`，尚未通过 S6 或提交。


恢复原有有界自旋后的正式三轮：N94 为 74,605、71,340、74,038 ms，中位数 74,038 ms；N90 为 69,251、70,437、75,297 ms，中位数 70,437 ms，仍慢 3,602 ms。均实际桌面、normal rate=1 和原生关机通过，见 `s6-fifo-native-ack-cold-comparison.json`；没有证明短等待策略是启动瓶颈。随后将有界队列推广到 A5 的原始 MMIO 写入，完整保留 owner/宽度、64 位地址和值，并在读、屏障及停驻前排空，PL310 的原有共享路径保留。真实 Worker 包含 64 位字段、回绕/反压及 ARM/Thumb 解释器/JIT 的延迟 DMB 顺序回归，`make app-check app ios-tests` 通过，Wasm 与此前通过 a64-parallel-tests 的构建相同，见 `s6-mmio-fifo-environment.json` 与回归日志。此候选的 N94 三轮为 75,519、69,511、73,489 ms，中位数 73,489 ms；同期 N90 前两轮已低于此中位数，尚未通过目标，第三轮继续完成。下一候选检查 A5 的额外 16,384 指令返回上限，保留每 4,096 指令安全点和 AP1 的主动 kick，使 A5 可在请求之间使用普通 50,000 指令机器预算，另以持续忙碌 AP0 回归 I/O、IOP 和停驻；尚待构建验收，未提交。


MMIO 队列候选的同期 N90 三轮完成 70,052、72,168、70,204 ms，中位数 70,204 ms；N94 中位数 73,489 ms，慢 3,286 ms，见 `s6-mmio-fifo-cold-comparison.json`，仍未过启动目标。A5 主核机器预算候选保留原 4,096 指令维护安全点及 AP1 请求的主动 kick，将两次请求之间的上限恢复为普通 50,000 指令，减少设备和独立 IOP 的重复轮询。新增持续忙碌 AP0 下的真实 AP1 设备、DMB、IOP 和暂停回归，`make app-check app ios-tests a64-parallel-tests` 通过，三组随机种子零差异，见 `s6-a5-machine-budget-environment.json`、`s6-a5-machine-budget-full-regression.log`。该候选首轮桌面触控为 68,526 ms，完整三轮与同期对照仍待完成，未据单轮放行 S6 或提交。


A5 机器预算候选最终同期结果：N94 68,526、70,332、69,531 ms，中位数 69,531 ms；N90 76,897、69,164、68,251 ms，中位数 69,164 ms，仍慢 368 ms，未按“接近”放行。三轮均实际桌面与原生关机，证据为 `s6-a5-machine-budget-cold-comparison.json`。下一候选仅让单页 GLES 小回复直接走已核对权限的实际读，避免成功时的重复跨线程预查询；大缓冲继续先查可用性，空读与缓冲故障的优先级不变。ARM/Thumb 解释器/JIT 的小读故障与空 80 MiB 读回归、`make app-check app ios-tests` 通过，Wasm 仍为通过 a64-parallel-tests 的同一预算版本，见 `s6-a5-short-read-environment.json` 与回归日志。新三轮及同期对照继续，首轮 70,443 ms，未凭单轮或微小差距计为通过，仍未提交。


### 2026-11-28：公开固件 keys 内置

按用户要求，N90 10B329、N94 10B329 与 N94 13G37 的公开解密参数内置在 `src/ios/firmware_keys.js`，文件注明各自 The Apple Wiki 来源。新建向导缩为 Source → Name → NAND → Summary：Source 先检查 IPSW 的大小、机型、board、build 与 SHA-1，再自动逐项验证解密结果，全部通过后才可进入 Name；不再上传或粘贴 keys。CLI 默认同样匹配内置参数，`--keys` / `IPHONE4_KEYS` 保留为显式覆盖。IPSW 和生成的镜像仍只留在用户本地。

验证：三份真实 IPSW 均通过默认 CLI 的 5/5 组件解密与内容检查，三个 `ios_firmware` 浏览器流程均通过自动验证、Name/NAND/Summary、空名称阻止和 Back；`ios_dialog` 错误固件拒绝、17/17 工具单测与 `make app-check app ios-tests` 通过。验证未创建新 VM 或 NAND，证据保存在 `bundled-keys-acceptance/`。


S6 小读候选的第二轮在桌面缩放动画期间重复解锁，进入原生图标编辑状态，触控采样未稳定，整组失败且未接受性能数据。该失败清理路径曾在原生关机前关闭浏览器；随后原版 fsck 检出 Data 卷目录损坏，故保留日志并隔离旧副本，不再从它启动。现从关闭且无打开句柄的 canonical generation 20 COW 重建测试副本，原盘不变；原生文件系统检查为 clean。冷启动和帧率脚本现要求两次实际锁屏控件匹配才发解锁手势，并在失败后先尝试原生关机。新副本的正式 Counter 安装完成 generation 20→22，实际触控保存 0→1；Tiles 从 3 保存为 4、下一目标 15。DH3 与正常关机冷启动回读尚待完成，损坏的旧测试副本将在替代副本验证后删除。

重建副本的 S5 冷启动读回已视觉核对：Counter 为 1，Tiles 为 4 且下一目标 15，DH3 恢复 `Test` / `Tower of the Final Watch`、金币 500、宝石 10、钥匙 9；移动与攻击效果在写入轮实际观察到，未声称击败敌人或保存战斗星标。原生 fsck 为 `FILESYSTEM CLEAN`，时钟 normal rate=1、无丢弃，parallel 无回退；证据为 `s5-ios6-clean-revalidation/` 与 `s5-ios6-clean-cold-readback/`，读回轮的正常关机正在完成。

替代副本的 S5 写入与独立 Chrome 冷启动读回两轮均正常关机，完整验收为 `s5-ios6-clean-cold-readback/readback-acceptance.json`。确认关闭且无打开句柄后已删除损坏旧副本的 `chrome/`，日志、干净种子和回滚输入继续保留；删除前分配块合计 9,440,350,208 字节（非 APFS 物理释放量），清理回执为 `s6-ios6-post-jiggle-corrupt/retired-profile-cleanup.json`。随后开始 `native-lock-final` 同期三轮冷启动对照，生产构建哈希固定，单机运行。

`native-lock-final` 同期冷启动的 N94 为 78,486 / 68,707 / 73,215 ms，中位数 73,215 ms；N90 为 76,054 / 72,883 / 70,879 ms，中位数 72,883 ms，N94 仍慢 332 ms，六轮均原生关机，未放行 iOS 9 或计为性能通过，汇总为 `s6-native-lock-final-cold-comparison.json`。下一候选仅将 parallel A5 的机器执行预算从 50,000 扩为 100,000 条指令，仍每 4,096 条进入维护安全点并响应跨核 kick，cooperative 与 N90 预算不变；不修改客体时钟或指令。回归和新同期测量继续。

100,000 条预算候选的 `make app-check app ios-tests a64-parallel-tests` 全部通过，含 busy AP0 的 ARM/Thumb 解释器/JIT backdoor、MMIO 排队与 DMB 顺序检查，2/4/8 核同步测试 TLBI 2,000 轮 stale=0，三个 fuzz 种子无差异；原始日志为 `s6-a5-machine-100k-regression.log`。构建与脚本摘要冻结在 `s6-a5-machine-100k-environment.json`，正在重跑普通冷启动。

100,000 条候选同期 N94 为 73,344 / 74,126 / 67,524 ms，中位数 73,344 ms；N90 为 73,918 / 72,232 / 68,249 ms，中位数 72,232 ms，仍慢 1,112 ms。六轮均原生关机；由于未显示收益，执行预算已回到经过前序完整验证的 50,000 条，未将该候选保留为优化。系统/游戏矩阵被性能门槛阻止，没有新建 cooperative 副本。下一候选在 FIFO 上合并 pending 批次的通知，并用消费后重新检查 WRITE + CAS 关闭竞争窗口；每个 MMIO 包、顺序、屏障与有界消费均保留。增加真实 Worker、仅靠通知推进的 4,096 包检查和消费时并发发布检查，已通过；完整回归继续。

通知合并候选同期 N94 为 74,346 / 74,099 / 73,395 ms，中位数 74,099 ms；N90 为 77,115 / 73,413 / 65,191 ms，中位数 73,413 ms，仍慢 686 ms，六轮均正常关机，未放行后续矩阵；数据为 `s6-coalesced-wake-cold-comparison.json`。新增竞争测试和 `make app-check app ios-tests a64-parallel-tests` 全通过，保留有界 FIFO 的逐包执行和通知合并，尚未声称启动收益。下一候选只恢复 N94 独立 IOP 的常规 4,096 条量子，N90 的正常 1,024 条与等待宿主读盘时的 32 条限制不变；检验 NAND 工作是否受先前分配限制，保持时钟 normal rate=1。完整回归正在进行。

IOP 常规预算候选的 `make app-check app ios-tests a64-parallel-tests` 通过，包含实际 A5 Worker 与独立 IOP 运行、顺序屏障和时钟检查，三组 fuzz 均无差异。构建和源码摘要冻结于 `s6-a5-iop-quantum-environment.json`，单机同期冷启动对照继续。公开 keys 的显式 CLI 覆盖也用真实 N94 10B329 IPSW 复测为 5/5，保留原 CLI 对其他匹配归档的显式参数能力。

冷启动脚本与已通过 S5 的 `native-ui-probe` 手势存在采样差异：原脚本是 350 ms Down + 12 次 90 ms 移动，多个样本需二次滑动；探针采用 150 ms Down、约 16 ms 移动、100 ms 末端保持。现统一为探针的手势节奏，解锁移动 1,100 ms、关机移动 2,100 ms；每次解锁尝试分别保存控件截图和起止信息，避免覆盖第一次证据。此项单列为测量协议修正，未计为客体性能优化。原协议的四组实际 HTML 已随各自结果归档为 `measured-harness.html`。当前 N90 仍按已载入的旧协议完成三轮和原生关机，停止的只是等待中的 iOS 9 控制器，没有停止客体；下一完整对照使用新协议和固定构建。

旧手势协议的 IOP 候选同期结果已达到数值门槛：N94 中位数 73,268 ms，N90 中位数 73,925 ms，N94 快 656 ms，六轮均正常关机；数据为 `s6-a5-iop-quantum-cold-comparison.json`。因统一输入节奏，未把该旧协议组作为最终交付结果，也未启动其 iOS 9 控制器；后续 `native-gesture` 组在同一客体构建上采用与原生探针一致的手势，独立验收，不把测量协议变化算作客体加速。

统一原生手势后，N94 三轮 73,794 / 71,583 / 71,763 ms，中位数 71,763 ms；N90 三轮 70,030 / 67,892 / 71,767 ms，中位数 70,030 ms，N94 仍慢 1,733 ms。六个实际桌面截图均核对为白色 Dock、无编辑模式，正常 rate=1、无宿主时间丢弃，六轮原生关机；结果为 `s6-native-gesture-cold-comparison.json`。该启动预算仍未通过，未提交。后续逐台完成独立的 iOS 9 三轮与系统/游戏/内存数据，再据完整数据定位启动瓶颈；这不放宽最终提交要求。只替换等待中的预算控制器，没有停止客体。

2026-11-29 用户明确接受 iPhone 4s iOS 6 中位数 71.76 秒、iPhone 4 70.03 秒这组结果，iOS 6 启动目标据此验收通过，不再要求继续压低到 N90 以下。接下来的重点是尽可能优化 iOS 9 启动与桌面滑动 FPS，随后提交。当前 13G37 三轮为 204,709 / 228,642 / 209,725 ms，中位数 209,725 ms，均原生关机、正常 rate=1 且无丢弃，三个实际白字桌面已核对。启动期主核 JIT 达到 160 MiB 预算，前两轮有 767 / 868 次淘汰，主核编译累计约 2.7 / 2.9 秒。采用同一关闭盘种子的 160 / 256 MiB 有界缓存对照，保持 32,768 热度阈值、同一手势和时钟，逐项报告启动、28 次实际翻页（8 次预热、20 次计量）、P95 和 RSS；该诊断尚未修改发布默认值。

2026-11-29 的缓存对照保留了原始失败：160 MiB 在统一慢速协议下完成 28/28 原生页面终点，桌面匹配 207,981.595 ms，首次完整翻页 214,341.555 ms；8 次预热后的 20 个手势窗口共 35,217.745 ms、146 次真实 CLCD 更新，为 4.146 fps，帧间隔 P95 316.935 ms。每个计量窗口为 150 ms 初始接触、1,500 ms 移动和 100 ms 末端保持；4 秒最低终点等待、两次页面匹配和手势间停留在窗口之外。因此该数值仅称“手势窗口面板更新率”，不能当作完整动画段的呈现率。窗口后 Chrome 各进程 RSS 合计 1,435.5 MiB，含共享页，非私有内存或峰值。该轮实际第一页、第二页和结束主屏均核对，正常 rate=1、无暂停/丢弃并原生关机，COW 已清理。较大的 256 MiB 虽消除该次诊断的 JIT 淘汰，但单轮桌面为 215,102.505 ms，预热第 6 次手势没有返回第一页，未取得合格 FPS，不保留该候选。证据为 `s6-ios9-cache160-trial/reviewed.json`、`s6-ios9-cache256-trial/candidate-rejection.json`；失败候选也已原生关机后清理镜像。

失败候选的独立 CPU 诊断不计性能样本。20.11 秒采样中 `postMessage` 自身约 1.07 秒，主要来自 CPU 下一轮调度，包含必要投递和随后因 generation 过期而失效的唤醒；不能把这 1.07 秒全部视为可消除开销。新的宿主调度候选只作用于 dedicated Worker 内的 A5 parallel：合并已经排队的即时唤醒；每次宿主任务最多执行 64 个普通 `run_cores` 片段，并在片段边界检查 1 ms 预算。每个片段仍调用 IOP/设备维护，遇到非零休眠、原生断电、停止请求或 vCPU 错误即退出，不调整客体时钟。cooperative、N90 和 Node 调度保持原路径。`cpu_worker_scheduler_test.html` 的 15 项实际 Worker 检查及 `make app-check app ios-tests` 通过，构建冻结于 `s6-a5-host-batch-environment.json`；原生性能和模式矩阵仍须以该构建完成后才能提交。

后续排除轮进一步区分了输入与图形性能：原生 HID 管理器的最后 frame number、毫秒转秒时间戳和 liftoff 均与模拟设备一致；手工追加一次零接触扫描没有让先前忽略的手势执行。附加空扫描诊断 16 次、撤回后原模型 16 次均成功，故不据此增加硬件行为。自动化探针改用与正式控制台/冷启动相同的 `touch` 接触通道；新增测试用真实 `AppleMultitouch` 核对 down/move/up、固定接触身份和宿主鼠标移动/释放不会改写脚本手指，已接入 `ios-tests` 并通过。最终翻页协议在计量前检查 Dock 静稳，并记录最多三次原生页面校准尝试；正式 8 次预热加 20 次计量仍逐次校验，不在计量中重试。原先图标内部路径和冷输入失败轮均排除，保留完整原始日志，正常关机后从关闭的共同种子重建副本。不同路径或校准协议的 FPS 不直接相减声称收益。

### 2026-11-29：最终发布构建的原生矩阵

最终构建完成 N94 两版系统的 parallel/cooperative 和 N90 共五项原生检查。两种 A5 模式分别从关闭的共同盘种子启动，逐台测量；发布默认 parallel，cooperative 为诊断对照。所有计量窗口均为 normal、rate=1、无暂停、无宿主时间丢弃，parallel 无回退或 vCPU failure。下表的桌面耗时是各矩阵单轮的首次桌面匹配，不能替代正式控制台三轮的“首次触控响应”中位数。

| 机器与系统 | 模式 | 单轮桌面匹配（秒） | 桌面手势窗口更新率（fps） | 桌面帧间隔 P95（ms） | DH3 60 秒更新率（fps） | 游戏帧间隔 P95（ms） | Chrome RSS 合计：系统／游戏入口／游戏结束（MiB） |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| N94 iOS 6.1.3 | parallel | 72.310 | 22.369 | 65.690 | 12.016 | 115.910 | 1644.94／1780.72／1609.80 |
| N94 iOS 6.1.3 | cooperative | 84.964 | 26.689 | 50.335 | 11.966 | 101.290 | 2015.50／1607.61／1415.94 |
| N94 iOS 9.3.6 | parallel | 189.538 | 3.486 | 333.105 | 12.265 | 116.795 | 1877.81／2218.05／2030.19 |
| N94 iOS 9.3.6 | cooperative | 327.021 | 4.053 | 315.800 | 11.799 | 166.005 | 1704.84／1697.02／1591.81 |
| N90 iOS 6.1.3 | 单核 | 66.521 | 27.335 | 35.535 | 未测量 | 未测量 | 2225.31／—／— |

每项桌面均逐次核对 8 次预热和 20 次计量的全部 28 个原生页面终点。输入沿图标行间 y=575，使用正式触控接触通道；iOS 6/N90 移动 800 ms，iOS 9 移动 1500 ms，另有 150 ms 初始接触与 100 ms 末端保持。终点等待、像素匹配和手势间停留均不计入手势窗口，故这些值是该窗口的实际 CLCD 更新率，不是仅动画段的 FPS；不同系统动作时长不同，也不据此作跨系统性能结论。iOS 9 parallel 的 3.486 fps 仍明显偏低，当前结果没有证明桌面 FPS 改善。游戏均为实际 `Test` 男性 Warlord、`Tower of the Final Watch` 入口、V-stick 教程、500 金币／10 宝石／9 钥匙／0 星标场景；每项至少 60 秒无宿主输入，起止画面均核对。单轮游戏差异不构成 parallel 优势的统计结论。

RSS 在计量窗口外采集，为 Chrome 各进程 RSS 相加，包含共享页，不能当作私有内存或峰值。原生 ES1 的 matrix/light/arrays/VBO/texture/pixels、ES2 呈现和触控变色在四项 N94 中均通过；两项 iOS 9 的公共 v6.3 应用均读到 WWAN、`pdp_ip0` 已启用，并通过 HTTP 200／577 字节和 HTTPS 200／68 字节的预期内容，收发计数随请求增加。N90 读回 Counter=1，ES2 实际触控由绿变蓝。所有结束主屏的 Dock 标签均为白字，无图标编辑状态。

五项均在原生滑动关机后销毁 VM，两个 cooperative 临时 COW 副本确认无打开句柄后删除，原始种子保留。控制器收尾曾把 N90 的 cooperative 标记误归入临时副本清理；保护断言在删除前阻止了该分支，N90 原盘保留。修正清理条件后独立核对全部验收、关机、源码摘要和清理回执，未改写原始错误日志，也没有重跑或替换计量窗口。证据为本机 `build/iphone4s/s6-final-{ios6-parallel,ios6-cooperative,ios9-parallel,ios9-cooperative,n90-system}/accepted.json` 及 `s6-final-matrix-acceptance.json`。

### 最终 iOS 9 正式控制台三轮冷启动

在与旧 `native-gesture` 组相同的正式控制台、原生解锁与首次桌面触控响应协议下，最终发布构建取得以下结果。均从持久盘冷启动，不恢复 RAM，每轮之间原生关机。

| 构建组 | 第一轮（秒） | 第二轮（秒） | 第三轮（秒） | 中位数（秒） |
| --- | ---: | ---: | ---: | ---: |
| 宿主调度优化前 | 204.709 | 228.642 | 209.725 | 209.725 |
| 最终发布构建 | 258.691 | 200.398 | 174.215 | 200.398 |

本次中位数减少 9.327 秒（4.447%），但最终组第一轮较慢，样本跨度较大；这仅描述两组各三轮的观察值，不证明稳定的提升幅度。三个实际桌面均逐张核对白色 Dock、无黑色标签矩形、无图标编辑状态；全部采样为 normal rate=1、无暂停／宿主时间丢弃、parallel 无回退或错误，三轮均经过原生 PMU 断电后关闭 NAND，最终浏览器盘无打开句柄。未以旧路径 FPS 与最终路径相减声称桌面优化收益。

最终保留 160 MiB JIT 缓存、32,768 热度阈值、A5 主核 50,000 条预算与 IOP 常规 4,096 条量子；没有保留未显示收益的 256 MiB 缓存和 100,000 条主核预算。保留的改动包括有界 MMIO FIFO 与通知合并、A5 Worker 即时唤醒合并及有界宿主片段、统一跨核时钟、并行显示私有 staging 和 128 帧 PCM 合包，均保持每个设备请求、屏障、DMA 与中断的原有完成条件。

验证包括 `make app-check app ios-tests`、`a64-parallel-tests`、GLES 回归、15 项真实 Worker 调度检查，以及三份真实 IPSW 的 5/5 解密和浏览器四步向导。原生最终矩阵在这些源码与构建摘要固定后完成；最后只补充文档与验收记录。证据为本机 `s6-ios9-production-final-cold/{profile.json,visual-desktop-review.json,three-native-cold-cycles-controller.json}` 与 `s6-final-acceptance.json`，均位于 `build/iphone4s/`；原始固件、canonical 盘和当前可复测盘保留，已结束的 cooperative、缓存诊断及损坏旧测试副本按各自原生关机／无句柄回执清理。

### 2026-11-29：c2d00ef2b 审查修复与 iOS 9 启动诊断

四条审查意见均已修正：

- SWP/SWPB 先检查读写权限，再以宿主原子 exchange 提交 RAM 交换；扩展 RAM 在原有锁内交换。保留 SCTLR.SW、对齐、大小端及故障时目的寄存器不变的行为。真实双线程争用测试覆盖 SWP/SWPB 的解释器与 JIT，每组保留全部 60,000 次受锁保护的增量。
- 特权 CP15 ISB/DSB/DMB 接入普通屏障的设备排空、宿主 fence 和 TLBI 确认路径，ARM1136 的预取清理保持原分支。真实 ARM/Thumb Worker 分别测试三种 CP15 屏障的延迟 FIFO；另在 AP0 故意不确认 TLBI 时验证 CP15 DSB 与普通 DSB 的解释器/JIT 均不能提前发布结果。
- 启动介质的 kernel、tree、logo 均复制所验证视图的准确字节范围。合成 Mach-O、DeviceTree 和 logo 通过共享底层缓冲区的子视图直接启动，避免只测解包器而漏掉 starter。
- 冷启动每份诊断写入独立的 `sample-<cycle>-<index>.json`，实时控制器读取小型 `progress.json`；完整 `profile.json` 在原生关机和最终结束时汇总。关机后也更新 progress，允许控制器在没有下一次运行采样时继续下一轮。正常时钟检查同时适用于 `expect_parallel` 诊断。

新增 `dsb_wait_ms`、`dsb_wait_intervals`、`dsb_wait_max_ms`，计量 Worker 有界等待循环内经过的时间。旧 `dsb_waits` 仍是未满足确认的轮询次数。这些时间不是整个客体 DSB 的端到端延迟，也不是 OS 线程 CPU 时间；本次只在 normal rate=1 下解释它们。

在先完成正确性修复的构建上，同一持久盘连续两轮原生关机冷启动，首次桌面触控为 205,132.780 和 206,541.940 ms；两轮所有采样均 normal rate=1、无暂停/丢弃、parallel 无回退或失败。只读线程栈分别在 76.5–131.6 秒和 73.6–138.6 秒的样本中记录 `ccrsa_generate_key`，第一轮也直接记录 SpringBoard 的 `lockdown_copy_value` 等待。这些区间是采样边界，不是生成函数的准确入口/出口。到桌面前，AP1 有界等待循环累计为 2,259.213 / 2,356.606 ms，对应旧轮询计数 187,897,332 / 200,456,152。此两轮附有线程观测，只作为诊断组，不替代正式性能三轮。原始证据为 `build/iphone4s/s7-review-ios9-diagnostic/{profile.json,threads.jsonl,symbolized-threads.json,findings.json,accepted.json}`。

原版 lockdownd 的静态调用链进一步定位到 `resetPairingState`（0x21270）：它检查 `FirstPurpleBuddyCompletion` 和 `com.apple.purplebuddy/SetupState` 等状态，随后在 0x212a2 传入强制重建标志，最终经 `_check_keypair` 调到 2048 位密钥生成。线程中的原生返回链与此启动路径一致。现有准备代码会写入 `SetupDone`、`SetupFinishedAllSteps` 和 `ForceNoBuddy`，但这些偏好不能直接证明 lockdownd 的域状态已经完成；尚未直接读取并核对持久 data_ark 与密钥对象，不能把重复生成定性为保存失败。本次没有改写客体的设置完成状态、原版 lockdownd 或生成算法。

保留一个宿主 JIT 候选：ARM/Thumb 的无条件 DMB/DSB/ISB 在无待处理工作时直接生成宿主 fence，有 posted I/O 或 DSB 的 pending TLBI 时精确回到原解释器同步路径；IT 条件屏障和 CP15 权限检查继续走原路径。验证包括 `make app-check app ios-tests a64-parallel-tests` 和完整 `tests/a64/aarch32_page.mjs`；2/4/8 核同步禁例及 TLBI stale 均为 0，三组随机种子零差异。记录为 `build/iphone4s/s7-review-validation/candidate-passed.log`；初次夹具在 AP0 尚未确认代码发布时就断言 AP1 已运行 JIT，其失败保留于 `candidate-first-run.log`。修正后先确认 AP1 已执行编译代码，再故意扣住 TLBI 确认。

同一关闭盘在候选固定构建上完成三轮正式控制台冷启动，保持原生解锁、首次桌面触控响应终点和逐轮原生关机。首次触控为 **188,340.460 / 191,387.360 / 207,158.060 ms，中位数 191,387.360 ms**。相对先前发布组中位数 200,398.115 ms，观察值降低 9,010.755 ms（4.496%）。当前三轮仍有 18.8 秒跨度，原组也有很大波动，而且本次同时修正了采样协议；不能把差值全归因于 JIT 快路径，也不能据三轮声称稳定改善，150 秒目标尚未达到。

三轮所有采样均 normal rate=1、无暂停/宿主时间丢弃、parallel 无回退或失败；三个实际桌面逐张核对白色 Dock 标签、无图标编辑状态。三轮均观察到原生 PMU 断电、控制台关闭 NAND，收尾检查确认浏览器盘无打开句柄。正式组未挂线程探针或 CPU profiler，未修改客体代码或设置完成标记。构建、实际测量 HTML、原始样本和关机记录均在 `build/iphone4s/s7-review-ios9-native-barriers/`，验收及比较为 `accepted.json`、`comparison.json`、`visual-desktop-review.json`；先前修复构建的控制资产另存于 `s7-review-control/`。后续最有价值的诊断是核对原生设置完成域与已有密钥的持久读回，保留原生密钥检查，不将状态标记缺失未经验证地当作存储写回错误。

### 2026-11-29：关闭盘副本上的原生设置与配对密钥验证

在原始关闭盘的 APFS 副本上验证，原盘未启动、未改写。最初的 mobile purplebuddy 偏好只有准备代码写入的 `SetupDone`、`SetupFinishedAllSteps`、`ForceNoBuddy` 和版本号；实际 `/private/var/root/Library/Lockdown/data_ark.plist` 没有 `-FirstPurpleBuddyCompletion`。通过原生文件 API 备份偏好、仅移除三项跳过设置标记后，正常关机再启动确实进入原生欢迎界面。没有手写任何设置完成标记。

完整设置还暴露了一个既有图形兼容问题：原版 Setup 在条款页之后创建 Siri 引导时，`SUICFlamesView` 为空，`VTUIEnrollTrainingViewController::_setupViews` 随后因布局约束缺少首个 view 而抛出异常。原生 ASL 和 `Setup-2026-11-28-180440.ips` 保存了调用链。N94 iOS 9 准备路径原来只为 backboardd 和 SpringBoard 加载 GL provider；现将 `/Applications/Setup.app/Setup` 接入同一个系统图形库。仅增加 Mach-O 弱加载依赖并更新相应签名页摘要，原版设置指令、密钥算法和完成逻辑不变。

副本的修复使用项目原生恢复环境完成；原生块设备访问、HFS 重写和刷盘后，修改的 Setup 从普通冷启动中的原生文件接口再次读回，SHA-256 为 `f67cc78687e5437f4af677e5752786871a55d9a2111ad635cee11c8431606a6c`。修改涉及系统卷 91 个 4 KiB 页，回滚页和哈希保存在本机证据中。Data 卷和设置完成状态未由维护工具改写。临时自有维护程序随后从 Data 删除。修复后实际通过 Siri 页面，选择稍后启用 Siri、不发送诊断数据，点击原生 Get Started 进入桌面。

进入桌面后，原生 mobile 偏好包含 `SetupDone=true`、`SetupFinishedAllSteps=true`、`SetupState=SetupUsingAssistant` 和 `SetupLastExit`；Lockdown 的 data_ark 首次出现 `-FirstPurpleBuddyCompletion=1795921364` 和 `-ActivationStateAcknowledged=true`。这些值均由原版设置流程写入。

钥匙串通过原生 SQLite 只读接口查询，只选择 `agrp=lockdown-identities` 且 label 摘要等于 `SHA1(com.apple.lockdown.pairingkeypair)` 的对象。明文私钥不导出，保存的是记录号、创建/修改时间和加密对象的 SHA-256。设置前的不同冷启动曾观察到记录 37、39；本次原生设置完成前后，记录 39 保持不变，2048 位加密对象共 1,783 字节，摘要为 `d02d6defdda17581cca045d6c3c37bb5f725b9a7976022e6accc8bcd44cfca23`。

完成设置后通过原生滑动关机，确认 PMU 断电、NAND 关闭和浏览器盘无打开句柄，再克隆为独立验证盘。该盘从持久 NAND 冷启动，原生接口读回的上述设置状态全部保留；同一密钥记录仍为 39，创建及修改时间均为 `817612726.256366`（CF absolute time），加密对象字节数和 SHA-256 完全相同，确认这次关机再启动复用了原有配对密钥。验证盘随后再次原生关机并关闭浏览器。准备及验证会话均不计入性能三轮；证据为 `build/iphone4s/s8-ios9-native-setup-verify/{persistence-verification.json,reboot-state.json,reboot-key-metadata.json,reboot-key-fingerprint.json,profile.json}`。

独立验证盘的 110 个只读线程采样覆盖 90.811–326.558 秒，全部看到 lockdownd 主线程等待 Mach 消息，未采到 `ccrsa_generate_key` 或 SpringBoard 的 `lockdown_copy_value` 等待。采样开始前的执行没有覆盖，不能据此断言完整启动中任何时刻都没有 RSA 工作。SpringBoard 仍采到其他同步等待，包括 `_FigFlashlightRemoteCreate`，因此密钥复用不能保证消除锁屏前的全部延迟。符号化原始线程和摘要分别为 `symbolized-native-thread-samples.json`、`thread-sample-summary.json`。

原生设置完成后锁屏控件的实际外观发生变化，原参考图未通过保守像素匹配，验证轮采用手动原生解锁，故整轮耗时排除。正式三轮改用该验证轮实际就绪的原生锁屏截图作为参考，像素阈值、控件区域、解锁手势时长和桌面首次触控终点均保持原协议；这属于外观参考适配，不能算作客体加速。

本机证据位于 `build/iphone4s/s8-ios9-native-setup-clean/`，包括 `setup-crash.ips`、`setup-recovery-migration.json`、`setup-after-recovery-native-hash.json`、`native-completed-state.json`、`native-completed-key-metadata.json`、`native-completed-key-fingerprint.json` 与逐步原生面板截图。`make app-check` 以及 `make app ios-tests` 已通过。

### 原生设置完成后的正式 1× 三轮冷启动

独立验证盘原生关机、关闭且无打开句柄后，再克隆为正式三轮使用的关闭盘。正式控制台不挂线程探针或 CPU profiler，不恢复 RAM，也不修改运行中的客体代码。CPU WASM、两个 Worker、运行库和实际计时 HTML 的摘要全部与上次 `s7-review-ios9-native-barriers` 正式组三轮一致。

| 从上电开始（秒） | 第一轮 | 第二轮 | 第三轮 |
| --- | ---: | ---: | ---: |
| 内核识别根卷 | 13.957 | 10.717 | 11.214 |
| 用户态安装服务启动 | 29.379 | 25.675 | 26.862 |
| 原生锁屏控件就绪 | 159.779 | 150.404 | 152.448 |
| 桌面首次触控响应 | **169.730** | **159.406** | **161.645** |

首次触控中位数为 **161,645.430 ms**，比前组三轮的 **191,387.360 ms** 减少 **29,741.930 ms（15.540%）**，仍比 150 秒目标多 **11,645.430 ms**，本轮没有达到目标。完成原生设置确实使配对密钥跨关机保持不变，但设置同时正常更新了其他状态和持久缓存，锁屏参考图也按实际外观适配；三轮观察不能把全部差值都归因于 RSA，更不能用此前的采样跨度当作准确节省时间。

三轮分别验收 158、152、153 份计时样本，全部 normal rate=1、无暂停或宿主时间丢弃，parallel 无回退或 vCPU failure。六张原始桌面/触控后截图逐张核对白色 Dock、无编辑模式，Phone 图标在触控后实际改变画面。每轮均经过原生 PMU 断电和 NAND 关闭；第一轮关机滑动未立即完成时，只在首次触控终点之后补了一次实际原生滑动，保存了输入回执，不计入启动时间。最后 runner 正常退出，独立 `lsof` 核对正式浏览器盘无打开句柄，可作为已完成原生设置的后续复测盘。

正式组证据位于 `build/iphone4s/s8-ios9-native-setup-cold/`：`profile.json`、`measurement.json`、`comparison.json`、`accepted.json`、`visual-desktop-review.json`、`closed-profile.json`、`environment.json`、`setup-provenance.json`、`clone.json` 和实际计时控制器。剩余时间主要仍在用户态启动到锁屏之间：第三轮该阶段为 125.585 秒，锁屏到首次触控为 9.198 秒。下一步需独立定位这一阶段的服务依赖和实际等待，不能继续把已复用的配对密钥当作已证实的剩余瓶颈。

### 2026-11-29：启动服务依赖与 N94 NAND 读取诊断

从 S8 三轮结束后已正常关机的盘另建 APFS 副本，约第 20 秒开始每秒只读采样 SpringBoard、backboardd、lockdownd、mediaserverd、callservicesd、CommCenter 等进程。NAND 在 CPU Worker 上临时记录客体请求、缓存命中、缓冲区读取和底层 OPFS 同步读取；不改客体指令、设置状态或密钥。记录位于 `build/iphone4s/s9-ios9-service-diagnostic/`，原始线程与 NAND 为 `threads-nand.jsonl`，符号化线程为 `symbolized-threads.json`。

采样补出了此前 27–90 秒的空白：SpringBoard 在约 33–54 秒的多个样本中等待 BackBoardServices/FrontBoard；backboardd 同期曾等待容器目录查询。约 56.6–82.9 秒又采到 SpringBoard 的 `lockdown_copy_value`，但该区间及首帧前没有采到 lockdownd 生成 RSA 密钥，不能将每次 lockdown RPC 等待都等同于密钥重建。约 122.3–133.5 秒的连续 12 个样本中，SpringBoard 主线程等待 TelephonyUtilities。以上均为采样边界，没有精确跟踪每笔请求的入口、服务端开始处理及回复时刻。

同时发现媒体服务在首帧前反复退出：采样先后看到 mediaserverd 的 PID 43、106、126、138、148。原生 ASL/ReportCrash 将 SIGABRT 定位到 `HDR.videoprocessor`；媒体日志出现无法创建 EAGL context，随后申请数 GiB 的异常内存大小。原来的图形准备覆盖显示进程和 Setup，未覆盖媒体服务。候选将 `/usr/sbin/mediaserverd` 接入同一个 GL provider，不跳过 HDR 初始化或伪造音频路由回复。

在干净关闭盘的独立副本上，通过原生恢复环境仅修改媒体程序的弱加载命令和签名页摘要。原版文件 SHA-256 为 `558e5095ee8910321fc003023e2356f52aec407483df2d8cc7acff69a86b912b`，修改后为 `77a8e20520f436742e144c171b596513f9663aa3e18fbb6173a03c498fe08257`，原有 Mach-O 区段逐字节相同，系统卷只写入两个 4 KiB 页。启动信任 generation 从 41 更新到 42；回滚页、原生 fsync/设备同步和读回校验位于 `s9-ios9-media-seed/`。Data 卷、原生设置状态和密钥未由维护工具改写。

集成轮 mediaserverd 从约 27.7 秒到桌面保持 PID 43，并完成原生解锁、实际首次触控和 PMU 关机。该轮首次触控为 188,971.660 ms，只作集成记录，未证明启动加速。单轮结束后触发了计时页原有的三轮验收保护，保留原始错误；未将其改写成正式三轮通过。证据为 `s9-ios9-media-integration/{processes.jsonl,profile.json,native-processes.json,native-mediaserverd-log.json,native-closed-receipt.json}`。

NAND 诊断在首帧前累计 37,667 次客体页读取，缓存命中 1,488 次（约 3.95%）；客体数据计数为 617,136,128 字节，底层 OPFS 却读取约 8.12 GiB。宿主缓冲区读取累计约 3,841 ms，其中 OPFS 调用约 3,011 ms；客体页请求到回调累计约 5,546 ms，包含上述读取及复制/解码，三者相互嵌套，不能相加。这些是观察器测得的经过时间，不是线程 CPU 时间，也不是启动可节省时间的直接证明。

后续 NAND 候选仅对 N94 的 16 KiB PPN 页取消 16 页范围预读，仍保留每芯片一个所请求页的缓存，N90 的顺序预读不变。每次仍读取完整数据及 OOB，保留写入/擦除失效、排队顺序、错误回退和快照取消。新增检查覆盖按需宿主读取、重复页缓存、写入后的立即读回及 metadata、相邻页和擦除；`make app-check app ios-tests` 已通过。基线 CPU Worker 已单独保存，之后在含同一媒体修复的相同关闭盘副本上交错比较，避免把媒体修复与 NAND 策略的效果混算。

原始跨进程诊断轮在首帧后解锁停在半途，原生关机界面也未出现；尝试正常输入清理后结束了该失败副本，保留强制断电回执，未用其盘继续测量。该轮还含临时原生日志查询及一段离线符号化争用，全部排除性能验收。媒体迁移的首次维护因产物文件名被测试服务器拒绝而提前退出，系统页写入数为零；纠正产物格式后重新通过原生恢复流程完成，失败回执同样保留。

### N94 按页读取的同期交错对照

媒体修复后的同一关闭种子分别克隆为两个持久盘，按基线 1、候选 1、基线 2、候选 2、基线 3、候选 3 的顺序单机运行。基线加载单独保存的原 CPU Worker，候选加载按页读取 Worker；两组的客体系统、媒体修复、初始 Data、其余运行资产和输入协议相同。每轮重新创建 Chrome、Worker、CPU、设备和 RAM，保持正常 1×，无线程探针、CPU profiler 或运行时客体代码修改，结束后原生关机。

| 首次桌面触控（秒） | 第一轮 | 第二轮 | 第三轮 | 中位数 |
| --- | ---: | ---: | ---: | ---: |
| N94 原 16 页范围预读 | 178.311 | 170.130 | 175.339 | **175.339** |
| N94 按请求页读取 | 174.124 | 158.942 | 167.959 | **167.959** |

三对观察值均以候选更快，中位数相差 **7,380.485 ms（4.209%）**。保留按页读取，但这仍是本机各三轮的小样本，不证明固定幅度的稳定加速；中位差也不能直接等同于先前诊断的宿主读取时间。**150 秒目标未达到，候选中位数仍多 17,958.590 ms，也没有刷新 S8 的 161,645.430 ms 历史成绩。** 本次两组都包含媒体修复，没有单独量出媒体修复自身的启动收益或代价，不能把本组与 S8 的差值全归因于 NAND 或媒体改动。

为交错启动两个独立浏览器盘，每次计时页只运行一轮，使用原页面的 `max_desktop_ms=0`；页面自身的“到达用户态”PASS 不作为桌面验收。外部控制器要求六个不同的真实 power-on、每组恰好三次首次桌面触控、每轮 PMU 关机、所有样本 normal rate=1 且无暂停/丢弃、parallel 无回退或失败，并在每轮浏览器退出后验证无打开句柄，全部满足后才写入汇总验收。原三轮保护未改动，实际 HTML 摘要六轮相同，解锁参考、阈值和首次触控终点不变。

六轮分别验收 168 / 162 / 167 份基线样本和 163 / 151 / 161 份候选样本；12 张原始桌面及触控后画面逐张核对，Dock 标签为白色、无编辑模式，Phone 图标实际改变画面。首轮浏览器退出后的检查曾遇到 Spotlight 对浏览器日志/缓存的短暂只读句柄；等待其释放后独立验证无句柄，保留原启动样本，未重跑或替换该轮。目录及 VM 源配置预检失败均在创建客体前停止，未被计入启动样本。

汇总、构建摘要、原控制器和续跑控制器、独立核对、画面检查位于 `build/iphone4s/s9-ios9-nand-interleaved-v2/`；六份原始目录为 `s9-ios9-nand-{range16,page1}-{0,1,2}/`，均含实际测量 HTML、`profile.json`、样本、输入、原生关机及 `accepted.json`。保留的候选复测盘为汇总目录下的 `page1/chrome/`。

由于策略同时作用于 N94 iOS 6，另从正常关闭的 10B329 种子副本做一组基线/候选回归。首次触控分别为 **77,708.490 / 76,345.835 ms**，两轮均完成实际画面响应和原生 PMU 关机，normal rate=1、无暂停或丢弃、parallel 无回退。此单组只作兼容性及明显回退检查，不替代此前已接受的 iOS 6 三轮性能结果。证据为 `s9-ios6-nand-regression-v2/` 及 `s9-ios6b-nand-{range16,page1}-0/`。最终独立核对四个测量浏览器盘均关闭、无打开句柄；未启动或改写两个系统的原始关闭种子。


### 2026-11-29：恢复双核启动归因与 AArch32 候选

上次中断前的 `s10-ios9-cpu-attribution/` 已完整完成采样、原生解锁、首次触控和 PMU 关机。AP0/AP1 的 CPU profile 覆盖约 21–172 秒，原始文件为 `ap0.cpuprofile`、`ap1.cpuprofile` 和 `profile-bounds.json`。这轮挂有 profiler 和只读线程观察器，不计普通冷启动成绩。按采样间隔加权，两个核的页面分派函数自身各约 9.5/10.0 秒，地址翻译各约 5.3/5.2 秒；AP1 的 posted I/O 排空与同步设备请求 JS 帧分别约 10.0/8.0 秒。这些是宿主采样经过时间，包含阻塞和调度，不能相加视作整机可节省的 CPU 时间。客体 PC 观察中 AP0 仅在自身 JS 事件循环边界采样，AP1 则并发读取共享状态，均不能升级为退役指令归属普查。稀疏内核符号的最近前驱也不能可靠命名整个地址区间。

随后 `s11-ios9-mmio-attribution/` 从独立关闭盘副本启动，在正式 CPU Worker 上临时开启指令统计并包装设备访问；观察器不写客体代码。约 163 秒的计数点，AP1 经设备线程读取 AIC 事件约 13.2 万次；用户态 PC 样本除 SpringBoard 外也分散在 CommCenter、backboardd、locationd 等进程。按 TTBR 和进程链的最近记录匹配仅作定位线索，异步读取及进程执行映像变化不支持精确的每进程指令总账。该轮约 173.917 秒首次响应触控，之后原生 PMU 关机，耗时同样排除正式性能验收。

统计定位到几处可以直接复核的编译器缺口：约 1,819 万次 `0xFA06F20E`（Thumb 寄存器移位，LR 为移位量）落入普通 helper；A32 预取提示 `0xF5D1F00C` 也出现数百万次。Thumb LDREX 的固定 1111 字段被通用双目的寄存器判断误认为 PC，使合法指令每次都单步重新取指。当前候选允许合法的 LR 移位，按原解释器的合法编码将 PLD/PLDW/PLI 编译为提示，并让经验证的 Thumb 独占访问调用原同步 helper。独占监视、读写权限、异常、spin yield、时钟和客体服务行为保持原实现。

定向检查已完成：194 个 LR 移位场景和 14 个合法预取场景与 QEMU 一致，保留预取相邻普通加载的真实故障；保留编码的 UNDEF 行为另与 v86 原解释器比较，因 QEMU 对部分保留编码的选择不同，不将它们计为 QEMU 一致。独占访问的正常、清除、失败、别名、spin yield 和访问故障在普通/共享 Wasm 均与原解释器一致。完整页面回归及三组各 40 个随机程序零差异，`make app-check app ios-tests` 通过。真实双 Worker Thumb 独占锁压力检查随后也已在计时窗口之外通过，详见后续六组 60,000 次增量记录。

正式对照目录为 `s12-ios9-jit-interleaved/`，每一轮均从同一份已关闭的 `s9-ios9-nand-interleaved-v2/page1/chrome/` 重新 APFS 克隆，六轮顺序为旧/新/新/旧/旧/新。两版所有 JS、客体系统和初始持久盘相同，仅替换保存的普通/并行 Wasm；测量不挂 profiler 或线程探针，保持正常 1×、原生解锁、桌面首次响应和逐轮原生关机。该组的完整结果在后文 S12b 中列出；不据局部 helper 数量承诺 70–80 秒。


S12 首次旧版轮在原生解锁中途停止，没有桌面触控终点，整轮排除。经实际 touch 通道恢复后完成原生 PMU 关机（391.018 秒），没有宿主强停；失败目录为 `s12-ios9-jit-control-0/`。冷启动脚本原先仍使用 mouse-absolute/mouse-click，与已通过真实设备回归的 native-ui-probe 的 touch 通道不同。现统一为 touch 接触，保留 150/1100/100 ms 时序、16 ms 轨迹和全部图像判定阈值；touch 已有回归覆盖宿主鼠标移动/释放不能改写脚本手指。该协议改动同时用于两个版本，重开的正式组为 `s12b-ios9-jit-interleaved/`，不能把失败轮或新旧协议混合比较。

新增真实双 Worker Thumb LDREX/STREX 锁，与既有 SWP/SWPB 的解释器和 JIT 共六组均完整保留 60,000 次增量。S12b 前三轮实际首次触控为旧版 172.260 秒、候选 181.159/171.166 秒，均正常关机，尚不支持候选更快。第一对用户态到锁屏退役指令约 216.335/219.097 亿条，单步下降而整机未更快。完整六轮继续运行，冻结的第一候选源码另存于该汇总目录的 `stage1-a32.rs`、`stage1-page-tests.mjs`、`stage1.diff`。

后续第二候选的设计为：让 RegisterHelper 真正只同步经验证的显式 GPR mask（保留 PC/访问缓存同步及全页面异常/重试 epilogue），以及精确的最后 IT 槽 BX LR。同步用例新增 helper 之外的活跃寄存器变化以核对局部状态、spin yield 和故障退出；S12b 正式测量期间仍加载第一候选冻结资产；待六轮计时结束后才构建和回归。首次第二候选控制器为 `s13-ios9-jit-masked/controller.py`；失败排除和最终 S13b 三轮结果见下。


S12b 第一候选六轮已完成：旧版首次触控 172,259.820 / 181,824.960 / 174,292.495 ms，中位数 **174,292.495 ms**；第一候选 181,158.750 / 171,166.365 / 170,588.605 ms，中位数 **171,166.365 ms**。观察值只低 3,126.130 ms（1.794%），小于轮间波动，不据此认定稳定启动收益。六轮全部 normal rate=1、无暂停/丢弃、parallel 无回退/错误、原生 PMU 关机并关闭盘。六份桌面 Dock 像素逐字节相同，六份触控后 Dock 像素也相同；已实际检查代表画面的白色标签和原生 Phone 按压反馈。证据为该目录的 `comparison.json`、`accepted.json`、`panel-hashes.json`、`visual-review.json` 与冻结 `assets/`。

第二候选完成了真正的显式寄存器同步、IT 块最后一槽的精确 BX LR 和 UQSUB8 宿主 SIMD 模板。UQSUB8 不访问 guest FP/NEON 状态，不修改 NZCV/Q/GE；不含 simd128 的可移植 Wasm 保留原 helper。新增 9 个 UQSUB8 场景覆盖字节饱和、别名、谓词和关闭 guest FP 的情况，连同 7 个 IT BX LR、20 个同步用例与 QEMU 一致；普通、共享和可移植 Wasm 的定向状态比较均通过。完整 AArch32 页面用例、120 个随机程序零差异及 `make app-check app ios-tests` 通过。测试最初把 A64 C/EL1 测试框架的 helper 也算进门槛；已改为在销毁 VM 前读取 A32 专用计数，保留初始门槛失败日志，架构状态比较没有失败。构建及验证在 `s13-ios9-jit-masked/validation.json` 与 `validation/`。

第二候选首个普通轮首次触控 171,954.550 ms，但关机圆形滑块停在右端约 x=520，120 秒内未发起断电，因此整轮排除。原外部重试只观察左端控件，未识别这个位置。后续从实际圆形控件位置补做原生触控，原版 launchd 发起 shutdown 并由 PMU 正常断电，独立 lsof 确认盘无打开句柄；无宿主强停、未复用失败盘。原始 `failure.json`、`native-shutdown-timeout.png` 和 `excluded-native-closed-receipt.json` 保存在 `s13-ios9-jit-candidate-0/`，不改写为正式通过。

重新开始的三轮为 `s13b-ios9-jit-masked/`：同一冻结 Wasm、同一计时 HTML、同一关闭盘逐轮克隆；只在首次触控终点之后使用能够识别当前原生关机控件位置的输入重试，脚本与摘要在该目录，计时内不挂探针或 profiler。该组是对本 session 旧版三轮的后续复测，没有交错运行，不将其差值表述为稳定幅度。三轮首次触控为 **160,858.040 / 164,336.855 / 162,205.595 ms，中位数 162,205.595 ms**；相对本 session 同起点旧版的 174,292.495 ms，观察值减少 **12,086.900 ms（6.935%）**。三轮均正常 1×、无暂停/丢弃、parallel 无回退/错误、原生触控响应与 PMU 关机通过。三份桌面及三份触控后 Dock 像素分别与已检查的旧版代表画面逐字节一致；第二候选代表桌面也实际核对白字、正常图标与无编辑状态。证据为该目录的 `comparison.json`、`accepted.json`、`panel-hashes.json`、`stage-comparison.json`。该组没有刷新 S8 的 161,645.430 ms 历史观察值，不把不同客体状态/构建间的微小差值视作回退或提升。

同一候选构建的 iOS 6 单轮兼容性检查完成：首次触控 **77,015.970 ms**，实际桌面与白色 Dock、原生触控反馈、正常 1×、无暂停/丢弃、parallel 无回退/错误及 PMU 关机均通过，见 `s13-ios6-jit-regression/accepted.json`。此为兼容性与明显回退检查，不替代已经接受的 iOS 6 三轮性能结果。

**70–80 秒目标未达到。** 第二候选用户态到锁屏仍需 121.301–126.267 秒；邻近一秒采样点间双核退役约 204.94–212.13 亿条，旧版为约 214.53–221.34 亿条。采样边界及后台调度不同，这些数值不能当作必须执行的指令总量，也不能精确归因到服务。它们支持本轮主要是有限吞吐改善，没有消除用户 review 指出的额外指令主体；仍未形成逐进程/逐 RPC 的完整总账。后续冲击 80 秒应继续对齐 SpringBoard 的请求入口、服务端处理、设备就绪及回复时刻，并区分内核跨核锁与后台争用，不将更多局部 helper 降低直接换算成可省启动秒数。

收尾保留共同关闭种子、全部原始采样/失败证据、基线与候选冻结资产、最终 iOS 9 关闭盘及 iOS 6 兼容性盘。已删除本任务八个正常关闭且独立 lsof 无打开句柄的重复浏览器副本，回执为 `s13b-ios9-jit-masked/cleanup.json`；没有删除失败诊断盘或原始种子。

### 2026-11-30：CI、导入依赖与首启串口检查

PR #84 修正 ESLint、Rust 格式及平台状态所有权检查。Pages 从已核验的发布清单收集全部安装助手和两版图形适配库，构建前及部署后均按实际导入器的选择分别核对 N90/10B329、N94/10B329、N94/13G37 的依赖、内容摘要和隔离响应头。HTTP 404、返回 HTML 的 200 及错版资源均有负向用例。`721dcee63` 的两组完整 CI、图形回归和 Pages 全部通过；预览 `af3f74b1.v64-2ys.pages.dev` 的三种导入依赖核验通过。

BCM4329/4330 离线控制面补齐漫游触发值与差值、`allmulti`、多播 MAC 列表，以及 `mpc_dur`/`pm_dur`。阈值、频段与变长列表均验证长度和取值；快照保留配置并兼容旧状态。无线电没有进入 AP 省电或 MPC 睡眠，累计时长按实际行为返回零，未知功能仍返回不支持。控制、快照和设备传输回归通过。图形桥已开启的 13G37 新盘在约 125 秒的检查中，相关漫游、allmulti、mpc_dur、mcast_list 报错均为零；这不等于已解释全部首启耗时或其他钥匙包、诊断区提示。

首启测量还发现测试配置错误：`browser_runner` 将 `webgpu=1` 消费为宿主浏览器参数，原计时页却用同名 URL 参数决定 N94 的客体图形桥，导致新建测试 VM 的 `gles_proxy=false`。本轮 S14–S17 图形关闭诊断不得用于推断用户配置下的界面崩溃、根因或性能收益，已在各目录写入排除回执；未验证的可执行文件展开及 EAGL 加载顺序实验均未发布。此前 S13 正式记录的 `graphics.native` 非空，未由这个新建测试 VM 的问题否定。

计时页现始终为新建 UI 测试启用图形桥，拒绝图形桥关闭的旧测试配置，并在运行时检查桥接统计；同时允许实际锁屏控件确认黑色壁纸首帧，按原生屏幕状态唤醒。启动前复制失败直接返回实际错误，不再将无 `stack` 的异常记为 `undefined` 或等待不存在的 VM 原生关机。缺少测试介质的负向浏览器检查按预期失败。正确配置的独立复测位于 `v86-ios9-boot/build/iphone4s/s18b-ios9-first-boot-gles/`，`graphics-receipt.json` 核对实际图形桥、512 MiB、两核 parallel 及正常 1×；首次迁移和同盘后续冷启动须单独验收，70–80 秒仍未验证达到。

正确配置的新盘在 510,740 ms 出现原生锁屏，之后通过原生解锁、桌面图标触控及滑动关机。锁屏之后的人工操作等待和 CPU 采样未计作首启触控成绩。同盘随后两次冷启动的桌面首次触控为 164,571 ms、164,098 ms，均不再出现首次的 65 条 `set 4`、AKS `sel: 34` 或诊断区 2 失败；WLAN 的已修复控制请求也没有报错。原生状态跨关机保存，不能将新盘首次迁移与已有完成设置盘的启动直接混为同一项性能结果。

从该盘只读恢复环境取得的原版报告确认一次 `backboardd` watchdog，距上次成功应答 131.171 秒。报告中的 SpringBoard 等待 BackBoardServices/FrontBoard，DataMigration 等待 `_MobileInstallationUpdateContainerDataProtectionForMigratorOnly`，installd 位于 CoreFoundation 的 bundle 信息处理路径，containermanagerd 也已消耗明显用户态 CPU。约 254 秒的独立线程采样同样采到该数据保护迁移调用。这些证据定位到一次性迁移及 UI 服务重启的路径，并未把全部额外指令逐 RPC 分账，也不能证明修复某条串口提示便能省下这些时间。原始报告和符号化结果在 `s19-ios9-after-initialization/first-watchdog*.json`。

后续第二轮的自动关机滑动曾超时，另一轮也在从 Phone 返回 Home 的准备步骤超时，原始失败均保留。它们最终通过正常短按 Home、原生锁屏电源菜单和滑条内释放触点完成关机；没有强制断电。原版 launchd 打印关机请求、15,047 ms userspace teardown 和 `standbyok 1`，控制台到达 Powered off 并关闭 Worker。收尾改用实际控制台 Home 按钮的短按，iOS 9 关机终点由屏幕边缘 639 调整为控件内的 520；启动计时终点保持桌面首次触控。这些是测试操作修正，不作为产品启动提速收益。`s21-ios9-native-short-home/` 第一轮 177,922 ms 已自动完成原生关机；此前另有 225,169 ms 的启动观测，不能只取较快的两轮宣称稳定性能。完整三轮以该目录最终触控与关机回执为准，不将先前收尾失败的自动化轮次报告为三轮通过。


### 2026-11-30：iOS 9 游戏音频与固件向导

13G37 的准备代码原先将原版 `VirtualAudio.plugin` 改名为 `.v86off`，媒体服务无法建立输出端点；新导入保留该插件。恢复端点后进一步确认，iOS 9 的 I2S/CDMA 外设环将通道总字节数保持为零，由描述符给出长度。原 I2S 将零总数当作无数据，未调用 DMA。现在按 CDMA 实际消费回调推进帧数，覆盖短批次、描述符补充、部分传输快照及错误描述符，避免依据不变的总数推断消费量。

原生 Volume +/− 会改变 CS42L63 的 `0x1f` 扬声器增益，旧模型仅保存寄存器，没有应用到 PCM。N94 输出现应用原生扬声器增益及断电/静音状态，以最高合法增益归一化宿主满幅。N90 的默认 I2S 输出保持单位增益。只覆盖当前没有连接耳机的扬声器路径，不表示已实现整个 codec 的混音器或录音输入。

正式验收目录 `build/iphone4s/s24-ios9-game-audio-final/`：从正常关闭的独立盘克隆，完整冷启动全新编译的 CPU Worker，正常 1×、512 MiB、两核并行和原生图形桥，没有音频代码热替换。游戏实际进入 Tower 关卡，在 AudioWorklet 与浏览器混音器之后分别测量四秒：最大、中间、最低、恢复最大音量的 RMS 为 0.143184 / 0.002641 / 0 / 0.097965，最低档 177,152 帧全部为零，其余窗口均有实际声音。`native-game-audio.wav` 保留 44,100 Hz 双声道的 176,512 帧原生游戏 PCM；录音与后端统计的范围另记在 `native-wave-analysis.json`。前面的 S23 热替换只作定位，不计正式验收。根据用户范围不增加旧盘迁移功能，新创建的 iOS 9 磁盘使用此准备方式。

向导在没有选择 iOS 设备时不显示固件提示或空拖放框；删除两种 iPhone 4s 固件的用途说明及本地图形库文件选择器，WebGPU 使用站点发布的配套桥接库。`s24-ios-wizard-ui/` 保存空选择、iOS 6/iOS 9 固件页、原版 13G37 IPSW 完整校验与 NAND 页画面，未创建磁盘。`make app-check`、现有 `ios_dialog` 浏览器检查、完整 `make ios-tests`、定向 ESLint、Closure 和 Pages 构建通过。N90/10B329、N94/10B329、N94/13G37 的导入依赖内容检查及 404/HTML 200 负向用例通过；本次没有引入新的固件资源地址。


S24 的游戏声音与音量功能通过后，收尾读取原生 `stacks+mediaserverd` 报告又发现首次建立流时发生三次 `RPCTimeout ... reason Start`，依次终止 PID 43/160/164；S24 不作为首次流建立稳定性通过。栈中原版 VirtualAudio 位于 `AudioDeviceStart` 等待，初始 DMA 除播放通道 31 外，还启用了接收通道 32（I2S0 FIFO `0x34190038`）。旧模型只推进发送，接收一直没有完成回调。补入 N94 的接收 DMA，以相同采样时钟及独立游标写入未连接麦克风的零样本，完成实际描述符并触发原生 IRQ；不访问宿主麦克风，也不把输入样本送入扬声器。回归覆盖零总数/计数接收、短批次写入边界、部分接收快照、收发并行及关时钟停止。

最终候选为 `s25b-ios9-audio-duplex/`，再次从同一个正常关闭的 S24 源盘独立克隆，完整冷启动编译后的 Worker。首次流建立与后续两组只读观察的媒体 PID 均保持 **43**，收发两条 DMA 持续推进；全程没有代码热替换，时钟 normal rate=1、无丢弃/暂停、两核 parallel。关卡内再次测得最大/中间/最低/恢复音量输出 RMS **0.138083 / 0.002272 / 0 / 0.146766**，最低窗口 176,128 帧全部为零，其余均有实际声音，原生 PCM 录音保留于该目录。S25 的前一轮因并行构建/测试时宿主丢弃 242.48 ms 被严格前提拒绝，未进行游戏验收，已正常滑动关机并保留排除回执；未复用该轮测试盘。

同一 e1518c0a6 音量修复在 iPhone 4s + iOS 6 的独立冷启动回归中也通过四档实际输出与原生关机，证据为 `s24-ios6-audio-regression/`。预览 `97f5e815.v64-2ys.pages.dev` 已实际核对 25 项导入/运行时资源及三种机型配置：发布助手逐字节匹配，Wasm 魔数及隔离头有效，无 HTTP 404 或 HTML 回退；接收 DMA 补充仍须以其最终 CI/Pages 构建另行核验。

### 2026-11-30：空诊断区与锁屏动画对照

13G37 原版 `AppleIOFSNANDConfigAccess` 只报告两个 8192 字节区域，诊断客户端仍探测第三个 `AppleDiagnosticDataDisplay`。区域 2 的描述符容量为零、提供者指针为空，客户端却执行 `IOMalloc(0)` 并调用读取方法。该方法在任何 NAND I/O 之前返回 `kIOReturnError`（`0xe00002bc`），随后打印 `Failed to diags data region 2`。它不是下载固件文件时的 HTTP 404，也没有证据把首次迁移的数分钟归因于这次立即失败。

启动加载器现在只对 UUID `955c1a97d83f37e0a8e677bc374baded`、诊断 kext 原始 SHA-256 `5c6837620be60c67a03c8750d2c1ea1e4851f5e9ca62fa7e40087dd8bb3ab716` 均匹配的内核，向已加载 RAM 中的客户端方法加入空容量检查。空区沿原方法的空结果返回，有容量的区域继续原有分配、读取及错误处理。原始内核、IPSW 和 NAND 不改写，iOS 6 及其他内核不匹配此补丁。`tests/ios/n94-diagnostics.mjs` 执行实际 Thumb 检查并核对 ABI；本地 `s28-diag-lockscreen/native-region-test.json` 还执行了原版方法，确认区域 0/1 的成功和真正的读取错误保留，区域 2 不再分配、读取或报错。最终无轮询实验的构建在 `s28-ios9-first-boot-diagnostics/` 从从未开机的独立 S26 副本完成首启：仍出现 65 条初始化 `set 4`，但只读取区域 0/1，没有区域 2 失败，最后通过原生 PMU 关机。

双核检查另外复现旧的 TLBI 合并问题：AP0 已处理一次全刷新、随后可重新填入转换时，AP1 的下一次页失效仍可能被旧批次丢弃，DSB 因先前 ACK 提前结束。现在每个失效请求均推进等待序列，密集请求仅在接收端合并成本地全刷新；IC 的代码失效也在对应 ACK 之前处理。旧 Wasm 在第二次请求回归中失败，修复后的 CP15/原生 DSB × 解释器/JIT 四组均通过。此为一致性修复，不宣称它解释所有历史 UI 卡住或收尾失败。

锁屏文字与滑动解锁均纳入实际屏幕更新计数，正常 1×、双核 parallel、无时间丢弃；每轮检查锁屏控件与时钟像素，再确认原生桌面图标。一次八秒诊断曾采到 51,916 次跨核 GLES 空读预检，因此尝试过共享就绪状态和 0.25ms 可唤醒宿主等待。`s28-lockscreen-bounded/ab-completed.json` 的同机预热后六轮交替对照全部通过窗口有效性检查：原路径/候选的文字 FPS 中位数为 **23.178 / 24.381**，解锁为 **13.357 / 12.633**，触控到桌面为 **3502 / 3609 ms**。候选对两类操作的收益不一致，已完整撤销所有共享就绪和等待实现及其专用测试，不发布为帧率优化。没有实测到稳定的锁屏 FPS 提升。

该隔离测试盘已通过原生 PMU 关机并刷新关闭 NAND。此前 S28 control、旧 Wasm candidate 及 coherent 轮次的原生关机/返回桌面失败仍各自保留，不计通过；用户 localhost:8000 的运行 VM 没有被重载或改写。最终代码的 Closure、`make app-check`、ESLint、完整 `make ios-tests` 及 AArch64 Rust 八项测试通过；本机 AArch64 Rust 有原有 `smp.rs:500` unused-unsafe 警告，额外的 `-D warnings` 调用因此失败，正常测试不屏蔽该警告。

新盘诊断轮首次可见锁屏为 **616,529 ms**，未消除首启过慢；本轮中途做了只读诊断，不是与历史 510–524 秒轮次交错的性能对照。360–390 秒的 30 组等待栈中，SpringBoard 均等待 BackBoardServices/FrontBoard，backboardd 有线程等待 `__DMPerformMigration`，DataMigrator 同时有 DataMigration 和 MobileBackup 等待。采样器累计宿主观察耗时约 71ms；其他进程仍在执行，不能据等待栈把 30 秒全部视为可节省的空等。实际待机 PID 后续变化，须结合该盘的原生报告确认 UI 重启原因。

本轮还发现桌面验收的参考图问题：新盘保留 Messages，已准备种子的上半屏布局不同。真实新盘桌面对旧图的四区域误差为 21.068，超过阈值 12，导致桌面时间未记录，不能把测试继续运行时长当作实际启动耗时。现改比对四个固定 Dock 图标，同一真实桌面误差为 0.989、锁屏为 101.356；锁屏仍被拒绝。图像重放回执为 `dock-classification-replay.json`。已有实际桌面截图和原生关机，但本轮没有合格的首次桌面触控计时，不追认一个精确成绩。

同盘原生关机后的独立副本在 `s28-ios9-second-cold-diagnostics/` 冷启动：首次可见锁屏 **202,131 ms**、控件就绪 **203,255 ms**、桌面识别 **210,020 ms**、首次触控 **212,180 ms**，并通过原生 PMU 关机；`set 4` 为零。它验证初始化持久化和新的 Dock 识别，不是三轮性能成绩，也不是对旧 160 秒结果的交错 A/B。第一、第二轮到锁屏控件相差约 414 秒，不能把全部差值列为可消除的等待。

只读恢复环境从首启盘提取到四份原版 `stacks+backboardd` 报告。00:44:57 的报告明确记录一次既往崩溃、距上次成功应答 251.459 秒、距上次崩溃 120.509 秒；00:46:57 记录两次既往崩溃、371.567 秒未成功应答、120.114 秒距上次崩溃。首份报告的阻塞链更具体：backboardd 等待 `__DMPerformMigration`，DataMigrator 的线程 1034 等待 `__CTServerConnectionPerformMigration` 的同步 XPC 回复。CommCenter 当时累计客体 CPU 时间约 118.24 秒，installd/containermanagerd 约 66.26/65.82 秒。这些 CPU 计数及等待区间不能相加为可节省的启动时间，也不能直接证明虚拟基带未就绪；设备早在约 211 秒已报告 data_active。

第二次冷启动的只读报告比较只有一份新增记录，原因是 `Watchdog: taking a stackshot`，不是超时崩溃；其中 SpringBoard 在 `liblockdown` 的 `lockdown_copy_value`/`recvfrom` 等回复。不得把每个 stacks 文件都当作一次服务崩溃。原生报告和符号化结果分别保存在两目录的 `crash-reader/`；诊断助手只读打开原盘，恢复写入均留在可丢弃 RAM overlay，为读取全部报告仅在该助手 RAM 中重置了输出数量上限，没有改写系统服务。

安装助手启动到锁屏的邻近样本中，双核合计退役指令约 **1320.91 亿 / 405.93 亿**（首启/复启），平均约 **2.24 / 2.34 亿条每秒**；这里必须使用 `cores[].retired_instructions` 合计，顶层 `retired` 只有 AP0。额外指令包含重试、轮询及后台工作，不等于必做计算。首启到锁屏的数据写入约 476MB，复启约 37MB，同样仍需按迁移任务归因。大幅减少首启耗时应优先追踪 CoreTelephony 迁移的服务端回复、看门狗重启与真实初始化工作，常规启动则继续追 Lockdown；删除串口警告不能替代这些工作。当前没有到达 70–80 秒的证据。

### 2026-11-30：以新建虚拟机首次 Power on 为基准继续排查

本项终点明确为：从原版 IPSW 创建、从未启动系统的新 NAND，在正常 1×、512 MiB、双核 parallel 下第一次 Power on 到原生锁屏；同盘第二次冷启动不能替代此项。S29 的运营商目录缓存及来源版本元数据候选没有建立提速证据，均已撤回。未使用预写迁移完成状态来代替真正的初始化。

另外对照了原生文件保护属性：恢复环境看到的初始偏好文件为类别 3，首启后原生生成的对应文件为类别 4。恢复环境未加载运行系统的类别密钥，因此这不等于证明正常首启无法读取类别 3。S30 在未上电的新盘副本上，通过原生恢复 API 写入类别 4 的现有工厂偏好与同语义运营商目录缓存；保留首次迁移，不写 LastSystemVersion。该诊断盘约 120 秒已建立数据会话，但约 300 秒的只读线程采样仍看到 DataMigrator 等待 CoreTelephony 的迁移 RPC、CommCenter 位于 CFBundle 本地化信息读取路径，不能把通信在线作为迁移回复就绪。

同源未上电原始盘与候选使用相同冻结运行时，各自进行一次首次启动：

| 终点 | 原始盘对照 | 类别 4／目录缓存候选 |
| --- | ---: | ---: |
| 首次可见锁屏 | 515.330 秒 | 505.198 秒 |
| 原生锁屏控件就绪 | 516.493 秒 | 506.331 秒 |
| 原生解锁后桌面识别 | 523.252 秒 | 513.051 秒 |

首帧只差约 2%，而历史新盘已有约 510.740 秒的观测。此结果不支持大幅或可复现的提速，整个候选的 JS、原生恢复助手及发布二进制／来源清单均已撤回。端点附近双核指令数等原始对照见 `build/iphone4s/s29-first-boot-optimization/rejected-class-cache-comparison.json`，补丁仅留作被拒实验记录；仍未达到 70–80 秒，也未解决八分钟首启问题。

候选首次原生关机手势超时，失败回执保留；通过实际 Cancel、Home、Power 和更慢、末端保持更久的滑动成功原生关机，无强制断电。计时助手现仅调整 iOS 9 关机手势到控件内 x=550、3.5 秒移动、末端保持 1.5 秒；解锁动作、Power on 起点、锁屏判定和时间倍率不变。原始新盘对照按此手势自动完成原生 PMU 关机、刷新并关闭 NAND，回执 573.528 秒；关机操作耗时不列为启动优化收益。

一次完整 IPSW 导入候选在数据助手运行前遇到 NAND IOP 超时，未计为创建成功，日志保留在 `s30-boot-preferences-import/`。已清理本任务自己的五个失败／拒绝实验 Chrome 副本，保留日志和回执，可用磁盘空间从约 3.6 GiB 恢复到约 13 GiB；用户原有 Chrome VM 与原始新盘种子没有改写。后续详细日志探测中曾将 Debug 级别字符串误判为配置键；只读快照未发现日志目录，进一步反汇编确认 com.apple.DataMigration.plist 保存迁移上下文。该轮没有证明详细日志已启用，不列为日志验证或性能验收；继续核对 AppSupport 日志设施的实际配置。

日志探测进一步核对到原版 `__DMLog` 在输出前调用 `CPIsInternalDevice`，零返回直接结束；`Debug` 是级别标签，不能当作配置键。只在独立诊断 VM 中认证原版函数完整 136 字节后，临时将该函数的一处零返回分支替换为 NOP，其他内部设备检查、日志级别和迁移逻辑均保留；原版日志文件随后确实记录到迁移超时消息。诊断修改仅在 RAM，恢复时回读原始分支，未写磁盘代码。

较早误加上下文的 S31 轮未到锁屏，实际长按 Power 也未显示原生菜单，保留失败和原生关机不可用回执后强制销毁自己的副本，未计作关机通过。其诊断暂停也触发了正式计时页的正常时钟检查，整轮排除性能验收。新的 S32 从未上电的原始种子直接复制，不添加上下文偏好；使用单独的、每个样本明确带 `diagnostic_only`／`timing_excluded` 标记的诊断页，从约 60 秒开始启用日志。正式计时页的时钟检查未放宽。插件日志结果需另行核验，不能将启用记录当作已有插件耗时结论。

### 2026-11-30：创建与首启总耗时、被拒候选及探针边界

用户选择优先缩短「创建＋首次启动」总耗时。初始化移入创建阶段只有在总耗时也降低时才算收益；后续比较保留原版 IPSW 校验、真实 NAND 创建、正常 1×、双核及原生锁屏／解锁。

S32、S33 的原生日志各有 68 条迁移完成记录，均报告 success 1；日期文件和 `-latest` 是相同内容的别名，去重后插件内记录的耗时合计分别为 243.432、278.199 秒。较慢的任务包括 MIApp、SpringBoard、CommCenter 和 MCM 数据保护迁移。S33 在插件预估阶段还有 165.918 秒的日志间隔，80–225 秒的线程采样定位到 `MobileSafari.init → _SFSafariPreferencesDomain → MobileCoreServices/lsd → installd → containermanagerd`。不能仅凭间隔前的一行 AccountMigrator 日志把它归因于 accountsd，也不能将插件耗时合计当作 CPU 时间或直接可省时间。两轮均带 RAM 日志探针，只用于诊断，不作为无探针首启成绩。

尝试过空应用容器及数据保护属性准备、扩大原文件展开范围、空安装信任列表的快速返回、恢复助手固定 ASID 模式。这些组合没有通过完整的原生启动／解锁验收或没有形成稳定收益，JS、原生源码、助手二进制和来源清单均已恢复；补丁和失败数据保留在 `build/iphone4s/s29-first-boot-optimization/`。较大的文件展开候选在导入阶段约 248.749 秒完成校验＋创建，随后约 604.765 秒出现锁屏并在解锁时停滞，不能作为总耗时优化。它不是仅展开元数据的单变量对照。

固定运行时 ASID 标签同样撤回。同源未上电盘的较早观测为 auto 515.330 秒、固定 on 349.018 秒到锁屏；冻结 app 两份仅一个数值不同的后续对照却为 auto 559.614 秒、on 582.315 秒。较快的单轮没有重现。S40 的原生桌面和 PMU 关机通过；S39 只观察到锁屏、桌面，后续原生关机失败，保留原始与重试记录后销毁了自己的副本，不计完整生命周期通过。生产配置继续使用默认 auto。`BROWSER_APP` 允许计时驱动选择冻结的配置 bundle，避免改写共享构建产物。

S41 的独立诊断同时采集 AP0/AP1 宿主 CPU 样本及 20ms 客体 PC／页表采样。除迁移相关进程外，早期 `identityservicesd`、`lockdownd` 在原版 libcorecrypto 的多字乘加路径有明显驻留；不能将全部额外指令归给 SpringBoard 等待。内核 PC 的进程所有者未归因，不能用当时 TTBR 指向的 kernel_task 页表当作内核线程账目；用户页表记录按采样时刻选择，避免把复用的页表地址归到之后的进程。

宿主样本也显示重复非全局缓存清理的开销。曾尝试同一 ASID 的 TTBR 重写不再清理派生缓存，专用 A32 用例的填充次数从 1044 降到 22（标签模式 1 为 43），解释器、三个标签模式及显式 TLBI／ASID 切换输出都与 QEMU 相同，A32 MMU、A64 ASID 回归通过。但 S46 原生首帧 604.052 秒、锁屏控件 605.301 秒，解锁过渡停滞，后续 Home／Power 操作也未恢复；未通过产品验收，连同专用测试、Makefile 改动全部撤回，没有发布为启动或 FPS 优化。失败盘及回执保留，强制销毁不等于原生关机。清理脚本最初误引用 S39 的观察数据，错误原件另存，最终回执已用本轮原始 progress／samples 校正，不混用旧轮桌面时间。

读取更广的原生报告还揭示探针边界：带 RAM 日志修改的 S41 出现 DataMigrator 在 PhotoLibraryServices 内的两次 `SIGKILL - CODESIGNING` 和 assetsd 重复终止，缓存候选 S46 也有多个签名终止。已读取的无 RAM 日志修改原配置 S39 报告没有复现同样的 DataMigrator 异常；不能据此宣称签名终止就是产品八分钟首启的根因。S40 的报告另有 healthd 签名终止，也不能将所有签名错误归到日志探针。原始种子启动介质中的共享缓存逐字节摘要匹配原提取文件，127900 个 4KiB 签名页的宿主 SHA-1 校验全部匹配；这只验证文件来源，未证明运行系统 NAND／RAM 里的每一页都正确。报告读取使用只读源文件和可丢弃 RAM overlay。

因此停止修改共享缓存代码来开启日志，改用独立宿主 JIT 函数表入口追踪实验。其参数／返回值和共享内存下每个客体字节不变的测试通过；浏览器首次预检的共享内存解码错误已单独隔离，重新从未上电种子开始。诊断仍排除性能计时，只有真实原生验收完成后才用于后续归因。生产核心已重建并与接受版本的单核／并行 Wasm 逐字节匹配。当前仍未验证首启大幅提速，70–80 秒目标未达到。
