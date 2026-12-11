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

Unkernel 使用锁文件中的固定版本。`npm ci` 完成时、启动开发服务器前和构建前都会准备 Linux 资源，缺包或缺少内核文件会使相应步骤失败。普通访问先显示静态首页，再在支持 JSPI 的环境中启动标签页自己的 Linux 和 `/var/www/zm.md`。Vite 在生产构建开始时校验 Pwndbg 运行时，缺失时从锁定的官方版本生成。构建结束前还会校验 `dist/lab/gdb-runtime/` 中的清单和引用的资源。`build:release` 先构建站点，再运行串行的 `test:linux:required`。发布检查会在 Linux 中运行随站点分发的 `public/lab/zm.md`，核对首次绘制的 24 次分段更新和重绘前后的两帧。它也会测试首页 Pwndbg、`/debug` 和 `/remix` 的客体功能。

### Workers Builds

仅在受信任的生产分支构建中，把原密钥（64 个十六进制字符）设为 **Build secret** `ZM_STAR_KEY`。不要用 `VITE_` 前缀、Worker 运行时密钥或把它提供给外部 PR 的构建。设置了 `CI` 时加解密工具不读本地密钥文件。

`npm run build:release` 依次校验加密资源、构建站点、核对 `dist/assets/` 中的 JS 是否包含预期数据且没有明文密钥，再运行 Linux 集成检查。任一步失败均停止发布。没有密钥时，`npm run build` 可复用已有 ELF 做普通预览，不要用它替代生产构建。

从仓库根目录构建。Build command 填 `npm run build:release`，Deploy command 填 `npx wrangler deploy --config worker/wrangler.toml`。根目录的 `.node-version` 声明构建和 Linux 测试使用的 Node 版本。单独运行 `npm run build` 也会准备发布所需的 Pwndbg 文件。

部署完成后，请求 `/lab/gdb-runtime/manifest.json` 并检查返回的 JSON。静态资产缺失时 SPA 可能返回 HTTP 200 和首页 HTML。下面的命令会检查实际响应内容。

```sh
curl -fsS https://zm.md/lab/gdb-runtime/manifest.json | python3 -c 'import json, sys; print(json.load(sys.stdin)["indexed"]["index"]["sha256"])'
```

### 新旧运行时的发布

普通首页使用 `/lab/runtime/` 下的 SDK 和内核，以及 `/lab/zm.md` 与 `/lab/zm.c`。在静态服务器上将 `zm.md` 作为二进制文件原样返回，响应类型为 `application/octet-stream`。`zm.c` 使用 `text/plain`。Cloudflare 的规则在 [public/_headers](./public/_headers)。两份文件需要一起更新，以确保 GDB 的源码行与指令匹配。

网页在首次准备 Pwndbg 时读取 `/lab/gdb-runtime/manifest.json`。可见标签页打开控制台就会开始准备，首页首帧已经发布且过去成功使用过调试器的浏览器也会在空闲时准备。当前 v1 清单带有 `indexed` 字段，指向压缩索引。启动时把只读运行时挂载到访客的 `/opt/pwndbg`，运行时从启动页包或原始索引块取回数据，校验后按需解压。清单需要重新验证，`indexed/<sha256>.gz.bin` 可按内容哈希长期缓存。发布时应让新清单引用的所有块同时可用。索引或块校验失败时，调试器会报错。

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

在没有调试使用记录的新浏览器中，仅浏览首页不会启动 GDB。打开控制台后，首页首帧一旦就绪，便会在同一 Linux 中启动 GDB 并导入 Pwndbg。期间首页照常绘制，`TracerPid` 保持为 0。只有在前台执行 `debugger` 或 `debugger -S` 才会附加或重启目标。若命令遇上尚未完成的预热，会等待同一个 GDB。首次显示 `pwndbg>` 时插件和目标都已就绪，可以直接执行 `context regs`。

成功停到目标并进入提示符后，网页会在本地记下一个使用标记。以后的访问可在可见标签页首帧后的空闲时段预热。标记不包含 PID、命令或页面改动。若浏览器禁用本地存储，打开控制台仍能触发预热。需要用户选择 portable 归档的离线启动器跳过预热，直到提交调试命令才请求文件。前台启动失败可展开 **Boot log**，并用 **Back to shell** 回到原 shell。

以下是 2026-12-11 在 macOS ARM64、Node 26.5、同一份本地索引包上的三次独立测量。冷启动从已运行的首页提交命令开始计时。后两行分别报告后台工作和完成预热后的前台等待。公网传输与浏览器绘制未计入。

| 路径 | 后台准备 | 提交命令至首个可用提示符 | 首次 `context regs` |
| --- | ---: | ---: | ---: |
| 冷启动 `debugger` | 无 | 8.691 秒 | 111 毫秒 |
| 预热后 `debugger` | 7.179 秒 | 108 毫秒 | 103 毫秒 |
| 预热后 `debugger -S` | 7.334 秒 | 185 毫秒 | 105 毫秒 |

同机另一次普通附加复测，后台准备用了 23.495 秒，准备完成后提交到提示符用了 209 毫秒。如果刚打开控制台就提交命令，剩余的准备时间也会计入等待。

两次预热各读取约 42.5 MiB 压缩数据，首次附加又各读取约 1.3 MiB。普通附加保留原有 PID，`-S` 创建新 PID 并停在 ELF 入口。在各自的测量中，预热和前台命令共用一个 GDB。可分别运行以下命令复测，后两条将 JSON 输出到标准输出。

```sh
ZM_PWNDBG_METRICS=/tmp/zm-cold.json npm run test:pwndbg
node experiments/gdb-runtime/check-prewarm.mjs
node experiments/gdb-runtime/check-prewarm.mjs --entry
```

### 首次启动的下载量

构建时按 GDB 到首个可用 `pwndbg>` 的实际读取范围，从原始文件系统取出 2,228 个 32 KiB 页。按首次使用顺序把它们压缩成 19 个包。首包只有 8 页，加载器最多用四个后台请求预取后续包。前台读可以复用在途请求，也可以立即取尚未排到的数据。普通首页的首帧不依赖这些包。

清单的 `startup.packs` 列出每包的页号和 SHA-256。浏览器用本次构建随 JS 发布的摘要核对页映射，再校验所下载的包。GDB 访问其他位置或某个包下载失败时，继续使用原有的 1 MiB 索引块。旧清单仍可使用上一版的分块预取。开启浏览器省流量模式时只响应实际读取。

刷新后，页面会重新验证清单并启动新的调试会话。同一版本已使用的压缩索引、启动包和普通块保存在该站点的 Cache Storage，读取时复核 SHA-256。面板的 `read` 是本次读取总量，`from browser cache` 是其中由 Cache Storage 提供的部分。浏览器删除站点数据、空间不足或禁用存储时，加载器仍可从 HTTP 缓存或服务器读取。

在 macOS ARM64、Node 26.5 上，从已运行的首页提交 `debugger`，计时到真实目标暂停且 `pwndbg>` 可输入。两个版本各冷启动三次，每个 HTTP 请求延迟 250 ms 再发送响应头，所有请求共享 2 MiB/s 下载带宽。请求数和响应体大小均包含清单、索引和数据文件。

| 版本 | HTTP 请求 | 下载量 | 首次可用提示符（中位数） |
| --- | ---: | ---: | ---: |
| 原有 1 MiB 分块，四路预取 | 136 | 43.83 MiB | 26.45 秒 |
| 32 KiB 启动页打包，四路预取 | 24 | 24.83 MiB | 17.34 秒 |

`npm run setup:pwndbg` 和生产构建都会生成与当前索引匹配的启动包。升级运行时后，在仓库根目录运行以下命令更新页号和旧版分块记录，提交生成的 `experiments/gdb-runtime/startup-pages.json` 与 `src/homeboot/gdbStartupProfile.ts`。压缩包由 CI 重建。

```sh
node experiments/gdb-runtime/check-prewarm.mjs --write-startup-profile
```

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
| 使用没有调试记录的浏览器，在可见标签页首次打开首页 | 可以先读默认首页。开发者工具中查看 `[data-site-source="frame"]` 的 `data-site-pid`，记录 PID。网络面板应出现内核与站点 ELF，普通浏览阶段没有 Pwndbg 清单或压缩块请求。 |
| 点 **Open Console · zm.md** | BusyBox shell 的 `pwd` 应输出 `/root`。`ls /var/www` 应显示页面程序 `zm.md` 及源码 `zm.c`。`test -p /run/zm.md/events` 应成功。后台可以准备调试器，页面 PID 保持不变。 |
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
