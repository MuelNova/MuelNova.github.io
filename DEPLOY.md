# 部署到 Cloudflare

Vite 生成 `dist/`，Cloudflare Workers Static Assets 提供页面和下载文件。Worker 还负责在首页按客户端类型返回网页或文本简历。

## 构建和发布

使用支持 WebAssembly JSPI 的 Node 26、npm 和 Python 3，从仓库根目录运行以下命令。首次准备 Pwndbg 时需要取得官方 Linux ARM64 portable 包及其校验信息。

```sh
npm ci
npm run build:release
cd worker
npx wrangler deploy
```

Unkernel 使用锁文件中的固定版本。`npm ci` 完成时、启动开发服务器前和构建前都会准备 Linux 资源，缺包或缺少内核文件会使相应步骤失败。首次普通访问直接显示静态首页，控制台按需启动这个标签页的 Linux 和 `/var/www/zm.md`，需要浏览器支持 JSPI。Vite 在生产构建开始时校验 Pwndbg 运行时，缺失时从锁定的官方版本生成。构建结束前还会校验 `dist/lab/gdb-runtime/` 中的清单和引用的资源。`build:release` 先构建站点，再运行串行的 `test:linux:required`。发布检查会在 Linux 中运行随站点分发的 `public/lab/zm.md`，核对首次绘制的 24 次分段更新和重绘前后的两帧。它也会测试首页 Pwndbg、`/debug` 和 `/remix` 的客体功能。

### Workers Builds

从仓库根目录构建。Build command 填 `npm run build:release`，Deploy command 填 `npx wrangler deploy --config worker/wrangler.toml`。根目录的 `.node-version` 声明构建和 Linux 测试使用的 Node 版本。单独运行 `npm run build` 也会准备发布所需的 Pwndbg 文件。

仅在受信任的生产分支构建中，把原密钥（64 个十六进制字符）设为 **Build secret** `ZM_STAR_KEY`。不要用 `VITE_` 前缀、Worker 运行时密钥或把它提供给外部 PR 的构建。设置了 `CI` 时加解密工具不读本地密钥文件。

`npm run build:release` 依次校验加密资源、构建站点、核对 `dist/assets/` 中的 JS 是否包含预期数据且没有明文密钥，再运行 Linux 集成检查。任一步失败均停止发布。没有密钥时，`npm run build` 可复用已有 ELF 做普通预览，不要用它替代生产构建。

保留 npm 的开发依赖。Vite 会根据 `src/data/content.ts` 生成 `cv.txt`、`cv.md` 和 `cv.pdf`，并在构建结束时逐一核对 `dist/` 中的文件。无需提交这三份简历，也不用在 Workers Builds 另装字体或 ReportLab。若要发布自定义 PDF，在构建前将它放到构建机的 `public/cv.pdf`。

部署完成后，请求 `/lab/gdb-runtime/manifest.json` 并检查返回的 JSON。静态资产缺失时 SPA 可能返回 HTTP 200 和首页 HTML。下面的命令会检查实际响应内容。

```sh
curl -fsS https://zm.md/lab/gdb-runtime/manifest.json | python3 -c 'import json, sys; print(json.load(sys.stdin)["indexed"]["index"]["sha256"])'
```

### 新旧运行时的发布

启动首页的 Linux 客体时才使用 `/lab/runtime/` 下的 SDK 和内核，以及 `/lab/zm.md` 与 `/lab/zm.c`。在静态服务器上将 `zm.md` 作为二进制文件原样返回，响应类型为 `application/octet-stream`。`zm.c` 使用 `text/plain`。Cloudflare 的规则在 [public/_headers](./public/_headers)。两份文件需要一起更新，以确保 GDB 的源码行与指令匹配。

网页在首次准备 Pwndbg 时读取 `/lab/gdb-runtime/manifest.json`。当前 v1 清单带有 `indexed` 字段，指向压缩索引。网页使用与前端构建指纹匹配的 `startup.packs`，按清单下载和校验压缩的数据页。访客通过只读的 `/opt/pwndbg` 挂载读取文件，宿主按需解压。调试命令首次访问启动页之外的数据时，网页从原始索引块读取。清单每次重新验证，`indexed/` 下按内容寻址的文件可长期缓存。发布时一起提供清单和它引用的全部文件。

旧的 v1 清单没有 `indexed` 字段，网页仍可下载和校验它列出的 `part-*.bin`，再在访客内解包。已有旧版 `public/lab/gdb-runtime/manifest.json` 和匹配的 `root.tar.gz` 时，可以直接运行以下命令生成索引和块，无需重新下载上游包。

```sh
python3 experiments/gdb-runtime/index_runtime.py
```

完整的 `root.tar.gz` 留在本地供兼容测试使用，Vite 会从发布目录去掉这个大文件。需要单文件离线演示时，`npm run preview:home` 生成 `dist/home-live.html`。离线导出仍包含所有压缩块和内核，按需解码缩小的是启动时处理的数据量，分发文件本身仍然很大。

### 单独测量调试器

```sh
ZM_PWNDBG_METRICS=/tmp/zm-pwndbg-indexed.json npm run test:pwndbg
# 以单独的 Node worker 核对跨线程的文件挂载和调试操作
ZM_PWNDBG_WORKER=1 ZM_PWNDBG_METRICS=/tmp/zm-pwndbg-worker.json npm run test:pwndbg
# 上一个进程结束后，可用旧归档路径做对照
ZM_PWNDBG_RUNTIME=overlay ZM_PWNDBG_METRICS=/tmp/zm-pwndbg-overlay.json npm run test:pwndbg
```

新版集成测试按顺序记录以下阶段。普通首页首帧单列，首次附加以已经在运行的首页为起点。指标定义见 [home-gdb-live.test.mjs](./tests/home-gdb-live.test.mjs)。

| 指标 | 覆盖范围 |
| --- | --- |
| `daemonFirstFrameMs` | 启动一个 Linux 和常驻 `zm.md`，收到首次完整发布。这个阶段应有零次 GDB 启动和零次 Pwndbg 资源读取。 |
| `cold.ms` | 从提交调试器命令到插件通过检查、目标暂停并能在 `pwndbg>` 输入命令。 |
| `firstPwndbgCommand.requestToOutputMs` | 从首次提交 `context regs` 到已加载的 Pwndbg 返回真实寄存器。 |
| `reattachMs` | 执行真实分离后，用同一个 GDB 进程在同一 Linux 中重新附加到原目标。对比 GDB 启动次数和两个进程的 PID。 |
| `warm.ms`、`warmPausedMs` | 已附加时，在运行中及断点处分别请求 `-S`。每次复用当前 Linux 和 GDB，创建一个新目标并停在入口。 |
| `stepInstructionMs` | 从目标入口执行第一条 AArch64 指令，等待 GDB 确认新的程序计数器。 |

这些命令读取本地文件。传输计数是从文件读取的压缩字节，重复读取会重复计入。浏览器网络流量、宿主进程内存、CPU 占用和机器温度应在目标设备分别记录。请等前一条命令结束再启动下一条。只验普通首页时可单独运行 `node experiments/home-gdb-target/check.mjs`，无需加载 Pwndbg。

首次发布可在 Cloudflare Dashboard 的 **Workers → zm-md → Settings → Domains & Routes** 添加自定义域名 `zm.md`。Worker 配置在 [worker/wrangler.toml](./worker/wrangler.toml)。

### 预热和首次提示符

首次访问时，仅阅读和跳转章节不会加载 Linux。鼠标在 **Open Console** 停留 200 ms 或键盘聚焦可提前启动 Linux；直接点击也能启动。仅使用 shell 不触发 Pwndbg 下载。在 **Actions** 中点 `debugger` 或 `debugger -S` 会预填命令，并可预热 Pwndbg。只有提交命令才会附加或重启目标。启动时面板区分文件、初始化和连接阶段，文件达到 100% 不表示已经可输入。

成功进入提示符后，浏览器只记下使用标记，不保存 PID、命令或页面改动。回访时可在可见标签页空闲时启动 Linux 和预热 Pwndbg。省流量模式、粗指针设备、浏览器报告的慢速连接或不超过 4 GiB 内存的设备均跳过推测加载，明确点击和提交仍然可用。单文件离线演示仍直接启动内置 Linux；需要手选归档的启动器不会提前弹出文件选择框。前台启动失败可展开 **Boot log**，并用 **Back to shell** 回到原 shell。

在浏览器 Performance 的 Timings 中查看 `zm:console-open`、`zm:page-live`、`zm:shell-ready`、`zm:debug-request`、`zm:startup:*` 和 `zm:prompt-ready`。预热时页面进程可能早于点击就绪。若停在 **Starting Linux**，先查 `/lab/runtime/unkernel.wasm` 等请求；**Page live. Connecting shell** 表示首页进程已就绪，正在连接终端。这两步还没有清单请求时，不能据此判断 Pwndbg 页包失败。

第一条命令测量从启动到首个提示符的耗时，以及执行调试命令时的额外读取量。后两条使用本地按需文件读取器，分别检查后台预热后的普通附加和入口暂停。

```sh
ZM_PWNDBG_METRICS=/tmp/zm-cold.json npm run test:pwndbg
node experiments/gdb-runtime/check-prewarm.mjs
node experiments/gdb-runtime/check-prewarm.mjs --entry
```

### 启动下载和缓存

普通附加和 `debugger -S` 的首次启动，以及随后执行 `context regs` 和 `info functions draw_title`，共读到 2,298 个 32 KiB 页。打包时再为 GDB 可执行文件的顺序预读加入 7 页。即使 Linux 在慢连接下多读一段，通常也能复用正在下载的包。2,305 页按读取顺序压成 19 个包，最多四路并行。索引和页包共 **24,968,872 字节（23.81 MiB）**，另有约 16 KiB 的清单。

首页客体在索引校验完成后挂载运行时并启动 GDB。每个页包下载和校验完成后即可供客体读取，同时继续下载其余页包。启动页和插件都就绪、目标已暂停时，界面才开放命令输入。缺失或损坏的页包可从原始分块恢复。

在同一台机器上，用本地 HTTP 服务给所有请求共享 2 MiB/s 带宽、每个请求增加 150 ms 延迟。计时从已运行的首页提交普通附加命令开始，终点为真实 Pwndbg 可以接收输入。使用 Node Worker，各测两次空缓存启动。

| 指标 | 1 MiB 启动块 | 32 KiB 页包与并行启动 |
| --- | ---: | ---: |
| 首次可输入 | 30.86–35.68 秒 | 16.65–17.17 秒 |
| 索引和启动数据 | 43.83 MiB | 23.81 MiB |
| 首次 `context regs` | 1.35–1.36 秒，补发 6 个请求 | 0.13–0.14 秒，0 个额外请求 |

**43.83 MiB 是旧版 1 MiB 分块方案的对照值。** 当前发布清单的 23.81 MiB 只统计调试器索引和启动页包，不含 Linux 内核、SDK、站点文件、清单或后续按需读取。如果 `startup` 缺失或指纹与前端不符，而索引仍匹配内置旧版配置，客户端会改走分块路径。

个别页包超时、缺失或校验失败时，只补读覆盖这些页的原始块。面板会按替换后的文件重算总量，变化时标明 **fallback blocks**。这个总量既不固定为 43.83 MiB，也不代表已传输的字节数。慢连接下，如果一个页包等待首字节满 60 秒，期间同批其他页包收到过数据，就再等最多 60 秒；整批无进展时不延长。收到首字节后仍按单个文件连续 60 秒无进展判定超时。

核对当前版本时用新浏览器配置文件，Network 只筛选 `/lab/gdb-runtime/indexed/`，从首次进入调试到提示符就绪，对照 `indexed.index` 和 `startup.packs` 的 SHA-256 文件名与 `size`。当前正常冷启动为 1 个索引和 19 个页包；Cache Storage 命中时网络请求会更少。只看清单、进度条或整个标签页的流量都不能确定实际路径。

在新的客体里复用持久缓存时，只请求了 16,816 字节的清单。文件在 0.28 秒就绪，提示符在 8.99 秒出现。这个测试使用本地缓存适配器，线上首启时间还取决于访客网络和设备。

升级 Pwndbg 后，运行 `node experiments/gdb-runtime/check-prewarm.mjs --write-startup-profile`。该命令启动两个新的客体，记录普通附加和入口暂停以及上述两条命令读到的数据页。提交生成的 `experiments/gdb-runtime/startup-pages.json` 和有变更的 `src/homeboot/gdbStartupProfile.ts`。后者供旧版分块清单使用。构建会生成页包，并把页映射和压缩文件的指纹写入前端。

打开调试器时，面板显示已完成量、总量和百分比。缓存命中的字节也计入完成量。下载期间有足够样本后显示预计剩余时间。数据就绪后面板会显示 GDB 启动、Pwndbg 初始化和附加阶段。首次只浏览首页不会下载调试包，省流量模式会等待用户执行调试器命令。

浏览器的 Cache Storage 按运行时索引版本保存校验过的压缩文件。同版本刷新后会重新检查清单，并从本地缓存恢复已保存的数据。缓存不可用时仍可完成下载。本次会话会一直保留压缩的启动页。后续按需读取的块使用有大小上限的内存缓存。

## 发布检查

```sh
curl -fsS https://zm.md/                        # ANSI 文本简历
curl -fsS https://zm.md/cv.md                   # Markdown 简历
curl -fsSL https://zm.md/pdf -o /tmp/zm-cv.pdf
curl -fsS -A 'Mozilla/5.0' https://zm.md/debug  # 可直接访问 SPA 路由
curl -fsS https://zm.md/lab/runtime/state.json
curl -fsS https://zm.md/lab/zm.md -o /tmp/zm-site.elf
file /tmp/zm-site.elf                           # ELF 64-bit / AArch64
curl -fsSI https://zm.md/lab/zm.c              # 源码以纯文本返回
curl -fsS https://zm.md/lab/gdb-runtime/manifest.json
```

正式版本应返回 `"available":true` 以及 unkernel 版本。`state.json` 只确认运行时资源已经打包。接着在目标浏览器中检查以下行为。

| 操作 | 预期结果 |
| --- | --- |
| 使用没有调试记录的浏览器首次打开首页，只浏览正文 | `[data-site-source="static"]`，没有 PID；不触碰控制台时没有 `/lab/` 请求。 |
| 点 **Open Console** | 页面进入 `[data-site-source="frame"]`，记录 `data-site-pid`。BusyBox shell 的 `pwd` 应输出 `/root`。`ls /var/www` 可以看到 `zm.md` 及源码 `zm.c`。仅使用 shell 不请求调试包。 |
| 在 shell 执行 `debugger`，也可从 **Actions** 预填后执行 | 调试器显示剩余启动阶段。**Stopped** 时首个输入提示符应为 `pwndbg>`，可在 **Diagnostics** 查看启动日志。`info inferiors` 的 PID 与刚才一致。附加发生在进程当前的位置，通常正在等 FIFO。 |
| 暂停后输入 `set var page.title = "Nova"` | GDB 读回真实内存。大标题随之更新，`x/32cb page.title` 可检查字节。**Command guide** 的建议先填入命令行，按 **Enter** 或 **Run** 才执行。 |
| 执行 `break paint_sky` 与 `continue` | GDB 停在 `zm.c`，用 `x/32cb frame->title` 可以看到 `draw_title` 已为本轮绘制复制的标题。此时改标题只会影响下一次标题采样，改 `page.stars` 仍能影响当前这一帧。可用 `context regs` 查看寄存器。 |
| 清除断点并 **Continue**，再 **Pause** | 目标把 33,375 字节写到 `/display/frame` 并睡眠。网页采用最近一次整帧。Pause 能在同一 PID 再次停止，继续后会重新绘制。没有持续轮询绘图的循环。 |
| 设 `break draw_project if index == 6`，然后继续 | 在第一个副项目的真实 C 调用中停下，`p index` 为 6。标题、星空、副标题、主题、CV 还有各自的函数断点，详见[目标程序说明](./experiments/home-gdb-target/README.md)。 |
| 在 GDB 设置 `page.about[0]`、`page.skills[0].items[0]`、`page.github` 和 `page.footer_line` | About、Languages、导航 GitHub 链接及页脚随内存更新。继续后保持在实际发布帧上。项目/联系弹窗与手机版导航也必须处理改过的字段。 |
| 执行 `set var page.css = "#about {background-color: #212a39;}"` | About 区使用新背景，控制台仍保持自身样式。资源 URL、脚本、`@import` 和越出首页内容区的选择器应被过滤。支持的媒体查询仍可在首页内容区生效。 |
| 打开 **Title bytes**，执行 `set var page.title = title_sample`，再执行 `set var page.title[5] = 0` | 第一条命令会填满标题数组。字节面板显示样本的 32 个字节，页面标题继续显示公开帧里的相邻字节，遇到第一个 NUL 即停。第二条命令应使标题只显示 `01234`。两步均不改变星空颜色、星数或其他字段。 |
| 清除断点并继续绘制，点 **Detach to shell**，再执行 `debugger` | 关闭前后同一首页仍可使用，修改过的内容保留。分离时目标可以运行，重新附加应使用同一个 GDB 和相同的目标 PID，期间无 Linux 启动或 Pwndbg 资源重载。**Minimize** 只折叠面板。 |
| 在主 shell 提示符执行 `debugger -S`，或从 Actions 预填后执行 | 替换当前目标进程。检查新 PID、恢复默认的 `page`、清空的断点和真实 `_start`。入口可以没有源码行，`si` 能推进一条机器指令。入口时首页内容区应为空，控制台仍可使用。随后每次有真实绘制块到达才挂载对应内容，项目逐项显示。 |
| 刷新或离开首页 | 本标签页上的访客机与进程释放。新的页面访问独立启动。其他客户端访问 Worker 的 CV、PDF 和项目仓库不受调试写入影响。 |
| 直接打开旧入口 `/debug` | 自动加载 unkernel 与两个 ELF。收到进程暂停消息后显示 `write` 前的状态。在线页面不会请求 `nova-trace.json`。 |
| 点击 **Step** | `pc` 前进一条指令，`x0` 显示写入数量，标准输出显示 154 字节的名片。 |
| 在指令地址上设断点，从入口重来，再点 **Continue** | 会话停在下一个已设断点。没有后续断点时运行至退出。 |
| 在缺少 JSPI 或运行时加载失败时打开首页并尝试调试 | 默认首页仍可阅读。调试器显示错误原因，排除问题后可重试。不会显示录制的进程状态。 |
| 打开离线调试文件 | 可执行同一套回放操作，不要求联网或启动访客机。生成命令为 `npm run preview:debug`，文件为 `dist/debug-preview.html`。 |

调试界面针对随站提供的 `./nova`。旧入口 `/debug` 独立于首页的 Pwndbg。需要重新采集回放、复核 ELF 或维护访客程序时，参见[录制说明](./experiments/debug-recording/README.md)和[运行时说明](./experiments/runtime/README.md)。

## 路由与保留功能

| 请求 | 响应或入口 |
| --- | --- |
| `/` | 浏览器收到主页。curl、wget、HTTPie 等命令行客户端，或只接受纯文本的请求，收到 ANSI 简历。 |
| `/cv`、`/cv.txt`、`/cv.md` | 分别返回纯文本或 Markdown 简历。 |
| `/pdf` | 302 重定向到 `/cv.pdf`。 |
| `/debug` | 旧版独立 ELF 调试器。 |
| `/lab#elf`、`/lab#meteor` | 兼容旧链接的 ELF 检查器与流星实验。 |
| `/remix` | 次要入口。访问者可在 CV 区打开页面编辑器，编辑自己的副本并分享。 |

`/remix` 的预设和文件编辑无需 Linux。Linux 页签仅在真实访客 shell 启动成功后出现命令输入框。编辑器不会写回仓库或 Worker，分享片段包含有限的编辑历史，包括被改过的旧文字。编辑器的离线检查可以运行 `npm run preview:remix` 后打开 `dist/remix-preview.html`。

## 日常维护

资料编辑入口和生成命令见 [更新主页和简历](./README.md#更新主页和简历)。部署时一起发布生成的简历、`public/lab/zm.md` 和 `public/lab/zm.c`。在同一 Clang 版本下可用 `python3 experiments/home-gdb-target/build.py --check` 核对 ELF。

`experiments/nova` 存放 ELF 名片源码。修改二进制后，需要同步录制和验证配套的指令记录。
