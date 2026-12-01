# v86 整机存档体积与图形恢复计划

2026-12-01 从 `save` 分支的 `65cf15fdf` 开始实施 S0 和 S1。方案的初始基线为 2026-11-28 的 `iphone4s` 工作区（HEAD `6f9e6e7eb`）。首轮用 Windows XP 和桌面图形代理验收。RAM 与磁盘格式属于整机公共路径，已有 x86、ARM、单线程和 Worker 调用者都需要回归。

**首先验收 XP 桌面存档。** 在桌面启动魔兽争霸 III，进入游戏后选择退出，回到桌面并保存。游戏的最后一个图形会话已经释放、没有其他图形客户时，新存档中代理资源和 journal 均为 **0 字节**。冷读档直接显示可操作的 XP 桌面，历史 Draw、Present 和代理回写次数均为 **0**。在游戏中存档则恢复存档那一帧，并能正确画出下一帧。Alt+Tab、最小化、暂停或窗口被挡住时，仍存活的游戏也必须能够继续。

**兼容要求（2026-11-29）。** 能在无 WebGPU 配置下运行的旧整机档，必须能用新版在同等配置直接加载并继续游戏。对依赖旧 GPU 命令 journal 的存档，新读端在改动机器前提示需要重制。站点的魔兽争霸 III、跑跑卡丁车、冒险岛从原磁盘启动，用新资源快照重新制作初始存档。

## 1. 先量清楚哪些字节值得减少

只读检查相邻 `retro-gaming-site/windowsxp/states/` 的三份发布资产。解开外层 zstd，读取 v6 头部总长、`buffer_infos`、`state[77]` 的 RAM 长度，以及按设备名找到的 `v86gl` 宿主载荷。三份载荷开头均为 `VGS2` v3。表中单位为 MiB（2²⁰ 字节）。未列出的差额包括显存、磁盘增量、其他设备和索引。

| 发布资产 | 解包后整机 | 其中 RAM | 其中图形 journal | 发布文件 .bin.zst | 发布文件 SHA-256 前 12 位 |
| --- | ---: | ---: | ---: | ---: | --- |
| 魔兽争霸 III | 1,308.57 | 416.99 | 847.77 | 643.78 | `c1fac66235a9` |
| 跑跑卡丁车 | 478.35 | 351.14 | 93.59 | 138.20 | `5260560c24d0` |
| 冒险岛 | 515.10 | 389.09 | 76.85 | 177.15 | `dcd0df10e4e5` |

魔兽样本的旧 journal 占解包体积约 65%。另外两份样本中 RAM 最大。“游戏内”“真正退出后”和“切回桌面但游戏仍在”的样本要在同一 XP 配置下分别采集。上述三份旧档用于旧版本性能基线和新版本拒绝旧 journal 的测试。

2026-11-29 读取本地站点 `windows98/states/`、`windowsxp/states/` 共 32 份发布文件的整机头和设备目录。其余 29 份均为 v6、无标签的 Bochs VGA 状态，`state[92]` 为空，列入原文件直接加载的正向回归。站点《帝国时代 II》现有发布档随 Windows 98 系统盘加载；另用旧版生成或选取 **Windows XP + Bochs VGA + 帝国时代 II** 的游戏内存档，使用配套的 XP 盘验收。32 份的分类已核对文件内容，运行效果在 S5 验证。

| 现有路径 | 已有行为 | 本计划切入点 |
| --- | --- | --- |
| 整机与 RAM | 单缓冲读 v6/v8，流式读 v7/v9。现有流以 4 KiB 页建立非零位图，普通 RAM 和扩展 RAM 分记录输出并校验。单缓冲 API 有大小上限。 | 沿用页位图和流式背压，压缩非零页。以整份文件、各段编码后字节和峰值内存分别计量。[整机格式](../../src/state.js) |
| 磁盘 | 异步 RAW 的 256 B 写块已进入块号数组和 16 MiB 数据块。同步 RAW 可保存整个可写缓冲。容器镜像已有带身份的写覆盖层，持久写回盘可用 generation 引用。 | 从各后端提取正确的最终差异，沿用已有身份验证和旧格式读取。[RAW 缓冲](../../src/buffer.js) · [容器镜像](../../src/image/disk_image.js) · [写回盘](../../src/disk_writeback.js) |
| 图形代理 | 现代 OpenGL 保存活动对象、绑定及 GPU 内容。桥另存 D3D 批次、owner 释放和 barrier。读档时遍历历史，再恢复 GL 对象。压缩 journal 仍需拼成一个缓冲，超过 `0x7fffffff` 字节会失败。 | 空桌面先跳过图形载荷。有活资源的 D3D8/9、DirectDraw 改用资源快照。[图形桥](../../src/browser/glbridge/v86_network_bridge.js) · [分页 journal](../../src/browser/glbridge/graphics_journal.js) · [GL 资源快照](../../src/browser/glbridge/gl-webgpu/gl_renderer_snapshot.js) |

## 2. 文件格式、调用入口与保存边界

- 新格式采用带版本的分段流，拟用整机奇数版本 11，实施前核对编号。整机头、图形子格式、磁盘子格式分别版本化。保留 `save_state(): Promise<ArrayBuffer>`、`save_state_stream(write)`、`restore_state(buffer)`、`restore_state_stream(source)` 和 `new V86({ initial_state: … })` 的调用约定。小档可把同一记录流收集为 buffer，大档直接写 File/OPFS。读取按文件头分派。同步更新启动器、Worker、管理器的导入/挂起/恢复及旧演示页，覆盖本地 File 和站点初始存档。[公共 API](../../v86.d.ts) · [启动器](../../src/browser/starter.js) · [管理器](../../src/app/ui/console.js)
- 用小型 manifest 标识机器、设备、盘身份和代理模式。记录带段类型、逻辑偏移、原长、编码长、codec、原文校验和。64 位长度在 JS 转成索引前校验安全整数。大位图、extent 表和 GPU 内容都可分记录读写，避免把百万个条目或整个图形载荷塞入 JSON 或单个 typed array。初始块大小选 1 MiB。最终提交记录校验块数、总长和完整性，使读取方能识别中断写入。内容块可独立解码。解码器必须限制输出、引用范围和临时工作集。
- 存档先暂停 vCPU 并封住新提交，再排空已接收的磁盘 I/O、virtqueue 批次和 owner release。提交待处理 GPU 工作，等待 GPU fence 和应交付的读回完成，形成统一的保存边界。此时冻结设备、RAM 和盘代次，分类图形存活对象。保存不主动执行一帧或向客体重复发中断。文件写完再发布并恢复运行。取消、配额不足或设备丢失时释放临时资源，保留上一次成功存档。主线程、CPU Worker、并行 CPU 共用此契约。[插件保存钩子](../../src/browser/glbridge/graphics_proxy.js) · [Worker 路径](../../src/browser/cpu_worker.js) · [I/O 边界](../../src/state_io.js)
- 恢复先验证机器/盘身份、记录边界、所有引用和校验，再安装状态。可随机读取的 File 分两遍处理。单向来源先落临时存储。GPU 对象在暂存集合中构建成功才替换旧集合。提交后若宿主设备失效，VM 停住并报错，可用已验证的存档重试。不会在只恢复半数设备时放行 CPU。

### 2.1 基础显卡的状态和压缩

`new V86({ graphics_adapter: "geforce_6800", graphics_proxy: true, … })` 同时选择了客体可见的 NV40 和可选的 `v86gl` 代理。存档目录应分别记录基础显卡型号、设备子版本、设备状态和代理状态。第 5 节的代理 `none` 只令代理载荷为零，基础显卡仍要恢复 XP 桌面。仅安装原厂 NVIDIA 驱动并关闭代理时，游戏的 D3D 调用也走 NV40 设备路径。两条路径即使共用宿主 WebGPU，也必须按各自的设备和资源所有权记账。[构造器选项](../../v86.d.ts) · [显卡插件契约](../../src/graphics_adapter.js)

**6800 GT 的归类取决于存档依赖的绘制路径。** NV40 的 VGA、桌面和 CPU 2D 能在没有 WebGPU 的宿主运行，这类旧档与 Bochs 2D 一样必须直接加载。NVIDIA 原厂驱动的原生 3D 使用共享 WebGPU 执行器，按 NV40 的寄存器、VRAM 和 FIFO 恢复，沿用已有设备格式的兼容性，在具备对应渲染能力的宿主验收。如果同时使用 `v86gl` 且旧档需要其 journal，则整份档案按第 7 节拒绝。virtio-gpu 和 VMware SVGA 同样按保存的设备级别及独立的代理载荷判断。[NV40 的 2D/3D 能力](../../v86.d.ts) · [NV40 的设备存档](../../src/graphics_adapters/geforce_6800/nv_device.js)

| `graphics_adapter` | 保存边界与权威数据 | 新格式怎样减小体积 |
| --- | --- | --- |
| `bochs_vga` | VGA/VBE 模式、寄存器、平面/latch、DAC 调色板、光标、扫描起址和可寻址的显存。现有 VGA 状态包含整个 `svga_memory`。客体稍后仍可翻到当前屏幕以外的页。 | 对全部显存按页建立非零位图，沿用第 3 节的 raw/zstd 记录。零页在目标实例显式清零。以客体翻页后读出的字节和颜色验证离屏数据。[VGA 核心](../../src/graphics_adapters/vga_core.js) |
| `geforce_6800`（6800 GT / NV40） | 复用 `prepare_save → quiesce`，等待已提交渲染的颜色、深度等写入落到客体可见的目标内存。保留 VGA/VRAM、显示头、寄存器、定时器/IRQ、PFIFO 的 GET/PUT、PGRAPH 通道与未完成图元。尚未提交的 FIFO 命令留到读档后按原顺序执行一次。 | 按配置对 128/256 MiB VRAM 分页，对位于客体 RAM 的 DMA 目标沿用 RAM 段。用设备状态重建宿主纹理、pipeline 等可派生缓存。即使代理为空，原厂驱动仍在使用的显存和通道也要随档保存。[NV40 设备状态](../../src/graphics_adapters/geforce_6800/nv_device.js) · [提交边界](../../src/graphics_adapters/geforce_6800/nv40_render.js) |
| `virtio_gpu` | 按启用的 level 保存 virtqueue、协商能力、scanout 到资源的绑定、光标、2D 资源和分散的客体 backing。3D 沿用 `prepare_save` 读回最新内容，保存 virgl 上下文，或已启用的 Venus/gfxstream 对象、blob、BAR4 映射及未完成请求。 | 客体 backing 保存页引用和布局。资源的宿主内容可与 backing 不同，例如客体改写后还未 transfer，此时两份值分别保存。可证明一致的字节可共享只读编码块，映射与对象身份各自还原。读档重接 scanout，待 RAM 恢复后续办 pending 请求，每个 fence/应答只完成一次。[virtio-gpu 存取实现](../../src/graphics_adapters/virtio_gpu/virtio_gpu_device.js) |
| `vmware_svga` | 维持 SVGA 寄存器、VRAM、FIFO、screens、光标及 GMR/MOB 映射。3D 级别调用原有读回，保存活动 surface、context 和绑定，以及客体启动时见到的 caps。 | VRAM 和 surface 子资源分块。位于 guest RAM 的对象表和 backing 可由映射找到，仍只存在于 GPU 的更新须先读回。恢复后继续未消费的 FIFO 和 fence。[SVGA 设备](../../src/graphics_adapters/vmware_svga/svga_device.js) · [SVGA3D 读回](../../src/graphics_adapters/vmware_svga/svga3d.js) |
| `none` | 没有基础显卡时，基础显卡数据段为 0 B。机器自带显示控制器、独立 GLES 设备及任何已配置的代理继续按各自契约保存。 | 按实际设备目录写段。无显示的 PC 用串口/内存验证续跑；有独立显示设备的机器验证该设备自己的输出。[机型允许的显卡](../../src/machine_options.js) |

保存器要分别调用基础显卡的 `has_host_state/prepare_save` 和已安装代理的保存钩子，包括 CPU Worker 路径。按逻辑分开统计寄存器、VRAM、宿主独有资源和代理载荷。共享数据块只计一次实际写入量，给出其引用者。页内容相同允许压缩去重，恢复时仍须遵循原来的独立可写或共享映射语义。屏幕上次重绘以来的脏矩形只能用于刷新显示，不能据此省略独立快照中的显存页。[保存入口](../../src/browser/starter.js) · [Worker 保存流程](../../src/browser/cpu_worker_runtime.js)

## 3. RAM 如何压缩

1. 继续按客体物理页号记录普通 RAM 和扩展 RAM，各自保留 4 KiB 位图。全零页仅占位图位。恢复前清除目标 RAM 的旧内容，确保同实例读档也能恢复零页。独立存档必须覆盖全部非零页，只写“自上次保存后变脏的页”会漏掉未修改的代码和数据。ARM 内存窗口、扩展页后备及其刷新走各机型已有映射。[普通与扩展 RAM](../../src/state.js) · [ARM 状态布局](../../src/arm/cpu.js)
2. 相邻非零页聚成有界的记录块，每块独立选择原文或 zstd。拟先测低压缩级别 1、3，只有编码后连同头部更小才用压缩。浏览器写端要接入并实测流式编码器。仓库已有的 Wasm zstd 读取入口不能充当编码器。支持新档的读端必须能解码标为 zstd 的块。工作队列限流，给 CPU Worker、主线程和 Node 提供相同字节语义。[现有 zstd 读端](../../src/rust/zstd.rs) · [Zstandard 帧格式](https://www.rfc-editor.org/rfc/rfc8878.html)
3. 重复非零页先在一个解码窗口内按指纹找候选，再逐字节确认，仅引用窗口内已经解码的页。用全零、重复、随机、零/非零交错、跨窗口和扩展高地址夹具测量净收益。页去重的索引与 CPU 成本若在真实 XP 样本上大于节省，保留位图和分块压缩，将去重留作可选编码。常规下载存档只依赖自身及声明的基础磁盘。

## 4. 磁盘增量如何压缩

1. 对异步 RAW 和 `DiskImage` 的内存覆盖层，从现有覆盖层导出每个逻辑块最后一次写入的字节。按盘、按逻辑地址排序，将连续块合成 extent，按块实际粒度写起点和块数，大 extent 再切成有界 payload。稀疏间隙读基础盘。同一扇区写一百次只保存最后的字节。原有 16 MiB 写缓存继续服务运行时，存档编码按磁盘地址组织。[写覆盖层](../../src/image/overlay.js)
2. 对已知且稳定的基础镜像，最终内容与基础相同的块可省略。全零覆盖非零基础块必须写显式清零 extent。相邻数据块采用与 RAM 相同的 zstd/raw 选择。压缩后的纹理、安装包或高熵磁盘块可直接走 raw。基础盘读不到时仍可保存已知写过的实际字节，不能把读取错误当成“与基础相同”。每块盘保存容量、块粒度、基础身份及已有父链，恢复前逐盘核对。
3. 同步可写 RAW 会原地修改缓冲。要只存增量，须从挂载时建立不可变基础引用并追踪所有写路径，或能从稳定基础重算差异。无可靠基础的已有会话使用分块全盘记录，保持可恢复。持久写回盘沿用 flush 后的身份、容量、generation 引用。同路径不同内容、错父盘或过期 generation 都要在修改 VM 前报出盘名。RAM 存档不能令可写源盘倒退。[持久化规则](disk-persistence-plan.md)

## 5. XP 桌面什么时候可以存成零图形载荷

图形桥在保存边界上核对 `v86gl` 逻辑 owner、执行器的 session/device 表、仍可从客体访问的对象、尚待交付的结果，以及需要保留的显示面，据此决定哪些对象仍存活。沿用作用域明确的 `ownerToken`、`SESSION_END` 和 owner release。按 owner/session 分别回收。空 arena、GPU 缓存、隐藏的 canvas、最后一次 Present 的时间和进程名都不能独立证明退出。GL 默认对象或能力探测器的纯宿主缓存也不能凭空使整台机器成为“有活动图形”的状态。[设备端 owner](../../src/browser/glbridge/v86gl_device.js) · [D3D 会话释放](../../src/browser/glbridge/d3d9-webgpu/d3d9_executor.js)

| 保存时的可观测状态 | 文件中的代理部分 | 恢复后的行为 |
| --- | --- | --- |
| 冷启 XP 桌面，或魔兽正常退出/异常退出且 owner 已释放。所有代理客体均已结束，桌面由基础显卡显示 | 在设备目录标记 `none`。代理 payload、资源块、journal 条数及字节数均为 0 | 清理目标实例原有代理层并使旧回调失效，直接恢复基础显卡桌面。代理读回、资源上传、历史命令解码/执行均为 0。以后启动游戏时按正常流创建资源 |
| 魔兽仍开着，Alt+Tab、最小化或切到另一个窗口，仍有可恢复资源 | 只存存活的 owner 和资源，另存显示层可见性 | 首屏是当时的桌面。切回游戏继续绘制，音画不会因重放旧 Present 重新开始 |
| 魔兽退出，但另一个 D3D/DDraw 或 GL 应用还活着 | 只存另一个应用及其仍持有的共享资源 | 不复活魔兽窗口。另一个应用能继续读写资源和显示 |
| 正在退出，release 排在最后一个批次之后 | 先排空已提交事件，再重新判定。如仍有活动句柄，走资源快照 | 迟到的旧批次不能污染已恢复的状态。证据不足时保留活状态。无法完整捕获时明确报告原因 |

`none` 只描述 **图形代理的宿主载荷**。XP 的桌面 framebuffer/VRAM、显示模式、客体 RAM，以及维持 v86gl 设备可再次使用的 virtio 寄存器和队列元数据照常保存。空档恢复到一个正在显示游戏的实例时，也要撤下旧游戏层。无需唤醒图形执行器去构造一个空 journal。运行中最后一个 owner 确认结束后即可释放该 owner 的归档缓存，反复启动退出不积累历史。

## 6. D3D8/9 和 DirectDraw 如何改用资源快照

沿用 OpenGL 的保存和恢复顺序。保存时记录可序列化的对象关系，将宿主 GPU 资源映射到编号，保存内容。恢复时先重建资源，再连回绑定和呈现层。共用已验证的图像读回、校验和对象引用逻辑。D3D 执行器要有自己的对象 schema。大资源通过分块 writer/reader 交给整机编码器，避免现有的 `encode(...)`、`serializeCheckpoint()` 及 Worker 消息重新拼出一个巨大缓冲。[GL 对象归档](../../src/browser/glbridge/gl-webgpu/gl_renderer_snapshot.js) · [GPU 内容读回](../../src/browser/glbridge/gl-webgpu/gl_gpu_snapshot.js) · [D3D 状态模型](../../src/browser/glbridge/d3d9-webgpu/d9wg_state.js)

| 需重建的状态 | 保存与恢复要求 |
| --- | --- |
| owner、session、设备及绑定 | 以 owner/session 和客体对象 ID 为键。恢复设备代次、别名、仍被绑定对象持有的引用。D3D8/9 的状态块、固定管线/着色器字节码、声明、常量、纹理和 VB/IB、采样与渲染状态均保留。宿主 pipeline、bind group 和编译缓存可按描述重建。客体内存内已有的 COM 状态与宿主表使用同一标识，恢复后句柄分配不能覆盖旧对象。还原应用自定义的光标内容、热点和可见性。 |
| 纹理、缓冲、渲染目标、深度模板 | 每个存活子资源记录格式、尺寸、层/mip、采样数及最后有效内容。已知 CPU shadow 与当前 GPU 版本一致时可直接使用。Draw、Blit、Clear、部分更新后以最新副本为准。共享底层存储只编码一次。压缩纹理、深度和模板分别按合法路径归档，多采样保存后续运算可观察到的各样本。不能无损捕获的组合先报告具体 API、对象和格式，纳入支持矩阵后再开放新写端。[GPU 复制约束](https://www.w3.org/TR/webgpu/#dom-gpucommandencoder-copytexturetobuffer) |
| 显示与 DirectDraw | 分别保存最后一次呈现的 front buffer 和正在绘制的 back buffer、交换链顺序、窗口位置/可见性/owner。DirectDraw 还需保留 primary、附着/翻转链、offscreen surface、像素格式/pitch、调色板、色键、clipper、overlay 的关系和可观察的 lost/lock 状态。恢复后第一次 Flip/Blt/Lock 读回的数据都要与连续运行相符。 |
| 查询、读回、提交顺序 | 在暂停边界完成应交付的 DMA/应答并随客体状态保存其结果。对活跃查询保存类型、已累计值和继续执行所需的逻辑状态。可分段查询在恢复后开始新段并合并结果。CPU 与宿主只认领一次完成事件，覆盖进行中的状态块录制、未 Present 的帧、未消费结果。无法安全切分的情况需要明示，不可伪造“就绪”。 |

恢复顺序为验证 → 创建全部对象与底层存储 → 填入内容 → 连回依赖和绑定 → 安装查询及显示状态 → 一次显示已保存的前缓冲或 XP 桌面 → 放行 vCPU。内部上传、编译或为还原深度而进行的 GPU 工作单独计数。**新档触发的历史客体 Draw、Present、DMA 回写始终为零。** D3D8/9、DirectDraw 通过 S4 后，正常运行的桥停止往产品 journal 追加每一帧。调试抓取可显式启用独立的 journal。

## 7. 旧整机档直接加载与代理游戏重制

所有入口遵循同一预检：解开已支持的外层压缩，识别整机版本和基础显卡，再读取代理宿主槽的类型、长度和必要的封装头。判定依据是档内实际载荷。站点共用启动代码会传 `graphics_proxy: true`，新读端仍要正确处理没有代理槽的旧档，允许没有 `navigator.gpu` 或 `requestAdapter()` 返回空时走基础卡的 2D 路径。按保存的设备拓扑恢复所需的寄存器与队列。[代理启动入口](../../src/browser/starter.js) · [旧设备槽匹配](../../src/virtio_devices.js)

| 输入 | 加载与再保存 |
| --- | --- |
| 旧基础显卡设备槽 | x86 使用 `state[52]`，ARM virt 使用 `state[12]`。沿用当前解析规则：有标签时校验型号和子版本，历史无标签 VGA 数组按 Bochs 读取，空槽识别为无基础显卡。迁移保留该型号及客体已见的能力。跨卡读取、NV40 显存配置不符、virtio-gpu 的 level/scanout 数不符，均在替换运行状态前拒绝。VMware 以存档声明的能力为准，并核对宿主能提供该级别。 |
| 旧单缓冲 v6/v8、旧流 v7/v9，以及原先支持的外层 .zst | 保留原有 RAM、磁盘和设备读取器。没有代理宿主槽、槽长度为零或已知封装经校验确实为空时，恢复整机并走空代理路径。旧写端若为一次空保存写入 barrier，可用有界检查确认只有控制记录且没有资源、嵌套历史或绘制批次，整个检查无需创建 GPU 设备或执行命令。用户可直接读原文件，重新保存才生成新格式。 |
| 旧 `VGS2` 命令日志（含旧版 D8WG）和依赖内嵌 journal 的 GL/D3D 混合档 | 返回“此存档依赖旧图形命令日志，请从原磁盘启动游戏并重新保存”。只做识别，历史命令执行数为 0。在恢复 RAM、磁盘增量、当前桌面或开始图形重建前终止，保留正在运行的机器。丢掉活动 journal 会破坏游戏保存时的 GPU 状态，不能将它当成空代理。 |
| 完整资源快照或原生显卡设备状态 | 按其已有资源/设备版本能力直接恢复。可独立读取的 GL 资源存档无需走历史路径。损坏的段、未知版本、缺少原生 3D 所需的渲染能力分别报出对应原因。 |
| 三款代理游戏的站点初始档 | 从各自系统盘和游戏盘冷启动，启用现行代理，到预定保存点生成新版资源快照。每款在干净实例经 `initial_state` 冷读，确认首帧、输入和下一帧通过后再切换站点资产引用。原站点旧版本可用于基线对照，整个制作过程无需在新读端回放旧 journal。 |

### 7.1 virtio-gpu、VMware SVGA 与移动 GLES 的旧档归类

按存档时的设备级别和渲染模式判断。旧档即使停在桌面，仍须恢复客体已协商的 3D 能力。只有实际携带并依赖旧 `v86gl` 命令日志时，才适用第 7 节的重制规则。

| 路径 | 无 WebGPU 的旧档 | 需要 WebGPU 的旧档 |
| --- | --- | --- |
| virtio-gpu | `2d`、`2d-blob` 直接恢复，匹配原 level 和 scanout 数量。 | virgl 系列、Venus、gfxstream 在具备相同设备级别的宿主直接恢复各自的资源、上下文和队列。Android Cuttlefish 若走 gfxstream，按此行处理。[virtio-gpu 设备格式](../../src/graphics_adapters/virtio_gpu/virtio_gpu_device.js) |
| VMware SVGA | `2d`、`2d-full` 直接恢复桌面、FIFO 和显存。 | `vgpu9`、`gb9` 和 DX 级别恢复存档声明的 capabilities、surface 和 context。需要能提供相应级别的渲染器，且显存大小匹配。[SVGA 设备格式](../../src/graphics_adapters/vmware_svga/svga_device.js) |
| iPhone 4/4s | 原本关闭 GLES 桥、只用客体 framebuffer/显示控制器的旧档，按原机型、系统和磁盘配置直接恢复。 | 管理器的 `ios.gles_proxy` 开启时使用 `gles_backdoor`。依赖该桥的旧档在匹配的 iPhone 配置和 WebGPU 宿主上恢复 GLES 对象、纹理内容及连接状态。[iOS 配置](../../src/app/vm_config.js) · [ARM 设备槽](../../src/arm/cpu.js) |
| Android ranchu | `ranchu_gpu: "guest"` 在客体内绘制。完全由客体软件渲染的旧档应在无 WebGPU 时直接恢复。 | `ranchu_gpu: "host"` 通过 goldfish pipe 连接 GLES host。在原模式下恢复 pipe、影子状态和页面资源。已有 host 档在缺 WebGPU 时提示所需能力，禁止切为 guest 后继续运行。[启动条件](../../src/browser/starter.js) · [GLES 保存与恢复](../../src/gles/gles_host.js) |

iPhone 和 ranchu 的 host GLES 已用 `gles_save` / `gles_restore` 保存当前资源，无需回放历次 draw。兼容范围以旧档实际保存的内容为准：当前实现会遗漏部分深度/模板及多采样附件，GPU 丢失或页面保存超时也可能留下空的页面状态。新写端若有必需的活动资源却读回失败，应保留上次成功存档并报错。已缺失的数据无法由格式升级补回。[GLES 页面快照](../../src/gles/page/gles_executor.js) · [GLES 3 子资源](../../src/gles/page/gles3_executor.js)

## 8. 分阶段验收

每一阶段把源码版本、浏览器/GPU、基础盘身份、输入 SHA-256、机器配置和退出/前后台状态随结果记录。以下百分比为首轮发布目标，尚待跑分。**无 WebGPU 旧档原样可读、旧代理 journal 拒绝且零回放、新档画面与读回正确、空代理载荷 0 字节**是功能条件。

| 阶段 | 交付 | 通过条件 |
| --- | --- | --- |
| S0 基线 | 为相同保存边界记录整机、RAM、各盘增量、显卡 VRAM、各代理段、元数据的逻辑/编码字节，记录回放次数及各阶段耗时 | 可复算上表。另采 XP 新桌面、游戏内、切回桌面、真正退出四份样本。基础与开发版本使用相同盘、固定输入及保存点。报告区分原始 .bin 与发布 .bin.zst。 |
| S1 桌面零载荷 | 接入分 owner 存活判定和 `none` 快速路径，可先在现有整机封装中使用兼容的空宿主槽 | 在真实 XP 用 D3D 代理启动魔兽 → 进图绘制 → 从菜单退出 → 等桌面可交互 → 保存。冷实例及正在显示游戏的同实例读该档，代理数据 0 B、历史命令/代理资源上传 0 次。桌面无残层，能点开始菜单并重新启动游戏。重复启动退出十轮仍为 0。Alt+Tab、另一个 owner 存活和退出与保存相邻三组对照分别通过。 |
| S2 RAM 与容器 | 记录流、zstd/raw 选择、读写限流，以及普通/扩展 RAM 精确恢复 | 全零、重复、随机、部分零、超过 2 GiB 的流、短写/取消/损坏测试通过。逐页哈希一致，重复读档清掉旧页。固定可压缩 RAM 夹具编码后 ≤ 原有非零页载荷的 50%，随机夹具增幅 ≤ 1%。记录 XP 三份样本的真实收益及解压耗时。 |
| S3 磁盘 | RAW 与容器镜像的 extent 编码、显式清零、可信基础和写回引用 | 对连续/稀疏/反复覆盖、写回基础原值、非零基础上清零、双盘、末块分别做逐扇区比较。连续写 1.5 GiB 的夹具只需一个连续 extent 和若干数据块，单盘 extent 索引 ≤ 1 KiB。另用已知可压缩的重复扇区做对照，磁盘段 ≤ 原始写入量的 50%。重复写同一区域十次不增加 extent 数。在无基础的 sync RAW 上能完整恢复，在错误基础或 generation 上恢复前拒绝。 |
| S4 活动图形 | 先接 D3D9 公共执行器，再对 D3D8 和 DirectDraw 的对象语义逐项验收。同时运行现有 GL 资源快照和混合 owner 用例 | 游戏内、隐藏游戏、多窗口、Reset、跨 owner 同号句柄、DDraw 翻转/调色板、RT/depth/MSAA、query/readback 均做同实例和冷实例恢复。存档前后首帧、下一次 Draw/Flip 及读回通过，历史 Draw/Present/DMA 均为 0。固定资源及内容循环 1、10、60 分钟后，图形段大小偏差 ≤ 1% 或一个记录（取较大者）。相同内容下，60 分钟存档的图形重建中位耗时也应 ≤ 1 分钟存档的 110%。 |
| S5 兼容与发布 | 无 WebGPU 旧档直接读、新档保存及冷恢复。覆盖 UI 文件加载、站点初始存档、OPFS 挂起和 Worker。三款代理游戏从原盘重制 | ① 宿主禁用 WebGPU，29 份原档逐一按实际机型加载至可交互；帝国 II 再覆盖 XP + Bochs 游戏内选兵、移动、复存后冷读。② 三份带 journal 的旧文件均在修改 VM 前报错并且零回放。③ 三份重制新档均从站点入口冷启动。魔兽额外验证游戏内新档 → 退出到桌面 → 复存 → 冷读，代理载荷为零。使用相同保存点，由旧版本测原档、新版本测新档，60 分钟固定场景的冷读到可交互中位数目标 ≤ 旧版本的 50%，退出桌面目标 ≤ 同等 RAM/盘工作量的无代理对照的 110%。按实际部署字节比较，魔兽目标至少减少 25%。 |

**测量方法。** 冷恢复每次创建新 VM 和 renderer，另测已有实例恢复。浏览器版本、适配器、磁盘来源、shader/HTTP 缓存策略固定，冷/暖缓存分栏。每组至少 10 次报告中位数和范围，发布门槛至少 20 次附 P95。分别计时打开文件、读取/解码、填 RAM/盘、图形重建、第一张正确可见帧、首次可确认输入响应。本地文件与站点下载时间分栏。记录保存停顿、峰值 JS/Wasm 内存、GPU 暂存和实际写出字节。用相同代次的基础盘和相同 guest 保存点比迁移前后。对已内压缩的文件也测再套外层 zstd 的实际大小，避免把压缩层数当成收益。

**画面与数据的判断。** 在同一输入、冻结时钟的确定性夹具上，用未中断的运行作参照。桌面固定光标位置并屏蔽时钟区域，另确认开始菜单响应和游戏可重新启动。游戏内核对最后已呈现帧，继续输入后比下一帧、像素读回、查询结果及客体可见的缓冲内容。整数/调色板/扇区/内存逐字节相同。浮点或跨后端的像素容差须在改动前按具体场景给出。附错位像素图及历史批次数，不能仅凭首帧截图通过。负例覆盖截断块、损坏 checksum、坏资源引用、未知 codec、解码超限和设备丢失。

### 8.1 各显卡随阶段执行的验收

| 阶段 | 配置与操作 | 验收证据 |
| --- | --- | --- |
| S0–S2 · 基础显示 | 各卡先关代理采同卡基线。Bochs 测 VGA 文本/调色板、VBE 桌面及离屏翻页。NV40 分别测 128/256 MiB，并在未显示的 VRAM 页写入标记。virtio-gpu 2D 用有该驱动的 Linux 做 scanout 切换、光标更新和 transfer。VMware 测 2D FIFO，`none` 做无卡对照。 | 各自报告基础显卡元数据、原始/编码后 VRAM、独有资源字节及首帧耗时。空闲显存只占位图和元数据，随机显存沿用 S2 ≤ 1% 的增幅门槛。同实例读档前覆盖目标页，再核对零页、离屏标记、翻页后的像素。冷读档重复验证。[Bochs/无卡回归](../../tests/devices/graphics_adapter.js) · [virtio 扫描输出](../../tests/devices/virtio_gpu_present.js) |
| S1/S4 · 基础卡与代理共存 | 在 Bochs + XP 上执行完整的魔兽游戏内、Alt+Tab、真正退出流程。在 NV40 + XP 上分别运行原厂驱动模式和启用代理的对照，记录命令实际走哪条路径。virtio/VMware 另用双方均有驱动的客体或组合夹具，覆盖原生资源存活且代理最后一个 owner 退出。 | 代理载荷只在所有代理 owner 结束时降到 0 B。基础卡仍显示正确桌面，能移动光标、切换缓冲并再次绘制。原生 3D 在后台存活时，其目标和下一帧读回与连续运行一致。耗时和大小对比使用相同卡、显存和驱动。 |
| S4 · 原生加速 | NV40 在已提交 draw 与未消费 FIFO/fence 之间保存。virtio-gpu 分测 virgl、hostmem/blob、Venus/gfxstream 的在途请求。VMware 对 3D surface 与 guest-backed 资源做保存后继续绘制。 | 在真实 WebGPU 路径核对保存时画面、下一帧和资源读回。保存动作不得推进未来的帧，恢复后待处理 fence/应答各交付一次，代理历史回放数为零。分别覆盖主线程和 CPU Worker 的读回边界。[NV40 排队绘制](../../tests/devices/geforce_6800_render.mjs) · [hostmem 映射](../../tests/devices/virtio_gpu_hostmem.js) · [Venus 等待请求](../../tests/devices/virtio_gpu_venus.js) · [VMware 3D](../../tests/devices/vmware_svga_3d.js) |
| S5 · 兼容与发布 | 用旧版留下的 Bochs、NV40 原生 CPU 2D、virtio-gpu/VMware 2D 夹具做无 WebGPU 同卡读档。分别测 WebGPU API 缺失和申请不到 adapter，覆盖站点公共代理选项与关闭代理两种启动方式。另用有 WebGPU 的宿主读 NV40 原生 3D 设备档；NV40 搭配旧代理 journal 单列拒绝用例。 | 2D 旧档的首帧、输入、离屏显存和下一次绘制正确，复存后仍可冷读。原生 3D 正例继续绘制，旧 journal 负例触发的历史 Draw/Present/DMA 均为 0。保留跨卡、错误 level 和宿主缺少必需 3D 能力的负例。按卡和代理模式报告交付大小及冷读中位数/P95。 |

S5 另对移动 GLES 做两组冷读。关闭 WebGPU，读取原本只用 framebuffer 的 iPhone 档和 ranchu guest 档，确认画面与下一次输入响应。开启 WebGPU，分别读取 iPhone GLES 和 ranchu host 的已有资源快照，检查首帧、使用已保存纹理的下一帧和未消费的管道回复。用同一份 host 档关闭 WebGPU 再读，应在更改机器状态前报告所需能力。GPU 读回失败、已知未保存的附件单独记录。[GLES 快照回归](../../tests/gles/snapshot.mjs)

优先扩展现成的 [API 状态测试](../../tests/api/state.js)、[流式状态测试](../../tests/smp/state_stream.mjs)、[磁盘写缓存测试](../../tests/devices/disk_write_cache.js)、[镜像覆盖层测试](../../tests/image/disk_image.mjs)、[GL/D3D/DDraw 混合恢复页面](../../tests/glbridge/graphics_checkpoint_browser_test.html) 和 [XP 多 owner 用例](../../tests/glbridge/d3d_multi_owner_xp.mjs)。混合页面分别断言旧 journal 明确拒绝且现有 VM 仍可用，新格式零回放且像素、输入和继续执行与参考一致。

### 8.2 `save` 分支首轮记录（2026-12-01）

- S0 发布档用 `node tools/state_bin_size.mjs ../retro-gaming-site/{windows98,windowsxp}/states/*.bin.zst` 流式复测。32 份总计，3 份为表中的 `VGS2` v3，29 份代理载荷为 0 B。逐份 JSON 含原文件 SHA-256、整机字节、RAM、IDE 盘载荷、基础显卡 VRAM 和代理段。 [测量工具](../../tools/state_bin_size.mjs)
- S1 在现有整机格式中省略空的代理宿主槽。CPU 侧报告逻辑 owner 数，virtqueue 重置保留 owner。图形桥等待已提交的批次与释放，核对 D3D 会话、GL 上下文、待交付读回和显示面。最后一个 owner 释放后，清理不再需要的 journal。空档恢复在原 GPU 上撤下旧代理层，基础显卡继续显示桌面。活跃 D3D/DDraw 仍使用现有保存格式，资源快照迁移列入 S4。 [图形桥](../../src/browser/glbridge/v86_network_bridge.js)
- 实机测试使用 Chrome 158.0.8127.88、Apple M1 Pro WebGPU、CPU Worker、i440FX/IDE、关闭 ACPI、2048 MiB RAM 配置和 6800 GT 256 MiB VRAM。系统盘为 `retro-gaming-site/windowsxp/windowsxp_multidisk_C_4G.img`，游戏盘为 `retro-gaming-site/game/gtasa.img`，写入临时覆盖层。XP 重启后读取到驱动版本 `6.14.11.7516`。从 `driver.iso` 复制 `d3d9.dll` 到 `D:\GTA San Andreas\`，启动镜像已有的 `v86gl` 服务。GTA SA 的 D3D 代理输出为 800×600。
- 驱动安装前，基线 XP 桌面代理段为 2,416 B，开发版为 0 B。开发版从新 VM 冷恢复后，开始菜单响应键盘输入，代理批次、Draw、Present、纹理上传和读回请求均为 0。两次独立冷启动的 RAM 和磁盘内容有差异，整机体积和耗时先记为单次观测。
- 自动回归覆盖无 WebGPU 空档、队列复位后仍存活的 owner、相同句柄的多个 owner、隐藏的代理层、释放与保存相邻、十轮重开与退出，以及冷实例和同实例恢复的零代理回放。315 个 GL bridge 回归脚本及 Chrome 混合 GL/D3D9/DDraw 像素回归通过。 [图形快照测试](../../tests/glbridge/graphics_checkpoint_test.js) · [逻辑 owner 测试](../../tests/glbridge/virtio_v86gl_owners_test.js)

以下是 GTA SA 单次运行测量。两组从同一份 175.16 安装后桌面状态起步，在 Jefferson 巷子保存，Alt+Tab 到桌面再次保存，从 `Quit Game → Yes` 退出后保存。表中的整机体积为未套外层 zstd 的字节数。两轮的客体时钟、帧数与写入量有差异。

| 保存点 | 基线整机字节 | 基线代理字节 | 优化版整机字节 | 优化版代理字节 | 优化版保存前 owner / journal 条数 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Jefferson 巷子 | 1,044,726,520 | 121,944,888 | 1,028,238,848 | 111,732,064 | 1 / 2,770 |
| Alt+Tab 后的 XP 桌面 | 1,042,405,560 | 122,247,016 | 1,028,593,828 | 112,333,088 | 1 / 2,779 |
| 从菜单退出后的 XP 桌面 | 1,106,952,396 | 263,065,728 | 841,123,196 | 0 | 0 / 0 |

切回后优化版能用方向键移动角色。基线和优化版的 800×600 游戏画面在切回后均出现了 640×480 裁切，画面尺寸回归仍需单独验收。输入与代理存活结论来自本轮实机操作，活跃档的首帧和下一帧恢复列入 S4。

退出档在新 VM 恢复后显示 XP 桌面，Win+R 能打开命令提示符并执行命令。重新启动 GTA SA，等代理产生 37 次 Present 后，在同一实例恢复退出档。原图形执行器继续使用，代理层全部撤下，两次恢复的代理批次、Draw、Present、纹理上传和读回请求均为 0。同实例恢复另外核对了历史命令执行计数为 0。退出档经文件分析确认 v8 格式和 0 B 代理载荷。测试前后，XP 盘、GTA SA 盘和 `driver.iso` 的 SHA-256 一致。

### 8.3 S2 RAM、显存与 v11 容器

- 两个保存 API 共用 v11。普通 RAM、扩展 RAM 和可分页的基础显存保留 4 KiB 非零页位图。每个记录最多 1 MiB，带逻辑偏移、长度、codec 和原文 CRC-32。只有压缩后更小的块才写 Zstandard 帧。`CMIT` 尾记录校验前面的记录头、记录数和总长。读端继续接收 v6、v7、v8、v9，旧站点的外层 zstd 档仍可加载。v11 在写入客体 RAM 前校验整档及机器、设备和磁盘状态。恢复使用可随机读取的 File/Blob 或字节源，单向来源需要先写入临时存储。第二遍读取 RAM 时遇到 I/O 错误，VM 保持停止。[实现](../../src/state.js) · [流式回归](../../tests/smp/state_stream.mjs)
- 同一份退出档从 v8 载入后，在 CPU 停止时重存为 v11。整机 `.bin` 从 841,123,196 B 降到 296,626,379 B，减少 64.73%。两档分别套 `zstd -1` 后为 189,008,139 B 和 189,017,424 B。磁盘数据仍走原有载荷，共 199,691,184 B。活跃代理 journal 仍使用 S1 的格式，磁盘 extent 和活动图形资源分别在 S3、S4 处理。

| XP + GTA SA 保存点 | 非零 RAM（B） | RAM 编码后（B） | 256 MiB VRAM 编码后（B） | 代理（B） | v11 整机（B） | RAM 解码（ms） |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 从菜单退出后的 XP 桌面 | 371,724,288 | 93,491,430 | 2,153,455 | 0 | 296,626,379 | 240 |
| Jefferson 巷子 | 461,615,104 | 141,795,216 | 1,635,160 | 329,042,136 | 673,670,218 | 378 |
| Alt+Tab 后的 XP 桌面 | 458,645,504 | 140,644,372 | 2,370,262 | 329,624,296 | 673,831,175 | 319 |

RAM 解码耗时是用 Node 对实际样本的全部 RAM 记录做一次离线解码，未计客体写入。Chrome CPU Worker 的退出档保存耗时 1.34 s，已创建新 VM 后用 Blob 冷恢复耗时 1.94 s。恢复到 XP 桌面时代理 owner、journal、Draw 和 Present 均为 0，重新启动 GTA SA 后实际进入游戏并继续绘制。两份活跃档是另一轮运行的两个保存点，各保留一个 owner，档中 journal 分别有 5,096 和 5,105 条记录。活跃样本只测了保存和大小。另用 Chrome 的 GL/D3D9/DDraw 混合页面验证原有活动档在 v11 容器中的冷、热恢复。上述耗时为单次功能测量，发布阶段另采多轮数据。

在三份样本上用 Node 复测同样分块，级别 3 比级别 1 多节省约 7.6–10.7 MB RAM 编码字节，每次压缩多花 205–285 ms。S2 采用级别 1。窗口内用指纹找候选并逐字节确认后的去重估算仅多节省 0.15–0.29 MB，测量本身增加 185–231 ms，因此暂缓加入页引用编码。自动回归覆盖零页、重复页、不可压缩页、扩展高地址、离屏显存、读写背压和取消、截断及校验错误，以及 2,164,338,948 B 的流式写出。Bochs、NV40、virtio-gpu、VMware SVGA 设备用例及 ARM64 扩展 RAM 均通过。

Chrome CPU Worker 回归从 `initial_state: { buffer: File }` 冷启动并校验 RAM，也覆盖了主线程和 Worker 互读。站点 Windows 98《帝国时代 II》的 v6 发布原档在 Node 无 WebGPU 配置下成功运行，重存为 v11 后再加载也继续运行。[Worker 测试](../../tests/glbridge/cpu_worker_browser_test.html) · [站点存档测试](../../tests/api/site_states.mjs)

### 8.4 S3 磁盘增量

v11 记录流增加磁盘子格式 v1，保存盘位、容量、块粒度和可核对的基础镜像身份。异步 RAW 和容器镜像将覆盖层中相邻的 256 B 块合并成 extent。每条二进制索引占 24 B，清零 extent 无数据载荷，其余数据按最多 1 MiB 的记录选用 raw 或 Zstandard。同步 RAW 保存分块压缩的完整磁盘。持久写回盘继续保存已有身份和 generation 引用。读端保留 v6、v7、v8、v9 及 S2 v11 磁盘载荷的读取路径。[磁盘编码](../../src/disk_snapshot.js) · [体积分析工具](../../tools/state_bin_size.mjs)

本地 RAW 使用文件身份和代次，File 使用内容 SHA-256，HTTP Range 使用源 URL 和强 ETag。容器同时核对格式身份、父链以及能识别的底层文件。能够读取且确认稳定的基础块用于省略相同内容，读取失败则保留覆盖层字节。缺少强 ETag 的 HTTP RAW 和没有统一版本的分片 RAW 保留全部覆盖块，只能核对容量与块粒度。恢复时先校验设备、盘身份、extent 范围和记录校验和，再替换内存中的覆盖层。旧 S2 读端遇到新磁盘记录会拒绝读档。

复用 S2 的 Chrome CPU Worker、2048 MiB RAM、6800 GT 256 MiB、XP 175.16 驱动和 D3D9 代理。三个 S2 保存点分别在停止状态重存，再用新实例冷恢复。大小单位为字节。磁盘大小列为 HDA 与 HDB 的编码载荷及索引，记录头计入整机大小。

| 保存点 | S2 整机 | S3 整机 | S2 两盘 | S3 两盘 | S2 → S3 冷恢复（s） |
| --- | ---: | ---: | ---: | ---: | ---: |
| 退出 GTA SA 后的 XP 桌面 | 296,626,379 | 186,934,366 | 199,691,184 | 89,718,446 | 2.37 → 1.98 |
| Jefferson 巷子 | 673,670,218 | 563,813,376 | 199,881,792 | 89,744,426 | 41.92 → 39.88 |
| Alt+Tab 后的 XP 桌面 | 673,831,175 | 563,974,340 | 199,881,792 | 89,744,426 | 41.49 → 42.79 |

退出档的原始 `.bin` 减少 36.98%，两盘载荷减少 55.07%。同用 `zstd -1` 后，退出档从 189,017,424 B 降到 184,953,426 B。逐块对比三组 S2 覆盖层、S3 extent 及实际基础盘，清零、数据写入和被省略的块全部一致。XP 盘、游戏盘和 `driver.iso` 的 SHA-256 与 S2 一致。用 Blob 测得的恢复耗时各为一次，计时从新 VM 创建后开始。退出档的代理回放为零，桌面接受键盘输入并执行 `ver`。两个活动档仍重放原有图形 journal。Alt+Tab 档先显示 XP 桌面，在窗口切换器中选回 GTA SA 后可以从暂停菜单继续，Jefferson 场景接受移动输入并输出新画面。S1 记录的切回后画面裁切仍可复现。

连续写入 1.5 GiB 的 RAW 夹具只生成一个 extent，索引原长为 32 B，写出块均不超过 1 MiB，逐块恢复与原数据一致。回归另覆盖稀疏间隙、重复写、最终扇区、双盘、显式清零、原值省略、旧写覆盖格式、同步全盘恢复、损坏和同路径基础盘变更后的拒绝。QCOW2 与 virtio-blk 回归覆盖高地址、解码故障和覆盖层预算，持久写回回归覆盖旧 generation 的拒绝。[磁盘增量回归](../../tests/devices/disk_snapshot_extents.mjs) · [大磁盘流](../../tests/devices/disk_write_cache.js)

### 8.5 S4 活动图形资源快照

v11 中的 `v86gl-resources` v1 存活动 GL 和 D9WG 对象图、GPU 内容以及最后呈现的图层。D3D8、D3D9 和 DirectDraw 共用 D9WG 执行器的存取路径，保留各 owner、session、设备和句柄。顶点及索引缓冲使用现有 CPU 副本，纹理、渲染目标、光标、深度模板和多重采样使用 GPU 读回。前缓冲、未呈现的背缓冲分别恢复，未结束的遮挡查询保留已累计值，之后的结束请求只回写一次。数据分块进入 v11，CPU Worker 通过 Blob 传递块。资源及其引用在安装前检查并暂存，正常运行默认关闭命令日志，`recordGraphicsJournal` 仅用于显式调试抓取。[D9WG 快照](../../src/browser/glbridge/d3d9-webgpu/d9wg_snapshot.js) · [预检](../../src/browser/glbridge/graphics_checkpoint_format.js)

同一套 XP、Chrome CPU Worker、2048 MiB RAM、6800 GT 175.16 驱动和 D3D9 代理。S4 从 S3 桌面退出档启动已安装的 GTA SA，重新进入同一场景。S3、S4 的客体保存点、时钟和帧数有差异。冷恢复计时从新 VM 创建后开始，均为单次功能测量。

| 场景 | S3 整机（B） | S4 整机（B） | S3 代理载荷（B） | S4 代理编码后（B） | S3 → S4 冷恢复（s） |
| --- | ---: | ---: | ---: | ---: | ---: |
| Jefferson 巷子 | 563,813,376 | 257,971,785 | 329,042,136 | 18,129,200 | 39.88 → 4.08 |
| Alt+Tab 后的 XP 桌面 | 563,974,340 | 262,974,582 | 329,624,296 | 18,113,582 | 42.79 → 4.27 |

对同一份 S4 游戏内档另做十次冷恢复，每次新建 VM，再从同一份已读取的 Blob 恢复。中位耗时 4.36 s，范围 4.25–4.68 s，十次的历史 Draw 和 Present 均为零。

游戏内样本保存时有 3,947 个宿主资源。热恢复耗时 4.64 s，历史 Draw、Present 的增量均为零。冷恢复也为零，随后正常生成新的游戏帧。热、冷恢复首帧的共同可见 640×480 区域与保存前逐像素一致。切换窗口时仍可复现先前记录的画面裁切及画布尺寸变化。Alt+Tab 档通过 `initial_state` 冷启动时，CPU 停止状态下可看到 XP 桌面，游戏仍在任务栏。切回 GTA SA 后可以继续操控角色，随后通过菜单正常退出，复存的 234,581,327 B 桌面档代理载荷为 0 B。新构建拒绝实际 S3 游戏内活动日志档，已运行的 XP 和 3,947 个游戏资源保留。游戏内 `.bin` 再套 `zstd -1` 后，S3 和 S4 分别为 552,946,081 B 和 255,484,568 B。

Chrome 回归覆盖前后缓冲像素、首次新绘制、活动遮挡查询、第二窗口的恢复与后续 Present、DirectDraw 新 Blt、GL 联接程序及纹理读回、深度模板与各 MSAA 样本、CPU Worker 冷启动。真实 XP D3D8 命令夹具在第 10 次读回后保存并恢复资源，后续像素与参考一致，累计验证 20 张图的 1,280 个像素。固定内容在 60、600、3,600 次 Present 后的三份代理归档均为 582,584 B。该夹具按帧数测量，1、10、60 分钟的定时测量和 20 次 P95 仍待采样。315 个 GL bridge 脚本通过，另复测 NV40 排队绘制和 ARM64 扩展 RAM。[混合图形回归](../../tests/glbridge/graphics_checkpoint_browser_test.html) · [D3D8 夹具](../../tests/glbridge/d3d8_backend_snapshot_replay_browser_test.html)
