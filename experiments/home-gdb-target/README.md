# The zm.md homepage process

[zm.md](../../public/lab/zm.md) is a statically linked AArch64 Linux executable. [zm.c](../../public/lab/zm.c) contains the public drawing and event-loop source shown in the debugger. The guest runs the ELF as `/var/www/zm.md`. Its DWARF 4 line table maps the public functions to `/var/www/zm.c`. Clang also compiles the [frame module](./frame.c) from this repository. Its symbols and line table are available in GDB.

## What the process does

The launcher installs the executable and source in `/var/www`, creates the `/run/zm.md/events` FIFO, and mounts the display device. Its `/display/frame` endpoint accepts one complete 33,375-byte page per open. The inferior clears stale session state under `/run/zm.md`, opens the FIFO read/write, draws the first frame, and sleeps in a blocking one-byte Linux `read`. Keeping that descriptor open allows event writers to connect and disconnect independently. The page has no timer or polling loop. A failed display write or missing FIFO makes the target exit with a nonzero status.

| FIFO byte | Behavior in the target |
| --- | --- |
| `p` | `pause_page` calls Linux `kill(getpid(), SIGTRAP)`. With GDB attached and SIGTRAP set to `stop nopass`, the inferior stops there. Continuing redraws the page and returns to the blocking read. Send this byte only while the debugger is attached. |
| `r` | Draw one complete page and return to the blocking read. |
| `q` | Close the FIFO and exit normally. |

## Breakpoints and publications

`draw_page` has no built-in breakpoint. Each draw calls these visible C functions in order.

| Function | Fields copied into this frame |
| --- | --- |
| `draw_title` | The bytes up to the first NUL, followed by zero padding. If all 32 title bytes are nonzero, the frame carries all 32. |
| `paint_sky` | `page.tint`, `page.stars` |
| `draw_hero` | `page.subtitle`, `page.tagline` |
| `draw_theme` | `page.bg`, `page.ink`, `page.accent` as three unsigned RGB bytes each |
| `draw_cv` | `page.cv_title`, `page.cv_text`, `page.cv_markdown` |
| `draw_project` | One `page.projects[index]` per call, from index 0 to 11 |
| `draw_sky` | Sky label, hint, phase, layout seed, and eight star cards |
| `draw_about`, `draw_journey` | Biography, facts, milestones, interests |
| `draw_skills`, `draw_contact` | Language and tool lists, social links, profile and GitHub URL |
| `draw_navigation`, `draw_css` | Section headings, navigation labels, footer and stylesheet overrides |

On the first draw of each process, a completed draw function also publishes its field bytes to `/display/paint`. Each of the twelve project calls has its own packet. The 24 ordered packets contain a four-byte little-endian stage number and a contiguous range copied out of the native frame. A stop in `paint_sky` leaves only the title available. A stop in `draw_project` with `index == 1` leaves only the first project available. The display device checks packet lengths before exposing bytes. Later redraws skip the partial packets and publish one complete frame. The [protocol layout](../../src/homeboot/paintProtocol.ts) also generates the native offset table. The final 36 bytes of the format contain additional native state and arrive only with a complete draw.

After sampling all elements, the target writes the entire frame to `/display/frame` using `open(O_WRONLY)`, one or more bounded writes, and `close`. Title and color bytes travel in the same frame as the other fields. Redraws create no temporary page files.

At a breakpoint inside `paint_sky`, inspect `x/32cb frame->title` to see what `draw_title` already sampled. The first render also sent those 32 bytes to `/display/paint`. During a later redraw, the previous complete frame stays committed until the next whole write finishes. Changing `page.title` at this breakpoint affects the *following* draw. Changing `page.stars` here can still affect the current draw.

## Display format

`struct Page` consists entirely of byte arrays and individual bytes. The build checks the layout and verifies the binary against all site defaults. The browser decodes only bytes supplied by the actual guest. A text label starts at its offset in the public byte view and ends at the first NUL or the end of that view. The view ends after the CSS array and excludes the 36 bytes of additional native state. Fixed field widths determine storage and edit limits. Compare the raw guest bytes in GDB and the published frame to check what was drawn. The tint plus three theme colors have separate RGB components. Each frame is published only after all bytes have arrived. Identical redraws reuse the previously encoded hex string while still acknowledging the draw event.

| Offset | Field | Bytes |
| ---: | --- | ---: |
| 0 | `title` | 32 |
| 32 | `tint` | 3 |
| 35 | `stars` | 1 |
| 36 | `subtitle` | 96 |
| 132 | `tagline` | 192 |
| 324 | `bg`, `ink`, `accent` | 3 each |
| 333 | `cv_title` | 48 |
| 381 | `cv_text` | 4,096 |
| 4,477 | `cv_markdown` | 3,072 |
| 7,549 | `projects[12]` | 393 each |
| 12,265 | `sky_kana`, `sky_hint`, `sky_phase`, `sky_seed` | 64, 96, 1, 1 |
| 12,427 | `sky[8]` with kicker, label, title, body and foot | 560 each |
| 16,907 | `about[3]`, then `facts[4]` | 512 and 144 per record |
| 19,019 | `milestones[4]`, then `interests[3]` | 280 and 256 per record |
| 20,907 | `skills[4]` with group and six item slots | 328 each |
| 22,219 | `links[4]` with label, handle and URL | 272 each |
| 23,307 | `profile_name`, `github`, `blog`, `gpg` | 64, 160, 160, 96 |
| 23,787 | `nav_labels[7]`, then `sections[6]` | 48 and 128 per record |
| 24,891 | `footer_line`, `skip_to_content`, `side_quests_title` | 128, 64, 64 |
| 25,147 | `css` | 8,192 |
| 33,339 | Additional native state | 36 |

The first six projects are featured, followed by six side projects. Each record contains `name[48]`, `desc[160]`, `url[112]`, `lang[24]`, `tag[48]`, then one byte for `stars`. A value of 255 means the site's source did not supply a star count.

The star count is a byte. Values of 0, 3, and 120 produce an empty star field, three stars, and the original density, respectively. Sky phase 0 follows local time. Values 1 through 4 select twilight, night, midnight, and dawn. A nonzero sky seed between 1 and 255 requests a repeatable layout. The first skill group contains the languages, starting at `page.skills[0].items[0]`. Outbound project/profile links accept HTTP(S), and contact links may also use plain email addresses via `mailto:`.

## CSS overrides

`page.css` starts empty. A visitor can write a stylesheet in GDB and observe the decoded rules while paused, or continue to publish a new frame. The browser scopes selectors to this tab's portfolio. The shell and debugger sit outside the scope. Rules support class, element and ID selectors, descendant and child combinations, common state selectors, theme variables, custom variables, colors, spacing, typography, flex/grid layout, gradients, transitions and bounded viewport media queries. Remote assets, external imports, scripts and global rules are excluded. Edits in the guest leave the base stylesheet, application logic and build-time PDF unchanged.

```gdb
set var page.css = "#about { color: #aaddff; } @media (max-width: 640px) { #skills ul { display: grid; } }"
```

The [wire layout](../../src/homeboot/siteLayout.ts) defines byte widths and rejects invalid field paths. The [CSS filter](../../src/homeboot/siteCss.ts) defines the supported style syntax. One complete wire frame is 33,375 binary bytes or 66,750 hex characters in GDB/MI. The resident waits on its FIFO between events.

## Try it under GDB

At a stop on the resident process, these commands inspect and edit its real data and set a conditional breakpoint on the first side project. Resume the inferior and request a redraw if it was waiting for input. During the per-project breakpoint, `index` is its real C argument.

```gdb
p sizeof page.title
set var page.title = title_sample
x/32cb page.title
set var page.bg[0] = 30
break draw_project if index == 6
continue
```

`title_sample` contains exactly 32 printable bytes with no NUL. The byte inspector shows those 32 bytes. The heading continues into the adjacent tint, star count and subtitle until it encounters a NUL. For example, tint bytes `4f 4b 00` add `OK` to a full title. Set `page.title[5] = 0` in GDB and the heading reads `01234` again. The adjacent tint remains unchanged. `ptype struct Page` and `ptype struct Project` show the actual compiled layout.

## Rebuild and verify

Ordinary previews reuse the checked-in ELF and do not require Clang. To change native inputs, use the [author key](../../README.md#加密资源), Node 26, Python 3 and Clang 21 with an AArch64 backend. Commit the regenerated ELF and build receipt together. Run from the project root.

```sh
python3 experiments/home-gdb-target/build.py
python3 experiments/home-gdb-target/build.py --check
llvm-dwarfdump --verify public/lab/zm.md
node experiments/home-gdb-target/check.mjs
ZM_TEST_SITE_FILES=1 node --test tests/native-page.test.mjs
```

Clang compiles `zm.c` and [frame.c](./frame.c) from the working tree. The latter uses the [state declaration](./frame-state.h) and data from [frame.stars](./frame.stars). The final link installs the public C initializer into the live `page` global. The generator refreshes the marked initializer at the bottom of `zm.c` from the website's content modules, CSS palette, and shared CV renderers, and refreshes its extended field declarations from the shared layout. Oversized strings and an unexpected project count fail the build. The check rebuilds into memory and compares the source defaults and entire ELF against the checked-in files. Use the same Clang version for the byte-for-byte ELF check. On macOS, `dwarfdump --verify` can replace `llvm-dwarfdump --verify`.

The Node probe starts one small Linux VM, exercises the production display device, and checks all 24 first-draw packets. It compares every byte of both the initial frame and a redraw with the ELF’s initialized `page`, checks the title, CV and projects, and exits through the FIFO. The second probe checks a full 32-byte title without a NUL. Both run without Pwndbg. The separate GDB integration suite covers ptrace and the pause signal.
