# S7 Nokia 5800 发布回归

2026-12-02 使用 Chrome 从 `build/pages` 验证 Nokia 5800 XpressMusic（RM-356，31.0.101）。固件、客体盘和第三方测试包均位于本地测试目录。

| 用例 | 实际结果 | 本地证据目录 |
| --- | --- | --- |
| 通过发布库向导导入原厂归档 | 缺少 ROM 时拒绝继续，取消导入后可重试。新建两台有独立 C: 的 5800。完成原厂地区、日期和时间设置后关机，使用原盘冷启动。 | `build/n8-s7/5800-release-notes/` 和同名日志 |
| 原厂安装器、冷启动与挂起 | 通过 **Send Files…** 把签名 Notes 1.0 保留在 E:，由原厂安装器装到 C:。保存 `580086` 后核对 C: 上的可执行文件、资源、签名控制器、安装记录和文本。关机后从发布库冷启动，重新打开应用读回同一文本。挂起和恢复保留屏幕，第二台虚拟机的空白 C: 和未分配的 E: 也通过检查。 | `build/n8-s7/5800-release-notes-resume/` 中的 `saved_note.png`、`note-cold.png`、`note-resumed.png` 和同名日志 |
| 原厂软件桌面 | WebGPU 关闭时由 360×640 软件帧缓冲绘制主屏、Menu 与 Applications，原厂菜单接受触摸。浏览器隔离已开启。GPU 适配器未创建，GPU swap 计数为 0。 | `build/n8-s7/5800-software/{home,menu-live,applications}.png`、`software.json` |
| 原生 WebGPU | 原厂安装器把 v86 EGL 装到 C:。冷启动后从 Applications 打开图标。ES 1.1 的 288→296 次 swap 对应 864→888 次 draw。切换到 ES 2.0 后，307→315 次 swap 对应 921→945 次 draw。两段测试的六个 RGB 像素均和预期匹配，guest readback 状态为 0，failed swap 为 0，WebGPU 错误为空。销毁 WebGPU device 后，客体显示错误 12302，退出探针后返回原厂 Applications。 | `build/n8-s7/5800-webgpu-isolated/` 中的 `cold-apps.png`、`probe-es1.{png,json}`、`probe-es2.{png,json}`、`device-loss.{png,json}` 和 `stock-after-loss.png` |
| 旧版库 VM | 用 `ed74e24ce` 的应用向导创建真实 5800，完成首次设置和冷启动。保持同一浏览器 profile 与 HTTP 端口，最终发布应用从旧库打开同一 VM 和 OPFS C:，进入原厂 Menu 与 Applications 并正常关机。隔离环境中的重复测试也通过。 | `build/n8-s7/5800-old-setup.log`、`build/n8-s7/5800-legacy-library-isolated/` |
| 原始旧快照 | 在最终发布的 CPU Worker 中读入 S5 之前保留的 90,573,173 字节快照。暂停态恢复的 PC 为 `0x826bb348`。继续运行后到达原厂地区选择界面。隔离环境下的重复测试也通过了快照哈希校验。 | `build/n8-s7/5800-legacy-snapshot-isolated/` 中的 JSON、原厂截图和串口记录 |

Notes 安装后的一次 Menu 打开只显示标题和软键，首轮等待保存界面超时。对同一台 VM 正常关机后，续测经原厂 Menu 与 Applications 找到已安装的 Notes。Notes 和 v86 EGL 两项安装的首轮在浏览器隔离头生效前运行。Notes 的持久化、软件桌面、WebGPU 与旧快照复核使用了与 Pages 一致的 COOP/COEP。

## 复测

先运行 `make pages`，准备 S1 的私有 `stock-5800.zip`、`reference-5800/` 和缺少 ROM 的压缩包 `missing-5800.zip`。用下列参数让测试页访问独立的固件目录，同时从最终发布目录提供应用、导入器、CPU Worker 和渲染资产。

```sh
export BROWSER_RELEASE_ROOT=build/pages
export BROWSER_FIXTURE_ROOTS=build/n8-s7/5800-fixtures,build/n8-s1
export BROWSER_FOCUS=1 TIMEOUT_MS=1200000
mkdir -p build/n8-s7/5800-release-notes
BROWSER_PORT=19196 BROWSER_DEBUG_PORT=19394 BROWSER_PROFILE=/path/to/5800-notes-profile \
  TEST_ARTIFACT_DIR=build/n8-s7/5800-release-notes \
  node tests/app/browser_runner.mjs tests/app/syborg_test.html isolated=1 webgpu=1 part=notes \
  archive=/build/n8-s1/stock-5800.zip missing=/build/n8-s7/5800-fixtures/missing-5800.zip
```

在原厂安装器确认签名并选择 C:，再打开 Applications 中拼图图标的 **Notes**，输入 `580086` 并保存。下一次启动时从相同菜单重新打开应用。如果首轮等待超时，先正常关机，再以相同的端口与浏览器 profile 重新运行上面的脚本，改用 `part=notes resume-notes=1`。可选的 `export-phone=1` 将验证结束后的 C: 保存到 `build/browser-test-output/syborg-5800-release-notes-C.img`。

旧库回归先在 `ed74e24ce` 的构建上用同一个浏览器 profile 运行 `syborg_test.html part=boot` 导入固件、完成首次开机并关机。记录旧库内对应 VM 的 `VMStore` JSON。然后使用最终发布目录，运行 `syborg_test.html part=legacy-library legacy=/build/n8-s7/5800-fixtures/legacy-vm-before.json`。保持端口及浏览器 profile，确保站点仍能读取旧库和原 C:。旧快照置于测试固件目录的 `nokia-5800-s4-legacy.bin`，运行 `tests/symbian/syborg_legacy_5800.html webgpu=1`。

用 [v86 EGL 探针构建脚本](../tools/symbian/gles-probe/build.sh) 与 S60v5 SDK 生成签名包 `v86_gles.sisx`。准备一份完成首次设置的 5800 C: 盘作为 `C.img`，用 `transfer_card_files` 和 `make_transfer_card` 把探针包放入同一目录下的 `E.img`。验收用的 E32 通过检查 euser、fbscli、gdi 和 ws32 的全部 71 个导入是否存在于 RM-356 的 XIP ROM。

```sh
mkdir -p build/n8-s7/5800-webgpu
TEST_ARTIFACT_DIR=build/n8-s7/5800-webgpu \
  node tests/app/browser_runner.mjs tests/symbian/syborg_gles.html isolated=1 webgpu=1 \
  fixture=/build/n8-s7/5800-fixtures/ firmware=/build/n8-s1/reference-5800/
```

首启到原厂主屏后，在测试页 DevTools 中调用 `await s6.vm.symbian_install_package("v86_gles.sisx")`。在客体中接受测试签名并选 C:。等待安装结束后，通过 `await s6.vm.stop(); await s6.vm.destroy(); location.reload();` 冷启动同一测试盘。从 Applications 下方找到 **v86 EGL**。启动后在 DevTools 中调用 `s6.measure_scene()` 检测 ES 1.1，再点击探针底端的 **ES 2.0**，等页面显示对应版本，再调用同一测量函数。各模式可用 `await s6.save_picture("probe-es1")` 或 `await s6.save_picture("probe-es2")` 保存帧。选 **Lose WebGPU device** 验证设备丢失，退出探针核对原厂 Applications。运行相同命令并添加 `gpu=off` 可复测原厂软件桌面。为各次测试使用独立浏览器 profile。

## 证据摘要

| 工件 | SHA-256 |
| --- | --- |
| 旧版 `ed74e24ce` 的 CPU Worker | `0a9b973dc592f1e8aa937f11cf85476f3716a6f3d437b34c237e7630c22f2533` |
| 最终 Pages CPU Worker | `c92270560cc1668e9ac93f37fc358d8669dc97d3cacf9d0aed62ee886e9f0b45` |
| 旧版应用 | `780726a8bf9c79929939cb7c99d54ea1b0e3d229d736ab89ff00b7cbb6771983` |
| 最终 Pages 应用 | `1b057cb067ed097ca72b1d748b486a0586ef3fb0c077465846db00225c42bdb4` |
| 旧版 ARM WASM | `2d9c65e60cd20373a5e3cb4e8c6a1647ecef24ca4f93734bf015d2905143bd8a` |
| 最终 Pages ARM WASM | `3aca7c04074b5340c47cdd69cf49ceb993a01ba89ad4971961905be9fad1146f` |
| 旧库记录，升级前与最终发布重开后字节相同 | `09d110594cc05904bea67c6721a3a739d38e2f8bae9f580355004238e1c3d502` |
| 旧快照 | `be55fb64c5f41569c54c8b60e269aa45e3fb91c01a2802b3077fb9b69f4bca0b` |
| 原厂测试归档 | `db32aa2c19e3f6830c224fda9450bb246e65ff7e7a773d2e35ce6d0f12e4a1f2` |
| 签名 Notes 1.0 测试包 | `8bf046b06ef911359e54a7fcce18cfcd86a109d69d7cd7c1e3cced7d6c5990db` |
| 实际测试的 v86 EGL E32 | `47a8bc768c203d672260c229185a391df96497a0fcb579ccebba3c7524c2a2e6` |
| 实际测试的 v86 EGL 签名包 | `4b43ef12bcb855cec220e6759e2609253aed77cef20ce76ceff91962eba6d579` |
