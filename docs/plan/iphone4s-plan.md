# iPhone 4s（A5）与 iOS 9 实施计划

下一条 iOS 主线选 iPhone 4s（`iPhone4,1`，N94AP）。目标是在浏览器中从持久磁盘冷启动 iOS 9，到达可触控的 SpringBoard，安装本地 32 位应用，并在完全关机后读回应用存档。先在同一块 A5 虚拟板上启动 iOS 6.1.3，用它定位从 A4 换到 A5 带来的问题。同期可独立推进 [iPhone 5s 的 ARM64 启动验证](iphone5s-plan.md)。

截至 2026-11-23，N94 的 S0–S3 已验收，13G37 可以从持久 NAND 冷启动并读回数据卷文件。现有桌面、IPA 安装和游戏存档验收来自 iPhone 4（N90）上的 iOS 6.1.3。[现有 iOS 使用说明](../ios.md) · [iPhone 4 验收记录](iphone4-plan.md)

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

用户仅用发布网页，从新恢复的 13G37 NAND 完成原版激活和首次设置。首次设置允许联网。随后在客体中开启飞行模式并关闭 Wi‑Fi，原生关机后从同一持久 NAND 冷启动，再验收锁屏与主屏操作。飞行模式是有效的桌面验收状态。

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

三套系统分别从发布网页冷启动。飞行模式关闭且蜂窝数据开启时，验证无需选择 Wi‑Fi，状态栏显示 **3G**，应用通过蜂窝接口完成 DNS 和 HTTPS 请求，且打开联网应用时不出现飞行模式提示。验证关闭蜂窝数据或开启飞行模式会停止转发，恢复设置时能够重新注册。iPhone 4s 的 13G37 还要验证从新恢复 NAND 通过网页完成原版首次激活，再从同一持久 NAND 在飞行模式下冷启动并完成 S4 交互检查。

上述验收通过后，移除 iPhone 专用的 `utun` 服务和客体助手、`v86 Wi-Fi` 无线设备与接入点实现，以及对应的配置、界面、构建入口和测试。用曾启用旧联网方式的持久 NAND 核对配置迁移、启动和数据保留。Wisp 继续为 3G 和其他现有使用方提供中继。[现有 IP 隧道](../../src/ios/network.js) · [N94 无线设备](../../src/apple/n94_wlan.js)
