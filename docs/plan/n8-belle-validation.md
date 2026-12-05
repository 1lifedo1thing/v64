# Nokia N8 Belle Refresh 实现与验收

S0 使用 Nokia N8（RM-596）原厂 Belle Refresh `111.040.1511`，产品码 `0598998`。对照环境固定为 qembian `a89bc13385d27e965b2e8e2e38224c916c258944`，实测 `sources.lock` 的 SHA-256 为 `93849628aadbc3f974e50c8c5462f6d2283c8605b5cdc3ba19a0a5ba56770d25`。锁定文件中的六个 Git 提交和十二个下载文件均通过校验。[实施计划](n8-belle-plan.md) · [上游源码锁定文件](https://github.com/emgfc/qembian/blob/a89bc13385d27e965b2e8e2e38224c916c258944/sources.lock)

## 固件输入

在 qembian 检出目录中运行以下命令，让 inventory 直接读取产品包目录。固定的设备 ID 选择俄语 `04.01` 语言层和通用 `C00.01` 客户层。`Resource/versions/sw.txt` 报告 `111.040.1511`、`2012-07-28` 和 `RM-596`。

```sh
device=nokia-n8-rm596-v111
python3 -I tools/fw/store.py import "$N8_FW_DIR"
python3 -I tools/fw/inventory.py --device "$device" --fw-dir "$N8_FW_DIR"
python3 -I tools/device.py check "$device"
```

| 原厂 FPSX 文件 | 字节数 | SHA-256 |
| --- | ---: | --- |
| `RM-596_111.040.1511_79u_prd.core.fpsx` | 131593310 | `beb56bfd9ce71f58eccd21377789061fd6b78a14404fe02ac2a78c94f0b9700f` |
| `RM-596_111.040.1511_04.01_Russian_79u_prd.rofs2.fpsx` | 59999064 | `e55320d461c17aaa48d443d019bcc644a8df68114cf74435b72f2ba55ec8491e` |
| `RM-596_111.040.1511_C00.01_79u_prd.rofs3.fpsx` | 25573 | `0592dad6e39fcf58a627fdb26f9db964bbfa6f5cf7159265a15c0bdedf20bf0a` |
| `RM-596_111.040.1511_U01.01_79u.uda.fpsx` | 124131369 | `c0fef4866808eb276dd8e47c2445bfcb1bd0a78bb567f9cf994b119255228157` |

| 解包产物 | 字节数 | SHA-256 |
| --- | ---: | --- |
| `core-flat.img` | 31686656 | `438c6d04e44dcda74d2f2ab56248ec4e9a69764f1188467c0257e81e8dccd99c` |
| `rofs1.img` | 99407776 | `b2ed22860c12f00c1100bc2a8edb6205f2f44e30fac82c17f7c9c8e2fd1f735f` |
| `rofs2.img` | 59983764 | `50559817d4398c7e0892659e40a55bf5f0d320861aff46a962b4762d5e731b2f` |
| `rofs3.img` | 464 | `4c29e8ac7310dd3b2132962c95815043f3c014cd2f6f984f746a296bf8515503` |
| `uda-c.img` | 267845632 | `183fac69e52d850145801dbc2425d53af38936e1cda236331e04e49b961be9f8` |

解包后的 CORE 链接地址为 `0x80000000`，`EDISP.DLL` 的镜像头位于原厂用户模块窗口起点 `0x8044FBD0`。盘种子用 `drive-image --no-uda` 创建，`C:` 与 `E:` 由客体在首次启动时初始化。[机型配置](https://github.com/emgfc/qembian/blob/a89bc13385d27e965b2e8e2e38224c916c258944/models/nokia-n8-rm596/model.toml) · [Belle 固件配置](https://github.com/emgfc/qembian/blob/a89bc13385d27e965b2e8e2e38224c916c258944/models/nokia-n8-rm596/firmware/111.040.1511/firmware.toml)

同版本地区包共用上述 CORE。导入器按原始文件名和 SHA-256 识别存档中的 23 个 ROFS2、17 个 ROFS3 和 8 个 UDA。清单记录所选分区，启动时按分区核对 ROFS。各地区摘要保存在[地区分区列表](../../src/symbian/n8_regional_files.js)。每条记录依次给出 FPSX 字节数、FPSX 的 SHA-256，以及解包后 ROFS 或补零到完整容量的工厂 C 盘的 SHA-256。[原厂固件存档](https://archive.org/details/rm-596-firmware)

## 构建环境

Apple Silicon 宿主的 QEMU 10.2.0 以 TCG 运行 Debian 13.7 x86-64 构建机，以 HVF 运行 Debian 13.7 ARM64 图形验证机。x86-64 VM 分配 6 vCPU 和 6 GiB RAM，使用 Podman 5.4.2。ARM64 VM 分配 6 vCPU 和 5 GiB RAM，另有 4 GiB swap 用于编译。两个虚拟机的 [Debian 云镜像](https://cloud.debian.org/images/cloud/trixie/20261001-2618/) 均核验 SHA-512。

| 输入 | 版本或摘要 |
| --- | --- |
| Debian x86-64 云镜像 | `debian-13-genericcloud-amd64-20261001-2618.qcow2` |
| Debian x86-64 云镜像 SHA-512 | `f46f0671a6e5bdec5291ab8972bae2f10e5408c2f64a74078f11efc2f06a436a9d0313ed50e0472542eeabf780e9f7c792ac0a314c6c20507fcd9fd81b468c3d` |
| Debian ARM64 云镜像 | `debian-13-genericcloud-arm64-20261001-2618.qcow2` |
| Debian ARM64 云镜像 SHA-512 | `d8470b8c6c38fead046c794b5800a5a7b96672d5bcf543cc230ceb0c4b8ace05ed341a0c8928045422243fde26b2f1f2f58e99244c65709ffda2e3d4b674dd5a` |
| 旧构建容器基础镜像 | `docker.io/debian/eol@sha256:4a306675b658d01a453bb89404daa87367f894b6ee62ea8f8980484099ca9bea`，i386 |
| Nokia Symbian^3 SDK 1.0 | `symbian_3_sdk_v1_0_en.zip`，SHA-256 `8838d687f0f80146338ca851185bb94700200be3bd32127b074201c76824b1d3` |
| qembian QEMU 源码 | `qemu-11.1.3.tar.xz`，SHA-256 `5a8289c7940dc77d3873c81a6c29ba3afe1446fc9d36e77fa1658cdbecb84b22` |

N8 的 EGL、OpenVG 和 OpenGL ES 客体转发库需要 Symbian^3 SDK 的 `epoc32`，通过 `S3SDK` 指定。用 `unzip` 解出 `data1.cab`、`data1.hdr` 和 `data2.cab`，从第一卷用 `unshield -L -d sdk -g CPP_API x data1.cab` 提取头文件和 ARMV5 导入库。`S3SDK` 指向 `sdk/cpp_api/epoc32`。`src/gcebe` 提供替代合成后端，重建其符号索引时将 `S60_SDK_LIB` 指向 `$S3SDK/release/armv5/lib`。[上游构建说明](https://github.com/emgfc/qembian/blob/a89bc13385d27e965b2e8e2e38224c916c258944/README.md#building) · [客体图形组件构建脚本](https://github.com/emgfc/qembian/blob/a89bc13385d27e965b2e8e2e38224c916c258944/src/khr/build.sh)

### 图形组件

使用 Debian Clang/LLVM 19.1.7（`1:19.1.7-3+b1`）、Debian GNU Binutils 2.44 和 qembian 的 Clang 构建入口。`tools/clang/build-elf2e32.sh` 构建 `elf2e32_next` `6a1d311f54098d2e41e43c2117bfbfe08ba00f11`，并应用 qembian 对它的补丁。先在图形编译所在的 qembian 检出目录完成固件 inventory，以便 GCE 后端解析原厂 XIP 导入。用下面的包装程序把写入 E32 DLL 的时间戳固定为 `2012-07-28 00:00:00`。[Clang 构建说明](https://github.com/emgfc/qembian/blob/a89bc13385d27e965b2e8e2e38224c916c258944/docs/research/clang-apps.md)

```sh
export S3SDK=/path/to/sdk/cpp_api/epoc32
export S60_SDK_LIB="$S3SDK/release/armv5/lib"
export GCC14="$PWD/build/n8-binutils"
mkdir -p "$GCC14/bin"
ln -s "$(command -v arm-linux-gnueabi-nm)" "$GCC14/bin/arm-none-symbianelf-nm"
tools/clang/build-elf2e32.sh
export SC_ELF2E32="$PWD/build/tools/elf2e32/elf2e32-fixed-time"
cat > "$SC_ELF2E32" <<'SH'
#!/bin/sh
for arg do
    case "$arg" in
        --elfinput=*) exec "$(dirname "$0")/elf2e32_next" --time=0xe1a38b,0x91b16000 "$@" ;;
    esac
done
exec "$(dirname "$0")/elf2e32_next" "$@"
SH
chmod +x "$SC_ELF2E32"
src/gcebe/build-clang.sh --device "$device"
src/khr/build-clang.sh --device "$device"
```

两次编译的 `gcebe/gcebe.bin` 和全部六份 `khr/*.dll` 产生相同摘要。`gcebe.bin` 为 12158 字节，SHA-256 为 `e4c99b51f526a37c6a548aac8da3460d516d782f0b14ce0617478382a005a376`。复制上述文件、`gcebe/gcebe.addr` 和设备配方目录中重新生成的 `composition/gcebe-patches.txt` 到 x86-64 qembian 检出的对应路径。

### 内核与镜像组装

按上游构建说明准备 `sources.lock` 的依赖。在 x86-64 VM 中，用 qembian 的 `container/Containerfile` 构建 i386 容器，把 `FROM` 固定到上表的摘要。安装容器依赖时可给 Podman 传入 `--network slirp4netns`。容器建好后使用断网的编译环境。[容器构建配方](https://github.com/emgfc/qembian/blob/a89bc13385d27e965b2e8e2e38224c916c258944/container/Containerfile)

```sh
export CONTAINER_ARGS='--network none -e MAKEFLAGS=-j4'
export TZ=UTC
scripts/setup-epocroot.sh
scripts/build-hosttools.sh

kernel=build/epocroot/sf/os/kernelhwsrv/kernel/eka/kernel
maps=()
for mapping in personalities/*/exec.map; do
    personality=${mapping%/exec.map}
    maps+=("${personality#personalities/}=$mapping")
done
python3 -I tools/personality/gen_exec_map.py "$kernel/execs.txt" "$kernel/execpers_map.h" "${maps[@]}"
scripts/build-kernel.sh
```

干净的 EPOCROOT 中，生成的 `sf/adapt/qemu/baseport/syborgfx/rom/kernel.iby` 仍从 `\epoc32\rom\syborg\ESTART.TXT` 读取启动配置。把该来源路径改为 `\epoc32\rom\syborgfx\ESTART.TXT`，使其指向该板级变体自身导出的配置。若已尝试构建过，也同步更新导出的 `epoc32/rom/syborgfx/kernel.iby`。

在本地 qembian 的 `scripts/build-standins.sh` 中，让构建 ROM 的 AWK 跳过现有 `time=` 行，并在写 `romname=` 后写入 `time=28/07/2012 00:00:00.0`，使 XIP 时间戳和图形 DLL 使用同一日期。确认固件 inventory 和图形组件已可用后构建 `syborgfx`，然后组装两次并比较相同的四个只读产物。

```sh
device=nokia-n8-rm596-v111
romdir=$(python3 -I tools/device.py paths "$device" dir)
first="$PWD/build/n8-s0-assembly-1"
second="$PWD/build/n8-s0-assembly-2"
mkdir -p "$first" "$second"

python3 -I tools/device.py build "$device" --kernel --out "$first/ROM.img"
mv "$first/ROM.img.rofs" "$first/ROM.rofs"
cp "$romdir/syborg-device.dtb" "$first/syborg.dtb"
cp "$romdir/hybrid-manifest.txt" "$first/hybrid-manifest.txt"

python3 -I tools/device.py build "$device" --no-standins --out "$second/ROM.img"
mv "$second/ROM.img.rofs" "$second/ROM.rofs"
cp "$romdir/syborg-device.dtb" "$second/syborg.dtb"
cp "$romdir/hybrid-manifest.txt" "$second/hybrid-manifest.txt"

for file in ROM.img ROM.rofs syborg.dtb hybrid-manifest.txt; do
    cmp "$first/$file" "$second/$file"
done
python3 -I tools/device.py drive-image "$device" --kind nvmem --no-uda --out "$first/C-blank-seed.img"
python3 -I tools/device.py drive-image "$device" --kind nvmem2 --no-uda --out "$first/E-blank-seed.img"
```

两次组装的 `ROM.img`、`ROM.rofs`、`syborg.dtb` 和 `hybrid-manifest.txt` 逐字节相同。XIP 的原厂用户地址从 `0x8044FBD0` 起，组合清单保留了 1692 个原厂用户文件，并在用户区之后放置 39 个开放内核侧文件。`gcebe` 位于该区之前的 `0x80300000`。组合 ROM 根目录位于 `0x82377754`，`efile.exe` 的目录项位于 `0x823692D4`。

| 组合产物 | 字节数 | SHA-256 |
| --- | ---: | --- |
| `ROM.img` | 37199872 | `91cfcdb65838acbd6725005f102031132299f0b7b7e785a04d4302e3b1c2cd27` |
| `ROM.rofs` | 159612928 | `89ec579140c0aa7cc7102e65fd289cbc6cbd2d7e17590413e1ed0de5d22162cb` |
| `syborg.dtb` | 2533 | `cbb986294b68586d85d3d2c6dca82e3d3f4f6001a143bd9f8cb4b22618ba8714` |
| `hybrid-manifest.txt` | 93344 | `63617882e19dd2c657e000724a0a18396ef57581cd1cd7beef7e07f74e32b1e0` |

## 虚拟板预检

ARM64 上的 QEMU 11.1.3 使用固定 Syborg 源码并启用 LTO。ARM64 Linux 来宾的无窗口 EGL 后端在 `LIBGL_ALWAYS_SOFTWARE=1` 时报告 Mesa 25.0.7（`25.0.7-2+deb13u1`）和 llvmpipe（LLVM 19.1.7）。先用一条 ARM 自循环指令验证 `-M syborg -cpu arm1176 -m 300M` 的引导桩。复位 PC 为 `0x00000000`，在 `0x00010000` 交接时，`R0/R1/R3/SP/LR=0`，`R2=0x08000000`，`CPSR=0x400001D3`。`R2` 指向有 FDT 魔数的启动设备树。GDB 读得 `MIDR=0x410FB767`、`CTR=0x1D992992`、`FPSID=0x410120B5`、`SCTLR=0x00050078`、`VBAR=0`。

| QEMU 实测映射 | 物理地址 |
| --- | --- |
| 300 MiB RAM | `0x00000000–0x12BFFFFF` |
| 256 MiB ROFS 窗口 | `0x60000000–0x6FFFFFFF` |
| 显示与图形传输 | `0xC0005000`、`0xC000F000` |
| `C:` NVMemory（MTD 0） | `0xC0010000` |
| `E:` NVMemory（MTD 1） | `0xC000D000` |
| 平台寄存器及设备树窗口 | `0xC0011000–0xC0018FFF` |

空白 `C:` 与 `E:` 文件为稀疏镜像，逻辑大小分别为 256 MiB 和 8 GiB。在 APFS 上生成文件后，两者都占 0 个数据块。设备树由固定版本的 Syborg BSP 原始 DTB 调整 framebuffer 到 360×640 后得到。

| 本地预检产物 | 字节数 | SHA-256 |
| --- | ---: | --- |
| `C-blank-seed.img` | 268435456 | `a6d72ac7690f53be6ae46ba88506bd97302a093f7108472bd9efc3cefda06484` |
| `E-blank-seed.img` | 8589934592 | `ebfb4ef19ae410f190327b5ebd312711263bc7579970e87d9c1e2d84e06b3c25` |

## 原厂固件交接

用 `sydb start --paused` 启动上述 ROM 后在 `0x00010000` 设硬件断点。实际 ROM 复核了预检中的 `R2`、`CPSR` 和 CPU ID，并在交接处以 `0xEA00007E` 分支至 `0x00010200`。`0x08000000` 是 QEMU 修改后的启动 DTB，`0xC0012000` 可读到独立提供的原始 DTB。串口记录内核选择 `Symbian 10.1`，使用 44 个 fast、277 个 slow 调用槽和 `472+48` 字节的装载器结构。启动后依次出现 `SYBROFS` 三层本地盘、EStart 和原厂 `startup.exe`。

从生成的 XIP 读出 `ESTARTCOMP.TXT`，核对 `D:` 为本地驱动 0 的 RAM 盘，`C:`/`E:` 分别为本地驱动 1/2 的 NVMemory FAT 卷，`Z:` 为本地驱动 9、10、11 的三层复合只读卷。

## 原厂界面验收

在 ARM64 VM 完成相同产品包的 inventory，复制并核对四件组装产物。将 `ROM.rofs` 链接为 `ROM.img.rofs`，将 DTB 放到 `tools/device.py paths "$device" dtb` 指定的位置。验收使用 qembian 的默认无 SIM 配置，将实例的以太网限制在本地虚拟网络，并用新建的空白 `C:` 和 `E:` 运行。QEMU 使用 Mesa 的软件 EGL 后端。

```sh
device=nokia-n8-rm596-v111
export SYBORG_QEMU="$PWD/build/qemu-modern/install/bin/qemu-system-arm"
export LIBGL_ALWAYS_SOFTWARE=1
rom="$PWD/build/reference/ROM.img"
ln -sfn ROM.rofs "$rom.rofs"
cp "$PWD/build/reference/syborg.dtb" "$(python3 -I tools/device.py paths "$device" dtb)"
python3 -I tools/instance.py create n8-belle-ref "$device" --ephemeral
printf '\n[overrides.board.network]\nethernet = "user,restrict=on"\n' >> build/instances/n8-belle-ref/instance.toml
sydb=(python3 -I tools/sydb/sydb.py --instance n8-belle-ref)
"${sydb[@]}" start --fresh --no-uda --rom "$rom" --audio none --no-wait
```

首次空白盘启动时 `E:` 格式化写入整个 8 GiB 卷。该阶段画面为黑色，约 141 秒后串口开始记录后续服务。首轮日志在 146.2 秒载入 `EwSrv.exe`、166.2 秒载入 `startup.exe`、166.3 秒载入 `homescreen.exe`。约 220 秒采集的画面显示俄语语言选择向导。选择 **English** 并确认语言重启，然后为测试选 **Afghanistan**，接受日期 `29/07/2012` 和时间 `09:00`，到达显示 **Offline** 的原厂主屏。

1. 按菜单键打开应用菜单，触摸启动 **Settings**，确认设置分类加载，再返回菜单。
2. 向上拖动应用菜单，触摸打开原厂 **Notes → Create note**。用触屏数字键盘输入 `861511`，收起键盘后按编辑页的勾，核对 Notes 列表显示 `861511`。
3. 原厂 **Files** 显示 **C: Phone memory**（232.3 MB 空闲）和 **E: Mass memory**（8.0 GB 空闲）。返回主屏后将 N8 电源键 F4 按住 2.2 秒。QEMU 报告 `shutdown`，sydb 报告 `power: off`，再用 `sydb stop` 结束第一轮 QEMU 进程。
4. 运行同一条 `sydb start` 命令并省略 `--fresh`。冷启动前后两块盘的路径和 inode 相同，QEMU 进程已替换。关机后冷启动前，`C:` SHA-256 为 `710e04271ba745468e68fa83a9cf9198816efdc3c84c9ea494a1c4d85acf8e84`。
5. 冷启动日志在 69.7 秒记录 `System start ok`。从主屏打开菜单并滚动到 **Notes**，等菜单停止滚动后打开，列表显示上一轮保存的 `29/07/12 861511`。由 **Notes** 返回菜单，再按菜单键回到主屏。
6. 从状态栏向下拖动，通知面板显示 **Mobile network · Offline**。沿底部手柄向上拖动收回面板，主屏的时钟和菜单栏恢复显示。实际触摸坐标分别是 `(185,7) → (185,470)` 和 `(179,618) → (179,94)`。两次拖动的客体触屏驱动各记录 18 个事件，队列均未溢出。

首启和冷启动的主屏都有两个显示问号的默认快捷方式。串口记录了原厂 `sospmmhandler.exe` 的 `SosPmmHandler -5`，以及 `radioadaptationserver.exe` 的 `KERN-EXEC 3`。本次离线验收完成了设置、Notes、文件管理和通知面板操作。

本地 `build/n8-s0/reference/` 保留给后续 v86 阶段使用的镜像和空白种子。`build/n8-s0/evidence/` 保存 `boot-registers.txt`、`address-space.txt`、`first-serial.log`、`cold-serial.log`、首次和冷启动盘身份、构建日志，以及验收截图。`first-settings.png`、`first-files-drives.png`、`note-saved.png` 分别记录原厂设置、可写盘与保存结果。`cold-note-readback.png` 是冷启动后原厂 Notes 读回 `861511` 的证据。`cold-notifications.png` 与 `cold-home-return.png` 记录通知面板和返回主屏。

## S1 固件导入与镜像复现

在 v86 仓库根目录执行以下命令。`N8_FW_DIR` 指向上述原包解压目录，`S0_REFERENCE` 指向四个只读产物与空白种子的目录。`components` 从固定 S0 产物生成本地 `build/syborg-n8-belle-components.bin`。随后 `assemble` 使用这份组件与用户的原厂 FPSX 重建一组可预检的产物。

```sh
N8_FW_DIR=build/n8-s0/stock-0598998
S0_REFERENCE=build/n8-s0/reference
mkdir -p build/n8-s1
node tools/symbian/syborg.mjs firmware "$N8_FW_DIR"
node tools/symbian/syborg.mjs components "$N8_FW_DIR" "$S0_REFERENCE"
node tools/symbian/syborg.mjs assemble "$N8_FW_DIR" build/syborg-n8-belle-components.bin build/n8-s1/assembled
node tools/symbian/syborg.mjs verify build/n8-s1/assembled "$N8_FW_DIR"
node tests/symbian/syborg_belle.mjs "$N8_FW_DIR" "$S0_REFERENCE"
```

组件文件为 10337417 字节，SHA-256 为 `82787f1244e4639d180db246ef489b48a065d67c972ce23e067d2450a0c52a0e`。它保留固定 qembian 构建的内核、布局、设备树、组成清单及六个图形库。原厂 XIP 用户区由本地 CORE 补入。原厂蓝牙配置也从本地 CORE 读取，再按上游配方补入 `OnDemand=1`。`libEGL.dll`、`libOpenVG.dll`、`libOpenVGU.dll`、`libGLES_CM.dll`、`libGLESv1_CM.dll` 和 `libGLESv2.dll` 来自上述 SDK 环境中的 qembian Clang 构建。组件包、固件和混合镜像保存在本地 `build/`。[qembian 许可](https://github.com/emgfc/qembian/blob/a89bc13385d27e965b2e8e2e38224c916c258944/LICENSE) · [原厂 Belle 覆盖配方](https://github.com/emgfc/qembian/blob/a89bc13385d27e965b2e8e2e38224c916c258944/models/nokia-n8-rm596/model.toml)

原包路径验证三个 FPSX 容器的摘要、记录校验和、闪存地址范围和 `Resource/versions/sw.txt` 中的版本、日期与机型。工厂 UDA 保留在原包中，S1 从空白 `C:` 开始。组装验证 1689 个保留的原厂 XIP 条目的原地址，并对比六处指令或指针补丁和 41 个替代条目。三层 ROFS 按驱动号 9、10、11 组合。ROFS1 添加六个图形转发库后的 SHA-256 为 `8d09f0d24713f7eb5c3be64a137654e05e7c54f8eb751f1229d5c2d6c76d48dc`。重组的 `ROM.img`、`ROM.rofs`、`syborg.dtb` 和 `hybrid-manifest.txt` 均与 S0 逐字节一致。

预构建路径用 `node tools/symbian/syborg.mjs manifest "$N8_FW_DIR" ARTIFACT_DIR` 为 S0 产物生成 `manifest.json`。把它和四个只读文件放在同一归档目录中。可同时归档 S0 的 `C-blank-seed.img` 供摘要校验。省略该文件时，Worker 按清单创建 256 MiB 空白 `C:`，并回读校验。`E:` 的运行时分配和 N8 新建向导分别在后续阶段验证。S1 的浏览器预检显式选择 `nokia-n8-rm596-v111`，入口为 `check_syborg_package(file, { profile: "nokia-n8-rm596-v111" })`。S1 当时的库入口仅有 Nokia 5800，S5 加入 N8 新建向导。

浏览器回归使用独立的 Chrome 配置。将完整的 N8 ZIP 放在 `build/n8-s0/Nokia-N8-RM-596_111.040.1511_0598998.zip`。将固定 RM-356 输入存入 `build/n8-s1/stock-5800`。从 `S0_REFERENCE` 复制四个只读文件及 `C-blank-seed.img` 到 `build/n8-s1/prebuilt` 并生成清单。按以下步骤准备测试归档。[Nokia 5800 固件说明](../symbian-syborg-reference.md)

```sh
cp bios/symbian-syborg/syborg-5800-components.bin build/
node tools/symbian/syborg.mjs assemble build/n8-s1/stock-5800 build/syborg-5800-components.bin build/n8-s1/reference-5800
# N8_EURO3_DIR and N8_CHINA_DIR contain the partitions for 0599766 and 0598797 respectively.
zip -j build/n8-s1/euro3.zip "$N8_EURO3_DIR"/RM-596_111.040.1511_*.fpsx
zip -j build/n8-s1/china.zip "$N8_CHINA_DIR"/RM-596_111.040.1511_*.fpsx
zip -j build/n8-s1/stock-5800.zip build/n8-s1/stock-5800/*
zip -j build/n8-s1/prebuilt-5800.zip build/n8-s1/reference-5800/*
zip -j build/n8-s1/prebuilt.zip build/n8-s1/prebuilt/*
zip -j build/n8-s1/prebuilt-sparse.zip build/n8-s1/prebuilt/* -x C-blank-seed.img
python3 - <<'PY'
from pathlib import Path
from zipfile import ZipFile

stock = Path("build/n8-s0/stock-0598998")
parts = [next(stock.glob(f"*.{role}.fpsx")).name for role in ("core", "rofs2", "rofs3")]
fixtures = {
    "missing": parts[:2],
    "language": [part.replace("04.01_Russian", "01.01_Euro") for part in parts],
    "mixed": parts + ["RM-356_31.0.101_prd.core.C00"],
}
for name, entries in fixtures.items():
    with ZipFile(Path("build/n8-s1") / f"{name}.zip", "w") as archive:
        for entry in entries:
            archive.writestr(entry, b"x")
PY
make build/libv86.mjs build/symbian-import-worker.js
node tests/app/browser_runner.mjs tests/app/syborg_belle_import.html
```

回归覆盖 Euro 3 和国行原厂包导入、缺 ROFS3、未知 ROFS2 文件、混入 RM-356、XIP 地址重叠、预检取消及重新预检。浏览器检查两种 N8 来源得到相同介质摘要，并校验写入 OPFS 的空白 `C:`。导入失败和写入期间取消后，检查旧 5800 的配置、磁盘数据及事务记录，再验证 5800 可以重新导入。

## S2 ARM1176 与系统卷启动

Syborg 启动器从通过校验的 Belle 清单选择 `arm1176`、300 MiB RAM、256 MiB ROFS 窗口与两块 NVMemory。显式提供 CPU 或内存时，启动器在执行客体指令前对照清单。使用发布版 `build/libv86.mjs` 验证，复位后的指令依次执行到 `0x00000004`、`0x00000008`、`0x0000000C`、`0x00010000` 和 `0x00010200`。客体进入 ROM 时 `R2=0x08000000`、`CPSR=0x400001D3`、CPU ID 为 `0x410FB767`。平台窗口 `0xC0012000` 提供原始设备树。跨机型 CPU 快照在恢复前被拒绝，5800 的原有布局版本继续可读。

```sh
make build/v86-arm64.wasm build/libv86.mjs
node tests/symbian/arm1176.mjs
node tests/symbian/arm1136.mjs
node tests/symbian/arm1136_prefetch.mjs
node tests/symbian/syborg_board.mjs
node tests/symbian/syborg_nvmemory.mjs
node tests/symbian/syborg_belle_boot.mjs build/n8-s1/assembled
```

开源 ARM/Thumb 诊断在解释器和 JIT 上核对 VFPv2、用户态和内核态的线程寄存器权限、Thumb SVC 返回、按 ASID 切换页表、缺页异常和板级定时器中断，并读回默认 `E:` 的 8 GiB 容量。真实启动测试使用 S0 的固件镜像和新建的本地可写盘，记录 `sym101` 入口、三层 ROFS 挂载、原厂 DLL 从 `Z:` 加载，以及 `EwSrv.exe::Wserv` 打开 `DisplayDriver`。这些是系统卷、装载器和窗口服务器的验收检查点。

独立复测时，两个后端同时在本机 Node 运行，各自使用全新的 256 MiB `C:` 和 8 GiB `E:`。下表记录从创建实例后注册监听器起算的单次墙钟时间，包含首次格式化。日志保存在 `build/n8-s2/review-interpreter.log` 和 `build/n8-s2/review-jit.log`。

| 后端 | sym101 初始化 | 三层 ROFS | 从 Z: 加载 rtpcore.dll | 窗口服务器打开显示驱动 |
| --- | ---: | ---: | ---: | ---: |
| 解释器 | 3.4 s | 7.3 s | 231.3 s | 256.1 s |
| JIT | 1.9 s | 2.4 s | 25.7 s | 29.1 s |

省略 `nvmemory2` 时，8 GiB 空白 `E:` 在内存中按需分配。格式化向尚未分配的块写零时保留空洞，向已写块写零时清除其数据。盘测试跨越 4 GiB 边界，验证清零、混合写入及旧快照恢复。单独使用默认空白 `E:` 复跑 JIT，35.8 秒到达窗口服务器的显示驱动检查点，盘快照记录 5888 字节数据，日志为 `build/n8-s2/transient-jit.log`。

## S3 ScreenPlay 宿主与原厂窗口服务器

浏览器的 ScreenPlay 模块从 S0 固定 qembian 修订和其中 `external/oss.FCL.sf.os.graphics` 的 `ff133bc50e6158bfb08cc093b0f0055321dcde99` 构建。实测使用 Emscripten 6.0.0。构建将 qembian 的 GPL-2.0-or-later Syborg GL 设备、MIT EGL 转发实现和带许可声明的 Khronos OpenVG 参考实现编为独立的 WebAssembly 模块。初始化使用 N8 的 EGL 配置与 64 MiB 图形预算。宿主构建输入为公开源码，客体转发库已在 S0 镜像中。[Syborg GL 设备](https://github.com/emgfc/qembian/blob/a89bc13385d27e965b2e8e2e38224c916c258944/src/qemu-syborg/hw/arm/syborg_gl.c) · [EGL 宿主实现](https://github.com/emgfc/qembian/blob/a89bc13385d27e965b2e8e2e38224c916c258944/src/syvg/syvg_egl.cpp) · [Khronos 参考实现与许可](https://github.com/SymbianSource/oss.FCL.sf.os.graphics/blob/ff133bc50e6158bfb08cc093b0f0055321dcde99/openvg/openvgrefimplementation/sfopenvg/sfopenvg/riApi.cpp)

```sh
make symbian-screenplay SYBORG_QEMBIAN=/path/to/pinned/qembian
node --test tests/symbian/syborg_screenplay_memory.mjs tests/symbian/syborg_modem.mjs
node tests/app/browser_runner.mjs tests/symbian/syborg_screenplay.html
```

宿主外层入口为 `build/syborg-screenplay.mjs`，与 `syborg-screenplay-runtime.mjs` 和 `syborg-screenplay-runtime.wasm` 一同加载。CPU Worker 中的 WebGL2 执行 EGL/OpenVG 和 GCE，页面侧的 WebGPU 合成器呈现 DisplayHub 画面。原厂窗口服务器调用 EGL 建立 OpenVG 上下文并提交窗口缓冲区。交换后，窗口纹理留在合成设备，已注册的 EGL 端点收到一次完成通知。随后 GCE 按层顺序合成，按源矩形裁剪、应用旋转并以预乘 alpha 混合。CPU Worker 读回最终画面，将顶行优先的 BGRA 像素转为不透明 RGBA 并交给 DisplayHub。客体明确要求的图像读回通过客体缓冲区返回。

SYGL MMIO 根据执行指令的 ARM 模式和 TTBR0 区分发起进程。虚拟缓冲按用户权限逐页验证，目标跨页时先检查全段再写入，物理读限于 RAM 和只读 ROFS，写限于 RAM。Chrome 组件回归验证 OpenVG 窗口像素、两层混合与顺序、裁剪和旋转、交换与通知、合成权限和地址空间互相隔离。屏幕设备复位后，测试重新注册进程并出图。测试也用实际 WebGL2 上下文丢失事件触发设备停用，销毁后重建上下文可完成新一帧。独立模块在禁用 WebGPU 时仍能完成上述测试，Belle 页面入口另需 WebGPU 呈现能力。

同一空盘固件的原厂离线启动需要额外的 ISI 回复。SAServer 在通道 35 订阅后即接收 `09/EF 05 06` 无 SIM 通知，TSY 在通道 7 查询永久数据、RAT 与注册状态。按 QEMU 串口补齐这些回复及启动中收到的附件、RTC 和产品查询回复后，Chrome 串口记录到 `homescreen.exe` 将 `101f8766/43` 置为 `101`，进入原厂首次设置。语言更改触发 `15/06` 重启请求并收到 `15/69` 应答。重启与 `15/03` 关机请求均等待 3 秒再执行，为客体文件服务留出写盘时间。该兼容路径由 N8 离线配置选择。[RM-596 ISI 回复表](https://github.com/emgfc/qembian/blob/a89bc13385d27e965b2e8e2e38224c916c258944/models/nokia-n8-rm596/isi-replies.txt)

从 S1 组装目录加载固件，为每次测试分配全新的 256 MiB 与 8 GiB OPFS 卷。像素比较使用 S0 的 QEMU 截图，同时核对亮部和暗部，避免将白色开机动画误认为语言对话框。实测选择英语后客体自行重启，接受地区、日期与时间，显示 Offline 桌面。触摸横滑切到第二个主屏并滑回，下拉通知面板后收回，按 N8 的菜单键打开 Settings 并返回。时钟从 09:00 变为 09:01，串口记录到 `System start ok`。Chrome 的截图直接取自页面呈现器，保存在本地验收目录。

```sh
make build/libv86.mjs build/cpu-worker.js glbridge
TEST_ARTIFACT_DIR=build/n8-s3/browser-final TIMEOUT_MS=900000 BROWSER_FOCUS=1 \
  node tests/app/browser_runner.mjs tests/symbian/syborg_belle_browser.html webgpu=1 capture=1
node tests/app/browser_runner.mjs tests/symbian/syborg_belle_browser.html disabled=1
node tests/app/browser_runner.mjs tests/symbian/syborg_belle_browser.html missing=1
```

有屏幕的 N8 显式启用 `symbian.webgpu`。关闭此开关、页面缺少 WebGPU 适配器时，两个验收用例都在客体输出第一条串口日志前收到错误。仅使用串口的 S2 无头引导可继续关闭图形。

在 Chrome 158.0.8127.89 中执行 `GPUDevice.destroy()` 后，模拟器停止客体并完成磁盘写回。用原有双盘分别测试了刷新页面与同页重开，两次都从英文桌面打开了原厂菜单。同页测试还检查新实例使用了原来的 DOM canvas，并获得可呈现的新设备。

```sh
BROWSER_FOCUS=1 TIMEOUT_MS=950000 node tests/app/browser_runner.mjs tests/symbian/syborg_belle_browser.html webgpu=1 loss=1
BROWSER_FOCUS=1 TIMEOUT_MS=950000 node tests/app/browser_runner.mjs tests/symbian/syborg_belle_browser.html webgpu=1 loss=same
```
## S4 原厂安装器与 v86 Notes

S4 使用同一份 RM-596 闭源固件与开源安装桥。显式设置 `symbian.install_bridge: true` 后，v86 核对 EStart 的代码 SHA-256 和被调用的 `RHandleBase::Close` 导入字，在运行时 ROM 中加入 `v86_install.exe`。EStart 启动系统后，仅指定的返回地址会启动这个助手。Belle 助手用 Symbian 自带的 `ECOMM.LDD` 和 `EUART1.PDD` 打开串口 1，按驱动正常要求声明 `CommDD`。它接收文件时调用客体文件服务操作 `E:`，收到安装请求时通过 AppArc 把文件句柄交给原厂 `swinstsvrui.exe`。固定 ROFS1 中的安装器 UID3 为 `0x101F875A`，随附原厂注册资源。窗口中的安装确认、证书和权限校验、应用注册及卸载由原厂服务处理。

在 Linux 上用 S0 的 Clang 19、ld.lld、Symbian^3 SDK 1.0 和固定 qembian 检出构建宿主仓库附带的开源助手。两次独立构建生成相同模块，SHA-256 为 `b95f07292cca36f9351d3205727c310a9d6b9e121a5dfe34f11d9b1098cb6d21`。生成模块只含助手与其启动代码。

```sh
bash tools/symbian/install-bridge/build-belle.sh /path/to/pinned/qembian /path/to/sdk/cpp_api/epoc32 build/n8-s4/bridge
cmp build/n8-s4/bridge/syborg_install_belle_binary.js src/symbian/syborg_install_belle_binary.js
SYBORG_BELLE_ROM=build/n8-s1/assembled/ROM.img node --test tests/symbian/sis.mjs
```

Belle 使用 `tests/symbian/fixtures/notes-belle-v1.sisx` 和 `notes-belle-v2.sisx`。两包 UID 与可执行文件 SID 均为 `0xE0860505`，应用权限为空。Belle 从同一应用源码以 Symbian^3 SDK 构建，退出时先释放窗口设备，再关闭窗口服务器会话。注册资源与 5800 包一致。固定 ROFS1 中的 `system/install/Series60v5.0.sis` 声明了两包依赖的 `Series60ProductID` `0x1028315F`。两版本分别验证了 Belle XIP 中的 `efsrv.dll` 11 项、`euser.dll` 18 或 19 项、`gdi.dll` 2 项、`ws32.dll` 28 项导入序号，其中 `RWsSession::GetEvent` 仍为 72。同一个测试证书从 2012-01-01 到 2038-01-18 UTC 有效，覆盖原厂默认时间。签名覆盖含新可执行文件摘要的控制器。测试核对 RSA 签名、包版本、可执行文件摘要和注册资源。证书用 OpenSSL 3.6.1 生成，两版用同一证书和密钥签名，私钥保存在本地构建目录。

```sh
bash tools/symbian/notes/build-belle.sh /path/to/pinned/qembian /path/to/sdk/cpp_api/epoc32 build/n8-s4/notes
mkdir -p build/n8-s4/signing
umask 077
openssl req -x509 -newkey rsa:2048 -sha1 -nodes -set_serial 1 \
  -config tools/symbian/notes/test-signer.cnf \
  -not_before 20120101000000Z -not_after 20380118000000Z \
  -keyout build/n8-s4/signing/notes-key.pem -out build/n8-s4/signing/notes-cert.pem
for version in 1 2; do
  node tools/symbian/notes/sign-belle.mjs "tests/symbian/fixtures/notes-v$version.sisx" "build/n8-s4/notes/notes-belle-v$version.exe" \
    build/n8-s4/signing/notes-cert.pem build/n8-s4/signing/notes-key.pem "build/n8-s4/notes-belle-v$version.sisx"
done
```

原厂文件管理器可直接打开 `E:\INSTALL` 中的 SISX。自签测试包会显示原厂 **Security warning** 确认窗口。确认后选择 **C: Phone memory**，在应用菜单打开 **v86 Notes**，用键盘输入文字并点 **Save**。Notes 存在 `C:\private\e0860505\note.txt`，冷启动或安装同 UID 的 2.0 后从该位置再读。可从原厂应用管理器删除应用。

发布版 Chrome 中实测时，在原厂安装确认页点取消，C 盘中没有应用和注册目录。再次递送同一包并确认安装后，菜单搜索 `Notes` 显示两个程序，黄色图标是系统笔记，灰红色图标是测试应用。在 1.0 写入 `5961511` 并保存，退出应用，长按电源键，串口记录关机应答，VM 进入 S5。刷新页面，从同一对 OPFS 卷重新开机，菜单打开的 1.0 显示原文；再经原厂安装器升级到 2.0，界面出现 **Clear**，仍显示原文。只读检查 C 盘确认可执行文件从 8,384 字节变为 8,592 字节，两版的启动日志分别为 `code=00400000+1e70` 和 `code=00400000+1f3c`，退出均返回原厂菜单。

长按应用图标并选择 **Delete → Yes** 后，C 盘可执行文件、私有笔记及该 UID 的安装记录均已删除。E 盘两个版本的安装包及独立文件 `s4-existing.txt` 仍在；重复递送同一文件可成功，递送同名但内容不同的文件被拒绝，读回内容仍为 `persist-596`。本地截图在 `build/n8-s4/fixed-v1-cold.png`、`fixed-v2-read.png` 和 `fixed-v2-uninstall.png`，串口在 `build/n8-s4/fixed-v1-first-serial.log` 和 `fixed-v2-serial.log`。

在本地 ARM64 QEMU 中独立运行安装助手，核对 EStart 创建进程的返回值为 0，并通过串口 1 等到客体的 `V8I+`。将 1.0 包递送到空的目标路径并重复递送同一文件，核对两次操作均由客体文件服务完成。不存在的包返回 `KErrNotFound`，有效包返回 0，串口随后记录 `swinstsvrui.exe::Installer` 启动。该返回值表示打开了原厂安装器，安装结果由客体确认窗口和安装记录决定。本地证据在 `build/n8-s4/qemu-bridge-serial.log`。

沿用 S3 的固件、截图基准和浏览器构建产物，运行完整的 Notes 生命周期测试。用例在新建的 256 MiB C: 和 8 GiB E: 上完成原厂首次设置，再冷启动运行取消安装、正式安装、保存、冷启动读回、升级与卸载。测试同时检查原厂窗口、安装服务事件和两个卷中的文件与注册记录。重复传输原包后核对其字节，同名冲突后核对原文件仍保留。

```sh
TEST_ARTIFACT_DIR=build/n8-s4/browser-apps TIMEOUT_MS=1500000 BROWSER_FOCUS=1 \
  node tests/app/browser_runner.mjs tests/symbian/syborg_belle_browser.html webgpu=1 capture=1 apps=1
```

2026-12-02 在发布版 Chrome 从两块空白盘无人值守运行通过。完整输出在 `build/n8-s4/browser-apps.log`。产物目录内的 `apps-v1-cold-read.png` 与 `apps-v2-read.png` 记录跨冷启动及升级的读回；`apps-after-reload-serial.txt` 依次记录两版原生代码的装载及卸载状态 258。

## S5 Belle 活动快照

CPU Worker 在 SYGL 寄存器写入时记录模式、TTBR0 和该操作实际发生的客体内存访问。快照包含设备状态、图形记录和最后一帧。记录按约 1 MiB 独立分块，完整块在后台压缩，保存和恢复可逐块处理。128 MiB 上限只用于异常大的单条寄存器事务。保存等待设备 I/O 完成并写回两个 OPFS 卷。恢复先检查固件指纹、布局、媒体身份和代次、ScreenPlay 与原厂安装桥模式。随后在独立 WebGL2 上下文重放 EGL、OpenVG 和 GCE 操作，使用记录中的 DMA 输入，客体 RAM 和页面只在预检通过后接收状态。回放中的帧无需上传到页面。

已设置的 256 MiB C 盘和 8 GiB E 盘上，发布版 Chrome 在原厂通知面板展开时保存了 719 帧后的状态。完整快照为 51,851,179 字节，ScreenPlay 的 17,146,829 字节原始记录分块压缩后保留 1,320,358 字节。同容量的另一对盘和字节不同的固件清单均在恢复前被拒绝。用原双盘创建新 CPU Worker，主动在快照第二遍读盘时失败，候选画面未发布。在同一 Worker 重试，恢复的 PC 与停机状态一致，通知面板与保存前逐像素一致。启动 Worker 并触摸收起面板后，桌面恢复可操作，合成帧数增加且串口没有固件冷启动记录。截图保存在 `build/n8-s5/programmatic-paged/`。

合成输入连续记录 1,152 条写入，累计原始数据为 151,031,808 字节。每写入八条后间隔 25 毫秒，记录驻留峰值为 6,088,363 字节。165 块压缩后保留 4,775,832 字节，逐块重新读取并核对了写入顺序和内存数据。

同一实现恢复了由 S4 提交 `94779cb2d` 从原厂 5800 固件生成的旧格式快照。快照为 90,573,173 字节，恢复后暂停在原 PC `0x826bb348`。[5800 原厂输入记录](../symbian-syborg-reference.md)

```sh
node --test tests/symbian/syborg_screenplay_journal.mjs tests/symbian/syborg_screenplay_memory.mjs tests/symbian/syborg_board.mjs
make build/libv86.mjs build/cpu-worker.js glbridge
TEST_ARTIFACT_DIR=build/n8-s5/programmatic-paged TIMEOUT_MS=1000000 BROWSER_FOCUS=1 \
  node tests/app/browser_runner.mjs tests/symbian/syborg_belle_browser.html snapshot=1 webgpu=1 capture=1
```

已有测试用 OPFS 盘时，使用该盘所在的 `BROWSER_PROFILE` 和 `BROWSER_PORT`，并传入 `reuse=1`。省略 `reuse=1` 时用例用空盘完成首次设置。

## S5 从 VM 库创建 N8

在发布版页面选择 **New VM → Symbian → Belle Refresh → Nokia N8 (RM-596)**，选定产品代码 0598998 的固件 ZIP，或选用 S0 预构建 ZIP。向导显示已验证的版本号和两个卷的容量。完成后从库中选中该设备并开机。首次设置选英语后，手机会重启一次。虚拟 SIM 启用时，可选 **Later → Skip** 跳过 Nokia 账户，再跳过数据传输和邮箱设置，进入显示 3G 的主屏。关闭虚拟 SIM 时，原厂向导会提示设置地区、日期和时间。

每台 N8 使用独立 VM ID 派生的 OPFS 文件，首次创建 256 MiB 的 C 盘和 8 GiB 的 E 盘。浏览器为新 E 盘的扩展部分提供零填充。固件导入、卷创建及库记录共用导入日志；取消或失败时只清理本次创建的文件。E 盘通过客体文件服务接收文件。库的固件设置显示 **Mass memory (E:)**，启动时启用 ScreenPlay、WebGPU 及安装助手。新建 N8 默认勾选 **Internet via virtual SIM**，并预填 Wisp 中继。5800 保存的设备标识和可拆卸 E 盘仍按原来的方式读取。

发布版向导验收使用原厂包和预构建包分别创建一台 N8。以下 Notes 与挂起用例会在首次开机前关闭虚拟 SIM，以便和离线 QEMU 截图进行对照。通过库的 **Power on** 进入手机，使用控制台 **Send Files…** 递送文件。完整浏览器用例还会通过 **Power → Suspend** 保存展开的通知面板，刷新后在库中重新开机，检查面板及触摸操作，并读取第二台 VM 的卷以检查隔离。

```sh
make -j3 build/v86_app.js build/symbian-import-worker.js build/libv86.mjs build/cpu-worker.js
BROWSER_FOCUS=1 TIMEOUT_MS=1800000 TEST_ARTIFACT_DIR=build/n8-s5/library \
  node tests/app/browser_runner.mjs tests/symbian/syborg_belle_browser.html webgpu=1 capture=1 apps=1 library=1
```

2026-12-02 此流程从空白盘无人值守运行通过。完整日志在 `build/n8-s5/library.log`，挂起与恢复画面在 `library/library-suspend-overlay.png` 和 `library/library-resume-touch.png`。另以 5800 归档实测库入口和原有网络配置，记录于 `build/n8-s5/5800-library.log`。

完整的 0598998 原厂归档现在用 UDA 初始化新 VM 的 C 盘。在空白 E 盘上实测，首页使用 `C:\data\prebuiltmedia\images\backgrounds\Parrot.jpg`，四个快捷方式是 Contacts、Web、Store 和 Maps。后两项的 AppArc 注册位于 C 盘，UID 分别为 `0x2002D07F` 和 `0x20001F63`。从首页点击后，Store 打开原厂欢迎页，Maps 打开首次使用页。截图和串口记录在 `build/n8-factory-review/`。缺少 UDA 的旧包继续使用原有的空白盘。

## S6 虚拟 SIM 和原厂浏览器

新建 N8 会使用预填的 Wisp 中继。关机后可在 **Edit settings → Symbian firmware** 中更换中继或关闭 **Internet via virtual SIM**。使用构造函数时传入 `symbian.network: true` 和顶层 `network_relay_url`。保留上次离线设定的手机会问是否继续使用 Offline，选择 **No**。主屏出现 **3G** 表示虚拟 SIM 已注册。如果 **Internet** 显示 **No access points**，先在手机里添加接入点。

1. 进入 **Menu → Settings → Connectivity → Settings → Network destinations → Access point**。
2. 自动查找接入点时选 **No**，选 **Mobile data**，名称输入 `internet`，选择 **Internet** 作为目的地。该配置随虚拟机的 C 盘保存。
3. 从原厂主屏打开 **Web**，输入地址。测试使用 `http://192.0.2.1/`。本机中继只向这个测试地址提供页面，每次启动生成一个新的六位数字。
4. 回到 **Settings → Profiles → Offline → Activate**，按手机菜单键返回主屏。此时主屏显示 **Offline**，数据通道断开。选择 **General** 可重新启用无线电。

2026-12-03 在同一台新建 N8 上复测 `http://www.example.org/`。创建接入点前，原厂浏览器显示连接错误，客体数据连接未激活，收发均为 0。添加 `internet` 接入点并刷新原网址后，客体完成 DNS 查询，默认 Wisp 中继返回 HTTP 200，原厂浏览器显示 **Example Domain**。本地前后对照位于 `build/n8-virtual-sim/registered/`，文件名为 `fresh-example-before-apn` 和 `fresh-example-after-apn`。

用完整 UDA 新建的 N8 也复核了首次联网。虚拟 SIM 默认注册到测试网络 001/01，手机显示 **3G**。**Network destinations** 的 **Internet** 已设为默认目的地，条目下方显示 **No access points**。原始 ROFS2 `Z:\private\10281bc3\VariantData_commsdat.xml` 中该分组的接入点引用为空。原厂 Web 此时访问相同网址报错，Wisp 已连接，客体收发均为 0。手动添加一次 `internet` 后，原厂 Web 显示 **Example Domain**，虚拟网卡收到 HTTP 200。接入点截图、前后收发记录及 HTTP 状态行保存在 `build/n8-factory-review/network/`。

本机测试中继依赖 Node 的 `ws` 包。让测试进程可解析该包后运行以下命令，虚拟机中继设为 `wisp://127.0.0.1:19496/`。浏览器和服务日志的六位数应相同。

```sh
node tests/symbian/manual/belle_http_relay.cjs 19496
```

2026-12-02 用 RM-596 / 111.040.1511 实测。原厂 NokiaBrowser 8.3.1.4 发出 `GET / HTTP/1.1`，屏幕显示与服务日志一致的 `N8 712258`。最终构建在切换 Offline 前收发各 31 个 IP 包。切换后调制解调器报告已脱离网络、数据连接已关闭，收发计数均保持 31。ESock_DIP 为已有的 ISC 通道 13 打开了新的数据句柄，控制请求仍由 CTelServer 的原句柄处理。可复核本地的 `build/n8-s6/http-relay.log`、`build/n8-s6/radio-final/guest-http-marker.png`、`guest-offline-home.png` 和同目录的 `verified-online.json`、`verified-offline.json`。

## S6 原生 3D Lab

**3D Lab** 是附源码的 Belle 测试应用，UID 和 SID 为 `0xE0860606`，应用权限为空。可执行文件通过客体的 EGL 转发库在原生子窗口建立 GLES 1.1 或 2.0 上下文。1.1 使用固定管线，2.0 使用程序化顶点和片元着色器。两者绘制同一个原生可触控立方体。正常交换把窗口交给 GCE 合成，探针使用显式的 `glReadPixels`。浏览器的两种模式通过 WebGL2 执行，逻辑 EGL 上下文分别保存帧缓冲、纹理绑定、顶点数组与常量属性、光栅状态和 GL 错误。着色器程序在最后一个逻辑上下文取消绑定时完成延迟删除。1.1 路径覆盖变换、含 16.16 固定点的顶点、纹理和颜色数组、纹理、深度、混合和模板等操作。[应用源码](../../tools/symbian/belle-3d/app.cc) · [GLES 1.1 执行器](../../tools/symbian/screenplay/gles1_webgl.h)

通过库的 **Send Files…** 发送 `tests/symbian/fixtures/belle-3d-lab.sisx`，用原厂安装器确认测试签名并选择 **C: Phone memory**。按菜单键搜索 `Lab` 后打开应用。底部 **ES 1.1** 和 **ES 2.0** 切换 API，**Turn** 或点击立方体可旋转，**Exit** 返回原厂菜单。每次切换或打开会采六个点，顺序为纹理四象限、半透明近端覆盖并遮挡远端、近端几何范围之外的原像素。两端已通过的探针都精确返回 `e62814 0ad21e 143cf0 e6d214 7d3282 143cf0`。

用 S0 固定的 qembian、SDK、Clang 和 Linux 工具构建。资源编译器是 S0 的 i386 `rcomp`，在相同的 i386 容器中调用。签名步骤复用 S4 的测试证书格式，原有测试密钥保留在本地。

```sh
out=build/n8-s6/guest
epoc=/path/to/Symbian3/cpp_api/epoc32
pinned=/path/to/pinned/qembian
CLANG=clang-19 LLD=ld.lld-19 bash tools/symbian/belle-3d/build.sh "$pinned" "$epoc" "$out"
for name in v86_scene_reg v86_scene_loc; do
  gcc -E -P -x c -I "$epoc/include" "tools/symbian/belle-3d/$name.rss" -o "$out/$name.rpp"
  podman run --rm --network none -v "$PWD/$out:/asset" \
    -v "$pinned/build/epocroot/epoc32/tools:/sdktools:ro" localhost/qembian-legacy:squeeze-i386 \
    /sdktools/rcomp -u "-s/asset/$name.rpp" "-o/asset/$name.rsc" "-h/asset/$name.rsg"
done
node tools/symbian/belle-3d/package.mjs tests/symbian/fixtures/notes-belle-v1.sisx "$out" \
  build/n8-s4/signing/notes-cert.pem build/n8-s4/signing/notes-key.pem "$out/v86-3d-lab.sisx"
```

仓库中 SISX 的 SHA-256 为 `4d7581fe228ab9eed9efc2ed901075f8996bb0b768629a7f258b8dfd09d26a50`，其中 E32 可执行文件的 SHA-256 为 `76e4aac3d8644c6455a2fa409d8717339338213c193279932c9e89a90b2cb428`。同一包在固定 ARM64 QEMU 和发布版 Chrome 中经原厂安装器安装。Chrome 的两种模式均通过探针，旋转像素发生变化，退出并重开后再次通过，回到主屏后继续合成。QEMU 的 GLES 2.0 两次通过探针，旋转、退出、重开和主屏合成均已实测。QEMU 的 Mesa 25.0.7 llvmpipe 返回 `EGL_BAD_ALLOC`（`0x3003`）。独立 EGL 测试在同机的 llvmpipe 和 softpipe 上分别创建共享与非共享的 GLES 1.1 上下文也得到该错误。同机 Mesa 4.5 Compatibility 的独立 OpenGL 固定管线探针得到完全相同的六个像素，与 Chrome 的 GLES 1.1、QEMU 的 GLES 2.0 及预期值一致。独立探针的本地源码与记录为 `build/n8-s6/guest/reference-fixed.c` 和 `reference-fixed.log`。

```sh
make symbian-screenplay SYBORG_QEMBIAN="$pinned"
make build/libv86.mjs build/cpu-worker.js glbridge
node tests/app/browser_runner.mjs tests/symbian/syborg_screenplay.html webgpu=1
BROWSER_FOCUS=1 TIMEOUT_MS=1500000 TEST_ARTIFACT_DIR=build/n8-s6/chrome-3d \
  node tests/app/browser_runner.mjs tests/symbian/syborg_belle_browser.html webgpu=1 gles=1 capture=1
```

空白盘会先执行原厂向导，已有测试盘时可加 `reuse=1` 并指定相同的浏览器 profile 和服务器端口。WebGL2 的独立像素回归记录在 `build/n8-s6/screenplay-program.log`。2026-12-02 发布版 Chrome 的本地验收记录在 `build/n8-s6/chrome-final-program.log` 和 `build/n8-s6/chrome-final-program/`。QEMU 原厂安装截图、转动前后和重开画面、串口及独立 EGL 复现在 `build/n8-s6/guest/`，对应文件为 `qemu-installer.png`、`lab-qemu-es2.png`、`lab-qemu-turn.png`、`lab-qemu-app-reopened.png`、`lab-qemu-desktop.png`、`qemu-serial.txt` 和 `qemu-egl-share.log`。

### GLES 1.1 光照、雾与矩阵调色板

GLES 1.1 固定管线支持八盏灯、前后面光照、当前法线和法线数组、颜色材质，以及线性、指数和平方指数雾。`GL_OES_matrix_palette` 提供 32 块变换矩阵，每顶点最多三个权重。矩阵索引和权重支持客户数组与缓冲区对象。着色器用加权矩阵变换顶点和法线。[OpenGL ES 1.1 规范](https://registry.khronos.org/OpenGL/specs/es/1.1/es_full_spec_1.1.pdf) · [OES 矩阵调色板规范](https://registry.khronos.org/OpenGL/extensions/OES/OES_matrix_palette.txt)

浏览器像素测试通过 SYGL 调用发布版运行时，读回方向光、点光源和聚光灯、颜色材质、三种雾和调色板混合的结果。调色板用例覆盖索引 0 和 31、固定点权重、缓冲区对象、272 字节的数组步长和加权矩阵对法线的变换。使用同一发布构建启动 Belle 111.040.1511，原厂安装 3D Lab，检查两种 GLES 模式的纹理和深度像素、触摸旋转、退出、重开和返回桌面后的合成。像素记录在 `build/n8-gles-compat/release-pixels.log`，原厂流程记录在 `build/n8-gles-compat/final-native.log` 和 `build/n8-gles-compat/final-native/`。[浏览器像素测试](../../tests/symbian/syborg_screenplay.html)

```sh
make pages
BROWSER_RELEASE_ROOT=build/pages node tests/app/browser_runner.mjs \
  tests/symbian/syborg_screenplay.html webgpu=1 isolated=1
```

## S6 客体音频

**Audio Lab** 使用公开的 `CMdaAudioPlayerUtility` 打开 `E:\Transfer\S6wave.wav`。客体依次调用 `Play()`、`Pause()`、`Play()` 和 `Stop()`，并记录回调和位置。原厂音频引擎把样本写入 RAPIDO DSP 环形缓冲区。Syborg PCM 设备读取缓冲区，经过 CPU Worker、AudioWorklet 和 Web Audio 混音器送到浏览器输出。浏览器验收器在混音器通往 `AudioDestinationNode` 的同一个输出上连接 `AnalyserNode`。[客体源码](../../tools/symbian/belle-audio/app.cc) · [浏览器验收器](../../tests/symbian/manual/belle_audio.mjs)

以下命令生成 30 秒、16 kHz、16 位单声道的 997 Hz 测试音，并在同一端口和浏览器 profile 上启动已完成设置的离线 N8 测试盘。`reuse=1` 沿用该测试盘的 OPFS 文件。也可从空盘手动完成首次设置。[签名测试包](../../tests/symbian/fixtures/belle-audio-lab.sisx)

```sh
mkdir -p build/n8-s6/audio
ffmpeg -hide_banner -loglevel error -y -f lavfi \
  -i 'aevalsrc=0.28*sin(2*PI*997*t):s=16000:d=30' \
  -map_metadata -1 -metadata title='S6 WAV 997 Hz' -c:a pcm_s16le build/n8-s6/audio/S6wave.wav
BROWSER_PORT=19194 BROWSER_DEBUG_PORT=19397 BROWSER_PROFILE=/path/to/test/profile \
  BROWSER_FOCUS=1 TIMEOUT_MS=1500000 TEST_ARTIFACT_DIR=build/n8-s6/audio \
  node tests/app/browser_runner.mjs tests/symbian/syborg_belle_browser.html \
    observe=1 reuse=1 apps=1 capture=1 webgpu=1 autoplay=1
```

手机到达主屏后，在测试页的 DevTools 控制台送入 WAV 和 SISX，并打开客体安装器。确认测试签名，选择 **C: Phone memory**。在原厂应用菜单中搜索 `Audio`，等 **Audio Lab** 图标出现在首格，再调用验收器。验收器点击图标并记录完整的播放序列。

```js
const b = window.belle;
for(const path of ["/build/n8-s6/audio/S6wave.wav", "/tests/symbian/fixtures/belle-audio-lab.sisx"])
{
    const response = await fetch(path);
    if(!response.ok) throw Error("Missing fixture " + path);
    await b.vm.symbian_send_file(new File([await response.blob()], path.split("/").pop()));
}
await b.vm.symbian_install_package("belle-audio-lab.sisx");
// 安装完成并找到图标后运行。
const { verify_belle_audio } = await import("/tests/symbian/manual/belle_audio.mjs");
const result = await verify_belle_audio(b, 67, 65);
```

2026-12-02 在 RM-596 / 111.040.1511 和 Chrome 158.0.8127.89 上验收通过。44.1 kHz 输出采用 2048 点 FFT。播放的 36 个窗口和恢复后的 54 个窗口均以 990.53 Hz 为峰值，距 997 Hz 测试音小于一个频率分辨单元。暂停的 23 个窗口的 RMS 均为 0，虚拟机和 `AudioContext` 继续运行。`Pause()` 返回 0，该次测试的 `GetPosition()` 返回 0 毫秒。本地记录为 `build/n8-s6/audio/audio-destination.json`、`audio-install.png`、`audio-native-icon.png` 和 `audio-native-serial.txt`。

使用与 3D Lab 相同的工具链重新构建 Audio Lab。资源预处理可在安装 SDK 的 Linux 上完成，将 `*.rpp` 交给装有 i386 工具链的 Linux 编译。使用 S4 的测试证书和密钥生成可安装包。

```sh
out=build/n8-s6/audio
epoc=/path/to/Symbian3/cpp_api/epoc32
pinned=/path/to/pinned/qembian
CLANG=clang-19 LLD=ld.lld bash tools/symbian/belle-audio/build.sh "$pinned" "$epoc" "$out"
for name in v86_audio_reg v86_audio_loc; do
  gcc -E -P -x c -I "$epoc/include" "tools/symbian/belle-audio/$name.rss" -o "$out/$name.rpp"
  podman run --rm --network none -v "$PWD/$out:/asset" \
    -v "$pinned/build/epocroot/epoc32/tools:/sdktools:ro" localhost/qembian-legacy:squeeze-i386 \
    /sdktools/rcomp -u "-s/asset/$name.rpp" "-o/asset/$name.rsc" "-h/asset/$name.rsg"
done
node tools/symbian/belle-3d/package.mjs tests/symbian/fixtures/notes-belle-v1.sisx "$out" \
  build/n8-s4/signing/notes-cert.pem build/n8-s4/signing/notes-key.pem "$out/belle-audio-lab.sisx" \
  v86_audio 'v86 Audio Lab' 0xe0860707
```

仓库中 SISX 的 SHA-256 为 `f82803848ca87daca74ae44de9ebd665397b90a5f6a2d04cb040e2e6a5929edc`。用 Clang 19 重建的两份 E32 可执行文件逐字节相同，SHA-256 为 `3794ad682e8eacf1914123cbad44d198f9999feb323d13306ff5178cc9e38bb9`。FFmpeg 9.0.2 生成的 WAV 的 SHA-256 为 `9a7cd483b1e63d296aa0b092fc8d84c56e2318c7233a779e9077375c824f69d0`。

### 原厂 Music player

原厂播放器在修复前播放 MP3 和 WAV 时只输出第一段 PCM，计时停在 `00:00`。Belle 通过 Mdaif 控制码 7、8、9 读写 DSP 与客体时钟的配对采样。导入的开源 qembian Mdaif 驱动使用旧版控制码，Belle 启动时在校验过的 ROM 副本中安装时钟适配代码。RAPIDO 写入回执返回实际消费的环形缓冲区位置，开启同步的订阅每 40 毫秒虚拟时间收到 DSP 通知，暂停或关闭音轨会停止通知。挂起文件保存原会话的内存，因此升级前已挂起的 N8 恢复后需正常关机并选 **Power on** 一次，以加载新驱动代码。[ARM 时钟适配源码](../../tools/symbian/syborg-belle-audio-clock.S) · [RAPIDO 消息处理](../../src/symbian/syborg_modem.js)

复用上面的 WAV，并生成 110 秒、44.1 kHz、双声道的 997 Hz MP3。启动正式发布构建的测试页。

```sh
ffmpeg -hide_banner -loglevel error -y -f lavfi \
  -i 'aevalsrc=0.28*sin(2*PI*997*t)|0.28*sin(2*PI*997*t):s=44100:d=110' \
  -map_metadata -1 -metadata title='S6 tone 997 Hz' -c:a libmp3lame -b:a 64k \
  build/n8-s6/audio/S6tone.mp3
make pages
mkdir -p build/n8-music/release
BROWSER_RELEASE_ROOT=build/pages BROWSER_FIXTURE_ROOTS=build/n8-s1,build/n8-s6/audio \
  BROWSER_PORT=19194 BROWSER_DEBUG_PORT=19397 BROWSER_PROFILE=/path/to/test/profile \
  BROWSER_FOCUS=1 TIMEOUT_MS=1500000 TEST_ARTIFACT_DIR=build/n8-music/release \
  node tests/app/browser_runner.mjs tests/symbian/syborg_belle_browser.html \
    observe=1 reuse=1 apps=1 capture=1 webgpu=1 isolated=1 autoplay=1
```

MP3 的 SHA-256 为 `e99a98f226b920a181c6fca3106717dfbd61e5c283df38294a3ebb6f02a3be3a`。测试时让原厂 **Files → E: Mass memory → Transfer** 保持打开，并按名称排序，仅保留上述两个测试音。可用 `b.vm.symbian_send_file` 传入两份音频。分别从该目录调用验收器，完成 WAV 后返回目录再测 MP3。

```js
const b = window.belle;
const { verify_belle_music } = await import("/tests/symbian/manual/belle_music.mjs");
await verify_belle_music(b, "wav");
// 返回 Files 的 Transfer 目录后运行。
await verify_belle_music(b, "mp3");
```

验收器使用原厂播放器的按钮和进度条以及连接浏览器混音输出的 `AnalyserNode`。播放与恢复阶段检查进度和音频频率，暂停阶段检查进度保持和静音。30 秒 WAV 还须自然到达末尾，播放器恢复播放按钮，输出静音。[验收器源码](../../tests/symbian/manual/belle_music.mjs)

2026-12-03 从正式 Pages 版本 `1a7d747670d2afc7a098` 冷启动客体。在跨源隔离的 Chrome 158 中，两个音轨都由原厂 `mpx.exe::Music player` 播放。按 44.1 kHz、2048 点 FFT 测量，表中窗口的峰值距离 997 Hz 至多一个频率分辨单元（21.53 Hz）。

| 音轨 | 初次播放 | 恢复播放 | 暂停时原厂计时 | 恢复后原厂计时 |
| --- | ---: | ---: | --- | --- |
| WAV | 47/53 | 53/53 | `00:05` | `00:09` |
| MP3 | 52/53 | 53/53 | `00:05` | `00:08` |

两个音轨各自暂停期间的 30 个窗口 RMS 均为 0。WAV 播完后回到 `00:00`，额外 18 个窗口 RMS 均为 0。证据位于 `build/n8-music/release/`，包含 `wav-destination.json`、`mp3-destination.json`、两份串口记录和各阶段的屏幕截图。

## S7 发布构建与兼容性

从仓库根目录运行 `make pages`，在 `build/pages/` 中运行 `python3 ../../tools/dev-server.py 8000`，再用 Chrome 访问 `http://localhost:8000/`。选择 **New VM → Symbian → Belle Refresh → Nokia N8 (RM-596)**，再选择原厂产品包或 S1 的预构建归档。首启选择 English 会触发客体自动重启。重启后按上面的首次设置流程操作。程序化嵌入的 `new V86(...)` 调用、机型参数和 OPFS 卷配置见[调用约定](n8-belle-plan.md#浏览器启动调用约定-new-v86)。

发布目录包含两机型的开源适配组件和 N8 ScreenPlay 的加载器、JavaScript 运行库及 WASM。导入用到的原厂分区来自用户选取的归档。打包时对两个组件包及两份生成的运行库校验 SHA-256。加载器把站点版本查询参数传递给下游资源。开发环境用 `make app` 即可准备同一组文件，重新编译渲染器用 `make symbian-screenplay`。[发行资产、上游版本和许可](../../bios/symbian-syborg/README.md)

发布回归通过 HTTP 提供 `build/pages`，使用 Pages 同款 COOP/COEP 响应头。测试页从独立目录读取客体输入、原厂界面对照图和验证脚本。应先按 S0、S1 准备本地固件与预构建包。N8 的完整建机流程可按下列命令复测。

```sh
make -j3 pages
BROWSER_RELEASE_ROOT=build/pages BROWSER_FIXTURE_ROOTS=build/n8-s0,build/n8-s1,build/n8-s4,build/n8-s5 \
  TEST_ARTIFACT_DIR=build/n8-s7/n8-release-final BROWSER_FOCUS=1 TIMEOUT_MS=1800000 \
  node tests/app/browser_runner.mjs tests/symbian/syborg_belle_browser.html library=1 apps=1 capture=1 webgpu=1 isolated=1
```

使用原厂 RM-596 归档与预构建归档各创建一台 N8。把 5800 固件交给 N8 向导时，向导拒绝继续。选择正确固件可完成创建，两台 N8 使用各自的 `C:` 和 `E:`。在原厂安装器取消一次后重新安装 Notes 1.0，保存 `5961511`，关机、刷新后从同一台 VM 读回。升级至 2.0、卸载后，事先写入 E 盘的其他文件仍在。展开通知面板后从库挂起并恢复，触摸可收回面板。

5800 的原厂软件桌面及 WebGPU GLES 1.1、2.0 探针均通过。预 N8 版本创建的库记录保持相同 VM ID 和原 C 盘。90,573,173 字节的旧快照恢复到 `PC=0x826bb348`，启动后显示原厂地区选择页。同一发布目录也通过了 5800 Notes 的原生安装、保存 `580086`、冷启动读回、挂起和恢复。[5800 发布回归与复测命令](../symbian-5800-release-regression.md)

发布输出含 88 个文件，内容版本 `a83f8472930340c3e85e`。从干净 Git 索引导出运行 `make symbian-assets`，得到的五个文件与最终站点逐字节相同。另用 Emscripten 6.0.0 从固定的源码独立重建，加载器、运行库与 WASM 再次逐字节相同，证据在 `build/n8-s7/rebuilt-screenplay-sha256.txt`。本机 HTTP 检查核对了正式首页、五个资源及隔离响应头，证据在 `build/n8-s7/clean-assets.log` 和 `release-http.log`。N8 的启动、实际菜单响应、主屏切换与原生 3D 的逐轮数据、样本量和硬件条件见[性能验收](../perf/symbian-n8-belle-performance.md)。
