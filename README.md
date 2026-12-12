# zm.md

MuelNova 的个人主页。浏览器里可以看星图、项目和简历，也可以用真实的 GDB/Pwndbg 给首页下断点。在终端运行 `curl zm.md` 可以直接读 ANSI 文本简历。

## 更新主页和简历

日常资料在 [src/data/content.ts](./src/data/content.ts)。同一份数据用于浏览器首页、`curl zm.md`、Markdown 简历和 Linux 客体中的默认页面。

| 想更新的内容 | 编辑哪一项 |
| --- | --- |
| 当前公司、职位和方向 | `work`，用于首页、About、工作经历、身份星和简历 |
| 以前的实习和学历 | `internship`、`experience` 和 `education`，供履历和简历共用 |
| 署名、联系地址、About 自述 | `profile`、`socials`、`about.paragraphs` |
| 项目 | `projects` 或 `sideProjects`。简历默认复用 `desc`，需要短版时填 `cvDesc`，星图卡片使用 `skyDesc` |
| 技能、兴趣、简历专用文案 | `skills`、`interests`、`cv` |

`npm run dev` 和 `npm run build` 都会生成 `public/cv.txt`、`public/cv.md` 和 `public/cv.pdf`。只想更新内容可以运行 `npm run content:sync`。这三个文件由 Git 忽略，Cloudflare 构建时会从源码生成。打印版用 PDFKit 排成一页 A4，所需的中日文字体随 npm 依赖安装。

用自己的文件替换 `public/cv.pdf` 后，本地同步会保留它，移走它就会恢复自动排版。自定义 PDF 只会出现在这台机器构建的 `dist/` 里，远端构建看不到它。

首页的 Linux 程序内嵌两份文本简历。同步后，若 `public/lab/zm.c`、`public/lab/zm.md` 和 `experiments/home-gdb-target/build-state.json` 有变化，把它们和源码一起提交。这样其他机器可以直接复用匹配的 ELF。重新编译需要带 AArch64 后端的 Clang。

## 用 Pwndbg 改首页，再截张图

1. 打开首页。首次访问只浏览作品、简历时不加载 Linux 或调试包。支持 WebAssembly JSPI 的浏览器可以按需启动独立的 Linux 和首页进程 `/var/www/zm.md`。
2. 点 **Open Console** 打开 BusyBox shell。`pwd` 显示 `/root`，`ls /var/www` 可以看到 `zm.md` 和 `zm.c`。Shell 的 **Actions** 默认展开。点 `debugger` 预填命令，按回车附加到当前首页。加载时首页进程继续运行。
3. 等 **Stopped** 后输入 `set var page.title = "Nova"`，按回车。首页大标题和浏览器标签标题都会显示从暂停的进程里读回的名字。**Actions → Command guide** 提供可修改的命令示例，选中后按 **Enter** 或 **Run** 执行。
4. 点 **Continue**，让进程将改动发布为新的一帧。点 **Detach to shell** 返回原来的 shell，随后点控制台右上角的 **×**，即可截取没有面板的首页。修改过的标题和首页 PID 都会保留。

出现首个 `pwndbg>` 时，目标已暂停，可直接执行 `context regs` 或 `telescope &page 2`。插件加载失败时，控制台显示错误和启动日志，可直接返回原 shell。

**Minimize** 折叠面板并保留当前模式、命令草稿和调试附加关系。**Detach to shell** 让 GDB 真正与首页进程分离，GDB 和 shell 都留在同一个标签页。在 shell 再次执行 `debugger` 可以复用同一个 GDB，重新附加到同一 PID。刷新、关闭标签页或离开首页会释放访客机。

调试器和 shell 共用一个控制台窗口。桌面右侧的 **Actions** 可查看建议命令、源码和寄存器，在窄屏上以抽屉展开。焦点在调试窗口而不在输入框时，可按 **3** 将 `break draw_cv` 填入提示符，再按回车设断点。桌面可以拖标题栏移动窗口，拖边缘或角落调整大小，双击拖动手柄恢复默认布局。**Enter full screen** 可放大控制台，按 **Esc** 退出全屏。手机保留底部面板。

在 Shell 或 GDB 里输入几个字符，按 **Tab** 补全。有多个候选时，再按 **Tab** 轮换，**Esc** 收起。空输入框或 **Shift+Tab** 仍可切换焦点。

GDB 停稳后，输入框里的 `↵ si` 表示再按一次 **Enter** 就能继续单步。`x/4bx &page` 后按回车看接下来的 4 个字节，`list` 向下翻页，`list -` 向上翻。按 **↑** 仍能找回原命令。修改变量、增删断点、命令报错或重新附加后，空回车不执行任何命令。启动细节在 **Diagnostics** 里。

| 想做什么 | 入口与结果 |
| --- | --- |
| 检查已经打开的首页 | 在 shell 输入 `debugger`，附加到当前 Linux 进程。用 `info inferiors` 核对 PID。 |
| 等待绘制途中某个函数 | 例如执行 `break draw_cv`，再点 **Continue**。下一次绘制会停在读取 CV 的 C 函数，**Inspect** 显示当前位置。 |
| 运行中再次修改 | 点 **Pause**。同一进程收到 FIFO 事件后在 `pause_page` 发出真实的 SIGTRAP。已设的断点也可能先让它停下。 |
| 从第一条机器指令重新开始 | 在 shell 输入 `debugger -S` 并执行，或在调试器中选 **Actions → Session → Restart at entry** 后按回车，会替换当前首页进程，得到新 PID、默认数据和清空的断点。临时断点把 GDB 停在 ELF 的 `_start`，此处可能没有 C 源码行。 |
| 留着刚改好的页面 | **Detach to shell** 会从目标分离。再次附加会回到同一 PID。离开或刷新页面会释放该标签页的访客机。 |

要看见绘制的先后顺序，可以在 `_start` 设置 `tbreak paint_sky` 和 `tbreak draw_about`，然后分别 `continue`。第一次停住时只有标题，第二次停住时项目已绘制，About 还没有出现。没有断点时进程会正常画完整页。

`-S` 是本网站提供的启动选项。普通 `debugger` 会保留当前进程和执行位置。没有 JSPI 或客体无法启动时，默认首页仍可浏览。显式打开调试器可查看错误。

## 哪些内容来自目标进程

随站的 [zm.md](./public/lab/zm.md) 是 Linux ARM64 ELF，[zm.c](./public/lab/zm.c) 是与其调试符号匹配的源码。每个标签页运行自己的进程。暂停时，GDB 从全局变量 `page` 读取 33,375 个字节。正常运行时，目标把完整帧写入 `/display/frame`。从 `-S` 启动的新进程还通过 `/display/paint` 发布真实的绘制步骤，首页在第一次整帧提交前逐步出现。空闲的目标阻塞在 Linux FIFO 上，等新事件才再次绘制。启动和保留 WebAssembly Linux 本身仍有 CPU 和内存成本，关闭标签页会释放这台访客机。

| 页面内容 | 可设断点的函数 | 可以试的 GDB 命令 |
| --- | --- | --- |
| 整页绘制的起点 | `draw_page` | `break draw_page` |
| 首页大标题 | `draw_title` | `set var page.title = "Nova"` |
| 星空颜色与背景星数 | `paint_sky` | `set var page.stars = 3` |
| 副标题和署名 | `draw_hero` | `set var page.tagline = "Rendered by zm.md"` |
| 背景、文字、强调色 | `draw_theme` | `set var page.accent = {17, 170, 204}` |
| CV 标题、文本与 Markdown | `draw_cv` | `set var page.cv_title = "Field notes"` |
| 6 个主项目与 6 个副项目 | `draw_project`，每个项目调用一次 | `break draw_project if index == 6` 停在第一个副项目。用 `p page.projects[index].name` 查看名字。 |
| 星图卡片、天空阶段和布局种子 | `draw_sky` | `set var page.sky_phase = 4` 切到黎明，`set var page.sky_seed = 42` 固定布局。 |
| About 段落和资料卡 | `draw_about` | `set var page.about[0] = "Welcome to my lab."` |
| 经历和兴趣 | `draw_journey` | `set var page.milestones[0].title = "Research"` |
| 技能和编程语言 | `draw_skills` | `set var page.skills[0].items[0] = "Rust"` |
| 联系方式、GitHub、博客、GPG | `draw_contact` | `set var page.github = "https://github.com/octocat"` 改导航的 GitHub 目标。 |
| 导航文字、区块标题、页脚 | `draw_navigation` | `set var page.footer_line = "See you among the stars"` |
| 首页 CSS | `draw_css` | `set var page.css = "#about {background-color: #212a39;}"` 改 About 的背景。 |

用 `debugger -S` 启动时，`_start` 还没有画出任何内容，屏幕只保留控制台。可以先输入 `break draw_project if index == 1` 再 `continue`：这次暂停时首页已经画好标题、星数、署名、主题、CV 和第一个项目，第二个项目还没复制。后面的 About、Skills、菜单和页脚也要等对应函数真的完成才出现。完整帧提交后恢复正常的内存检查和整页更新。

想比较内存里的标题和这一帧实际画出的标题，可以在已经显示完整首页后设 `break paint_sky`，再继续执行。停住时，`x/32cb frame->title` 显示 `draw_title` 为当前帧复制的标题。此时修改 `page.title`，暂停时的内存预览会更新，本轮完整帧仍会发布已复制的标题。清除断点并继续，再点 **Pause** 和 **Continue** 触发下一次绘制，新标题才会进入完整帧。

**标题在哪里结束？** 暂停时，首页使用 GDB 读回的 `page`。运行时，首页使用 ELF 提交的帧。文字从字段起点显示到第一个 `\x00`，最远到公开页面数据的末尾。`set var page.title = title_sample` 会填满标题的 32 个字节。接下来的字节依次属于 `tint`、`stars` 和 `subtitle`。如果 `tint` 是 `4f 4b 00`，标题就会接上 `OK`。再把 `page.title[5]` 设为 0，标题会变为 `01234`。

终端简历的 ELF 容量分别是 4,096 字节（含 ANSI 颜色的文本）和 3,072 字节（Markdown），均包含结尾的零字节。运行 `wc -c public/cv.txt public/cv.md` 可查看实际占用，生成器会检查两个容量。PDF 独立发布。

网页接收目标进程的文本、链接、颜色和 CSS，React 负责把它们画成能点击和操作的界面。`page.css` 能给本页的标签、类和 ID 调整颜色、文字、边距和部分布局。选择器限定在首页内容区，不能改控制台。支持的规则还包括媒体查询、Grid、Flex 和本地 CSS 变量。外部资源、`@import` 和执行脚本都不会生效。只想调整标签页的配色时，可以直接编辑 RGB 字段。项目与资料链接接收 HTTP(S)，联系方式还支持普通 `mailto:` 地址。

这些改动只在当前标签页生效。PDF、静态服务器上的 `/cv.txt` 和 `/cv.md` 以及仓库文件保持原样。字段布局见 [zm.c](./public/lab/zm.c)，绘制与发布顺序见[目标程序说明](./experiments/home-gdb-target/README.md)。


## 本地预览

使用 Node 26、npm 和 Python 3。从仓库根目录运行以下命令，打开 Vite 打印的地址，默认是 `http://localhost:3000/`。

```sh
npm ci
npm run setup:pwndbg
npm run dev
```

`npm ci` 会准备锁定版本的 Unkernel。首次准备 Pwndbg 时，脚本校验官方 Linux ARM64 portable 包、生成压缩块索引并在客体内检查插件，准备期间可能占用较多 CPU。以后日常预览只需 `npm run dev`。本地仅浏览首页或使用 shell 可以跳过 `setup:pwndbg`。生产构建会自动准备和校验调试包，已准备好的文件可以复用。

在线版首次选择调试入口时可预载启动页包（含索引约 23.81 MiB）。仅打开 shell 不会触发这次下载。同版本刷新可以复用缓存，后续命令所需的额外数据按需加载。曾成功进入调试器的浏览器可在可见标签页空闲时预热，不会附加或暂停首页。需要手选归档的离线启动器只在执行调试命令后打开文件选择框。测量方法和回退条件见[部署指南](./DEPLOY.md)。

| 用途 | 命令和产物 |
| --- | --- |
| 完整离线首页 | 准备 Pwndbg 后运行 `npm run preview:home`，直接打开 `dist/home-live.html`。内核和所有压缩块都在这个文件里。 |
| 较小的启动文件 | `npm run preview:pwndbg` 生成 `dist/pwndbg-launcher.html`。本地 Linux ARM64 Pwndbg portable 归档在首次启动调试器时选择。 |
| 重建或核对首页 ELF | `python3 experiments/home-gdb-target/build.py`，用 `--check` 核对源数据和二进制。需要支持 AArch64 的 Clang。 |
| 只测常驻进程 | `node experiments/home-gdb-target/check.mjs`。不加载 GDB，检查两次真实输出以及正常退出。 |
| 测试首页调试器并保存指标 | `ZM_PWNDBG_METRICS=/tmp/zm-pwndbg-indexed.json npm run test:pwndbg` |
| 运行项目测试或构建发布版 | `npm test` 或 `npm run build:release`。真实 Linux 测试串行运行。 |

## 加密资源

`.stars` 文件由[加解密工具](./scripts/starlight.ts)管理。常规构建自动读取，不需要手动解密。

本地按顺序读取环境变量 `ZM_STAR_KEY`、仓库根目录 `.env.local` 中的 `ZM_STAR_KEY`、`~/.config/zm.md/star.key` 中的裸密钥。使用同一个 32 字节密钥（64 个十六进制字符），文件权限设为 `600`。密钥另存密码管理器，别提交或写入 `VITE_*`。换机器时恢复原密钥，不要重新生成。

1. `npm run stars:decrypt` 把数据写入 `.author.local/stars.json`，已有草稿不会被覆盖。该目录不进 Git，Vite 也不会提供其中的文件。
2. 编辑后运行 `npm run stars:encrypt`，只更新有变动的密文，回读校验成功后删除明文草稿。
3. 有原生输入变动时，运行 `npm run content:sync` 同步构建产物。发布前运行 `npm run build:release`，配置见 [DEPLOY.md](./DEPLOY.md#workers-builds)。

## 其他入口

- `/debug` 是独立的 ELF 名片演示。Linux 执行 `./nova`，初始停在输出 154 字节名片的 `write` 之前。点 **Step** 可以观察寄存器和标准输出。该入口没有集成 GDB/Pwndbg。旧入口的离线回放可用 `npm run preview:debug` 生成，见[调试记录说明](./experiments/debug-recording/README.md)。
- `/lab#elf` 和 `/lab#meteor` 分别打开 ELF 检查器和流星实验。
- `/remix` 提供个人副本编辑器，也可以从 CV 区的 **Edit this page** 打开。分享链接包含已应用的编辑记录。

## experiments 目录

浏览器端代码在 `src/`。例如，`src/homeboot/` 启动客体并接收画面，`experiments/home-gdb-target/` 把 C 源码编成浏览器加载的 `public/lab/zm.md`。其余目录按功能存放客体程序、打包工具和离线导出脚本。

| 要维护的功能 | 源码位置 |
| --- | --- |
| 首页 Linux 进程和绘制逻辑 | [home-gdb-target](./experiments/home-gdb-target/README.md) |
| 浏览器 Linux SDK 和内核打包 | [runtime](./experiments/runtime/README.md) |
| Pwndbg 安装包、索引和启动耗时测量 | [gdb-runtime](./experiments/gdb-runtime/) |
| `/debug` 和 `/lab#elf` 的 ELF 名片、实时观察器和离线回放 | [nova](./experiments/nova/) 和 [debug-recording](./experiments/debug-recording/README.md) |
| `/lab#meteor` 的流星程序 | [meteor](./experiments/meteor/README.md) |
| `/remix` 的客体 HTTP 服务 | [card-httpd](./experiments/card-httpd/README.md) |
| 单文件 HTML 导出 | [preview](./experiments/preview/) |
