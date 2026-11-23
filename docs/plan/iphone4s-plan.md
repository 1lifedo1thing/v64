# iPhone 4s（A5）与 iOS 9 实施计划

下一条 iOS 主线选 iPhone 4s（`iPhone4,1`，N94AP）。目标是在浏览器中从持久磁盘冷启动 iOS 9，到达可触控的 SpringBoard，安装本地 32 位应用，并在完全关机后读回应用存档。先在同一块 A5 虚拟板上启动 iOS 6.1.3，用它定位从 A4 换到 A5 带来的问题。同期可独立推进 [iPhone 5s 的 ARM64 启动验证](iphone5s-plan.md)。

截至 2026-11-23，N94 的 S0–S2 已按下文验收，13G37 固件已准备。现有桌面、IPA 安装和游戏存档验收来自 iPhone 4（N90）上的 iOS 6.1.3。[现有 iOS 使用说明](../ios.md) · [iPhone 4 验收记录](iphone4-plan.md)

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

用 `node tools/ios/ipsw.mjs manifest <ipsw> --keys <json>` 在本机生成含组件路径及 SHA-256 的清单。用 `node tools/ios/ipsw.mjs prepare <ipsw> <boot-media.img> --keys <json>` 保存供 N94 使用的引导素材和原始系统卷。N94 虚拟机按型号与 build 保存这份介质，控制台会显示 A5 的引导能力尚在开发。N90 继续使用既有 NAND 格式。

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

## S5　用真实应用验收安装与持久化

把安装器中的系统版本、架构切片和能力检查移到型号与 build 配置中。为 iOS 9 接入对应的原生安装服务和应用签名校验。先选一个可写文件的自编 ARMv7 IPA，再选一个 2D 应用和一个 GLES 游戏，固定应用版本、架构、测试动作与存档位置。已有 iOS 6 游戏可作为候选，逐个记录 iOS 9 上的结果。[IPA 检查](../../src/ios/ipa.js) · [现有安装流程与用例](ios-ipa-install-plan.md)

**通过条件**

从正式 VM 控制台安装本地 IPA，点主屏图标启动，完成一次有效操作并保存。游戏需进入可操作场景。原生关机，关闭页面，重开同一 VM 后从磁盘冷启动，再次打开应用并读回相同内容或游戏进度。另用仅含 ARM64 的包核对拒绝原因。

## S6　浏览器交付与性能验收

在同一宿主、浏览器版本、发布构建和 1.0× 客体时钟下做三轮冷启动。分别记录从上电到首次响应触控的桌面耗时、触摸到画面变化的延迟，以及固定游戏场景 60 秒内的实际呈现帧率和帧时间 P95。首次导入单独计时。协作双核作为基线，在相同盘种子和动作下比较并行 Worker 的正确性、速度与内存占用。首轮实测后按场景确定性能预算。[冷启动测量方法](../perf/ios-cold-boot-performance.md) · [游戏帧率采样方法](../perf/ios-infinity-blade-performance.md)

交付记录包括 13G37 的导入、双核、用户空间、桌面、应用和冷启动存档结果，并单列性能实测值。共用层改动运行现有 `make ios-tests`，另用本地 N90 固件复查桌面和安装。保存构建标识、输入摘要、测试动作和失败阶段，使两台机器的结果可以分别复现。
