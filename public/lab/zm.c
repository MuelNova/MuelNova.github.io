/* zm.md is the live AArch64 homepage process. All text fields contain bounded UTF-8 bytes. */
struct Project {
    char name[48], desc[160], url[112], lang[24], tag[48];
    unsigned char stars; /* 255 means this project has no published star count. */
};

struct Page {
    char title[32];
    unsigned char tint[3], stars;
    char subtitle[96], tagline[192];
    unsigned char bg[3], ink[3], accent[3];
    char cv_title[48], cv_text[4096], cv_markdown[3072];
    struct Project projects[12]; /* Six featured projects, then six side projects. */
    /* EXTENDED FIELDS BEGIN */
    char sky_kana[64];
    char sky_hint[96];
    unsigned char sky_phase;
    unsigned char sky_seed;
    struct {
        char kicker[32];
        char label[64];
        char title[80];
        char body[256];
        char foot[128];
    } sky[8];
    char about[3][512];
    struct {
        char k[32];
        char v[112];
    } facts[4];
    struct {
        char year[24];
        char title[80];
        char desc[160];
        char color[16];
    } milestones[4];
    struct {
        char icon[16];
        char title[64];
        char desc[160];
        char accent[16];
    } interests[3];
    struct {
        char group[40];
        char items[6][48];
    } skills[4];
    struct {
        char label[32];
        char handle[80];
        char url[160];
    } links[4];
    char profile_name[64];
    char github[160];
    char blog[160];
    char gpg[96];
    char nav_labels[7][48];
    struct {
        char kana[48];
        char title[80];
    } sections[6];
    char footer_line[128];
    char skip_to_content[64];
    char side_quests_title[64];
    char css[8192];
    unsigned char extension[36];
    /* EXTENDED FIELDS END */
};

extern struct Page page;
char title_sample[sizeof page.title] = "0123456789ABCDEF0123456789ABCDEF";

_Static_assert(sizeof(struct Page) == 33375 && sizeof(struct Project) == 393, "unexpected page or project size");
_Static_assert(__builtin_offsetof(struct Page, projects) == 7549 && __builtin_offsetof(struct Page, sky_kana) == 12265,
               "unexpected display frame layout");

/* PAINT LAYOUT BEGIN */
enum {
    PAINT_TITLE = 1,
    PAINT_STARS = 2,
    PAINT_HERO = 3,
    PAINT_THEME = 4,
    PAINT_CV = 5,
    PAINT_PROJECT0 = 6,
    PAINT_PROJECT1 = 7,
    PAINT_PROJECT2 = 8,
    PAINT_PROJECT3 = 9,
    PAINT_PROJECT4 = 10,
    PAINT_PROJECT5 = 11,
    PAINT_PROJECT6 = 12,
    PAINT_PROJECT7 = 13,
    PAINT_PROJECT8 = 14,
    PAINT_PROJECT9 = 15,
    PAINT_PROJECT10 = 16,
    PAINT_PROJECT11 = 17,
    PAINT_SKY = 18,
    PAINT_ABOUT = 19,
    PAINT_JOURNEY = 20,
    PAINT_SKILLS = 21,
    PAINT_CONTACT = 22,
    PAINT_NAVIGATION = 23,
    PAINT_CSS = 24,
    PAINT_MAX_BYTES = 8196
};
static const struct { unsigned short offset, size; } paint_ranges[] = {
    { 0, 32 }, /* title */
    { 32, 4 }, /* stars */
    { 36, 288 }, /* hero */
    { 324, 9 }, /* theme */
    { 333, 7216 }, /* cv */
    { 7549, 393 }, /* project0 */
    { 7942, 393 }, /* project1 */
    { 8335, 393 }, /* project2 */
    { 8728, 393 }, /* project3 */
    { 9121, 393 }, /* project4 */
    { 9514, 393 }, /* project5 */
    { 9907, 393 }, /* project6 */
    { 10300, 393 }, /* project7 */
    { 10693, 393 }, /* project8 */
    { 11086, 393 }, /* project9 */
    { 11479, 393 }, /* project10 */
    { 11872, 393 }, /* project11 */
    { 12265, 4642 }, /* sky */
    { 16907, 2112 }, /* about */
    { 19019, 1888 }, /* journey */
    { 20907, 1312 }, /* skills */
    { 22219, 1568 }, /* contact */
    { 23787, 1360 }, /* navigation */
    { 25147, 8192 }, /* css */
};
/* PAINT LAYOUT END */
static int first_draw = 1;
static int paint_stage(const struct Page *frame, unsigned int id);

static int display_frame(const struct Page *frame);
void copy_bytes(void *dst, const void *src, unsigned int size);

void draw_title(struct Page *frame)
{
    unsigned int i = 0;
    while (i < sizeof frame->title) {
        char c = page.title[i];
        if (c == '\0') break;
        frame->title[i++] = c;
    }
    while (i < sizeof frame->title) frame->title[i++] = '\0';
}

void paint_sky(struct Page *frame)
{
    for (unsigned int i = 0; i < sizeof frame->tint; i++)
        frame->tint[i] = page.tint[i];
    frame->stars = page.stars;
}

void draw_hero(struct Page *frame)
{
    copy_bytes(frame->subtitle, page.subtitle, sizeof frame->subtitle);
    copy_bytes(frame->tagline, page.tagline, sizeof frame->tagline);
}

void draw_theme(struct Page *frame)
{
    copy_bytes(frame->bg, page.bg, sizeof frame->bg);
    copy_bytes(frame->ink, page.ink, sizeof frame->ink);
    copy_bytes(frame->accent, page.accent, sizeof frame->accent);
}

void draw_cv(struct Page *frame)
{
    copy_bytes(frame->cv_title, page.cv_title, sizeof frame->cv_title);
    copy_bytes(frame->cv_text, page.cv_text, sizeof frame->cv_text);
    copy_bytes(frame->cv_markdown, page.cv_markdown, sizeof frame->cv_markdown);
}

void draw_project(struct Page *frame, unsigned int index)
{
    if (index < sizeof page.projects / sizeof page.projects[0])
        copy_bytes(&frame->projects[index], &page.projects[index], sizeof frame->projects[index]);
}

/* Named draw functions expose useful breakpoints. All ranges below run
   from one declared byte-aligned member up to the next section. */
#define DRAW_RANGE(first, after) copy_bytes(&frame->first, &page.first, \
    __builtin_offsetof(struct Page, after) - __builtin_offsetof(struct Page, first))

void draw_sky(struct Page *frame) { DRAW_RANGE(sky_kana, about); }
void draw_about(struct Page *frame) { DRAW_RANGE(about, milestones); }
void draw_journey(struct Page *frame) { DRAW_RANGE(milestones, skills); }
void draw_skills(struct Page *frame) { copy_bytes(frame->skills, page.skills, sizeof page.skills); }
void draw_contact(struct Page *frame) { DRAW_RANGE(links, nav_labels); }
void draw_navigation(struct Page *frame) { DRAW_RANGE(nav_labels, css); }
void draw_css(struct Page *frame) { copy_bytes(frame->css, page.css, sizeof page.css); }

void finish_frame(struct Page *frame);
void reset_frame_output(void);

/* Raw ELF runners may omit this auxiliary 9p file. Keep the complete
   /display/frame path working there. Other device errors are reported. */
#define PAINT(id) do { if (stages) { \
    int rc = paint_stage(&frame, id); \
    if (rc == -2) stages = 0; else if (rc != 0) return 1; \
} } while (0)

int draw_page(void)
{
    struct Page frame;
    int stages = first_draw;
    first_draw = 0;
    draw_title(&frame);
    PAINT(PAINT_TITLE);
    paint_sky(&frame);
    PAINT(PAINT_STARS);
    draw_hero(&frame);
    PAINT(PAINT_HERO);
    draw_theme(&frame);
    PAINT(PAINT_THEME);
    draw_cv(&frame);
    PAINT(PAINT_CV);
    for (unsigned int i = 0; i < sizeof page.projects / sizeof page.projects[0]; i++) {
        draw_project(&frame, i);
        PAINT(PAINT_PROJECT0 + i);
    }
    draw_sky(&frame);
    PAINT(PAINT_SKY);
    draw_about(&frame);
    PAINT(PAINT_ABOUT);
    draw_journey(&frame);
    PAINT(PAINT_JOURNEY);
    draw_skills(&frame);
    PAINT(PAINT_SKILLS);
    draw_contact(&frame);
    PAINT(PAINT_CONTACT);
    draw_navigation(&frame);
    PAINT(PAINT_NAVIGATION);
    draw_css(&frame);
    PAINT(PAINT_CSS);
    finish_frame(&frame);
    return display_frame(&frame);
}

/* Copy fixed field widths. None of the text fields needs a NUL to render. */
void copy_bytes(void *dst, const void *src, unsigned int size)
{
    unsigned char *to = dst;
    const unsigned char *from = src;
    unsigned int i = 0;
    for (; i + 32 <= size; i += 32)
        __builtin_memcpy_inline(to + i, from + i, 32);
    for (; i < size; i++)
        to[i] = from[i];
}

/* Linux AArch64 system calls; no libc, dynamic loader or shared libraries. */
enum { UNLINKAT = 35, RENAMEAT = 38, OPENAT = 56, CLOSE = 57, READ = 63, WRITE = 64,
       KILL = 129, GETPID = 172, AT_FDCWD = -100, EINTR = 4 };
long system_call(long number, long a, long b, long c, long d)
{
    register long x0 __asm__("x0") = a, x1 __asm__("x1") = b;
    register long x2 __asm__("x2") = c, x3 __asm__("x3") = d;
    register long x8 __asm__("x8") = number;
    __asm__ volatile("svc 0" : "+r"(x0) : "r"(x1), "r"(x2), "r"(x3), "r"(x8) : "memory", "cc");
    return x0;
}

__attribute__((noinline)) int pause_page(void)
{
    /* Send SIGTRAP to this inferior. GDB can resume at the following instruction. */
    register long pid __asm__("x0") = system_call(GETPID, 0, 0, 0, 0);
    register long sig __asm__("x1") = 5;
    register long nr __asm__("x8") = KILL;
    __asm__ volatile("svc 0" : "+r"(pid) : "r"(sig), "r"(nr) : "memory", "cc");
    return pid < 0;
}

int main(void)
{
    /* Keep a writer open so short-lived event writers cannot cause a spurious EOF. */
    long events = system_call(OPENAT, AT_FDCWD, (long)"/run/zm.md/events", 2, 0);
    if (events < 0)
        return 1;
    int failed = draw_page();
    while (!failed) {
        char event;
        long n = system_call(READ, events, (long)&event, 1, 0);
        if (n == -EINTR)
            continue;
        if (n != 1) { failed = 1; break; }
        if (event == 'q')
            break;
        if (event == 'p' && pause_page() != 0) { failed = 1; break; }
        if (event == 'p' || event == 'r')
            failed = draw_page();
    }
    system_call(CLOSE, events, 0, 0, 0);
    return failed;
}

int write_all_and_close(long fd, const void *data, long size)
{
    if (fd < 0)
        return 1;
    const char *p = data;
    while (size > 0) {
        long n = system_call(WRITE, fd, (long)p, size, 0);
        if (n == -EINTR)
            continue;
        if (n <= 0) {
            system_call(CLOSE, fd, 0, 0, 0);
            return 1;
        }
        p += n;
        size -= n;
    }
    return system_call(CLOSE, fd, 0, 0, 0) < 0;
}

/* finish_frame and reset_frame_output are supplied by the frame module. */

static int paint_stage(const struct Page *frame, unsigned int id)
{
    if (id == 0 || id > sizeof paint_ranges / sizeof paint_ranges[0]) return 1;
    long fd = system_call(OPENAT, AT_FDCWD, (long)"/display/paint", 1, 0);
    if (fd < 0) return (int)fd;
    /* Linux AArch64 is little-endian. Each write starts with a 4-byte ID;
       short writes continue the same packet at the file's current offset. */
    unsigned char packet[PAINT_MAX_BYTES];
    copy_bytes(packet, &id, 4);
    unsigned int size = paint_ranges[id-1].size, offset = paint_ranges[id-1].offset;
    copy_bytes(packet+4, (const unsigned char *)frame+offset, size);
    return write_all_and_close(fd, packet, size+4);
}

static int display_frame(const struct Page *frame)
{
    /* The host mounts a fixed-size file. Opening it anew starts this frame at offset zero. */
    long fd = system_call(OPENAT, AT_FDCWD, (long)"/display/frame", 1, 0);
    return write_all_and_close(fd, frame, sizeof *frame);
}

void reset_page_output(void)
{
    reset_frame_output();
}

__asm__(".text\n.global _start\n.type _start, %function\n"
        "_start:\n.cfi_startproc\n.cfi_undefined x30\n"
        "mov x29, xzr\nmov x30, xzr\nbl reset_page_output\nbl main\nmov x8, #93\nsvc #0\n"
        ".cfi_endproc\n.size _start, .-_start\n");

/* SITE DEFAULTS BEGIN */
static const struct Page initial_page __attribute__((used, nodebug, section(".zm.defaults"))) = {
    .title = "Muel Nova",
    .tint = { 255, 224, 102 },
    .stars = 120,
    .subtitle = "Algorithm engineer at miHoYo · post-training",
    .tagline = "Designed by Kimi K3 · Built by Muel Nova",
    .bg = { 11, 7, 19 },
    .ink = { 244, 239, 255 },
    .accent = { 94, 231, 255 },
    .cv_title = "cv",
    .cv_text = "\033[1m\033[38;5;213m\n"
        "  ███╗   ███╗██╗   ██╗███████╗██╗        ███╗   ██╗ ██████╗ ██╗   ██╗ █████╗\n"
        "  ████╗ ████║██║   ██║██╔════╝██║        ████╗  ██║██╔═══██╗██║   ██║██╔══██╗\n"
        "  ██╔████╔██║██║   ██║█████╗  ██║        ██╔██╗ ██║██║   ██║██║   ██║███████║\n"
        "  ██║╚██╔╝██║██║   ██║██╔══╝  ██║        ██║╚██╗██║██║   ██║╚██╗ ██╔╝██╔══██║\n"
        "  ██║ ╚═╝ ██║╚██████╔╝███████╗███████╗   ██║ ╚████║╚██████╔╝ ╚████╔╝ ██║  ██║\n"
        "  ╚═╝     ╚═╝ ╚═════╝ ╚══════╝╚══════╝   ╚═╝  ╚═══╝ ╚═════╝   ╚═══╝  ╚═╝  ╚═╝\n"
        "\033[0m\n"
        "  MUELNOVA(1)                   User Commands                  MUELNOVA(1)\n"
        "\n"
        "  \033[1mNAME\033[0m\n"
        "      muel — algorithm engineer, retired CTF pwner, cat person\n"
        "      (muir / Miao Zhao · ミュエル・ノヴァ)\n"
        "\n"
        "  \033[1mSYNOPSIS\033[0m\n"
        "      \033[38;5;87mcurl zm.md\033[0m              Read the CV in your terminal\n"
        "      \033[38;5;87mcurl zm.md/cv.md\033[0m        Read the Markdown version\n"
        "      \033[38;5;87mcurl -L zm.md/pdf\033[0m       Download the PDF\n"
        "      \033[4mhttps://zm.md\033[0m           Open the homepage in a browser\n"
        "\n"
        "  \033[1mDESCRIPTION\033[0m\n"
        "      · Algorithm engineer at miHoYo, working on post-training.\n"
        "      · As a reinforcement learning intern on the Kimi team at Moonshot AI (May–Oct 2026), I rebuilt the pipeline that generated roughly 10,000 CTF tasks.\n"
        "      · At PKU Changsha Institute, I measured endpoint detection overhead at five workload levels and seven CPU limits.\n"
        "      · Security research with vul337 (THU) and CCLab (PKU).\n"
        "      · M.S. in computer science in progress at Peking University. B.S. in cybersecurity from BUPT.\n"
        "      · CTF with 天枢Dubhe and PKUCC. First in the university division at Real World CTF in 2024.\n"
        "\n"
        "  \033[1mPROJECTS\033[0m\n"
        "      PwNo ★13               A pwntools extension with type hints for pwn scripts.\n"
        "      NoPwnDocker ★11        Docker setups for pwn on Ubuntu 16.04 through 24.04.\n"
        "      Kernel-Exploit-Dojo    Notes, demos and writeups for kernel CTF challenges.\n"
        "      glibc-all-in-one-gdb-debug  Loads glibc debug symbols when GDB attaches.\n"
        "      NoKrnDocker            A Docker environment for kernel debugging.\n"
        "      pastebin-worker        A pastebin on Cloudflare Workers, with a CLI.\n"
        "\n"
        "  \033[1mSIDE QUESTS\033[0m\n"
        "      sts2_typing     Adds text chat to co-op games of Slay the Spire 2.\n"
        "      FRU-Sim         A raid simulator for Final Fantasy XIV.\n"
        "      rhinebar        A Zebar taskbar for GlazeWM.\n"
        "      ani             Anime streaming with synchronized danmaku comments.\n"
        "      beancount-gs    A REST API and web interface for Beancount.\n"
        "\n"
        "  \033[1mENVIRONMENT\033[0m\n"
        "      LANG        Python, Go, TypeScript, C++, Rust (learning)\n"
        "      TOOLS       GDB, pwntools, angr\n"
        "      OS          Linux, Arch\n"
        "      WEB         Astro, Tailwind, React, Cloudflare Workers\n"
        "\n"
        "  \033[1mFILES\033[0m\n"
        "      \033[4mgithub.com/MuelNova\033[0m\n"
        "      \033[4mnova.gal/blog\033[0m          ネコのメモ帳\n"
        "      \033[4mx.com/NovaNoir_\033[0m\n"
        "      muel@nova.gal\n"
        "      GPG  6C4F 47DB A3A8 EB3B 5670 172A 6AC1 E2FC FE4A A441\n"
        "\n"
        "  \033[1mSEE ALSO\033[0m\n"
        "      curl(1), wget(1), zm.md(1)\n"
        "\n"
        "zm.md(1)                      2026                         MUELNOVA(1)\n",
    .cv_markdown = "# MuelNova — muir / Miao Zhao\n"
        "\n"
        "**Algorithm engineer at miHoYo · post-training** · retired CTF pwner · Hacking 4 fun!\n"
        "\n"
        "- 📧 muel@nova.gal · 🐙 [github.com/MuelNova](https://github.com/MuelNova) · ✍️ [nova.gal/blog](https://nova.gal/blog/) · 🐦 [x.com/NovaNoir_](https://x.com/NovaNoir_)\n"
        "- 🔐 GPG: `6C4F 47DB A3A8 EB3B 5670 172A 6AC1 E2FC FE4A A441`\n"
        "\n"
        "## Experience and education\n"
        "\n"
        "| Dates | Role or degree | Organization |\n"
        "| --- | --- | --- |\n"
        "| Present | Algorithm engineer, post-training | miHoYo |\n"
        "| May–Oct 2026 | Reinforcement learning intern | Kimi, Moonshot AI |\n"
        "| May–Jul 2025 | Endpoint detection benchmarking | PKU Changsha Institute |\n"
        "| Feb 2024–present | Research intern | vul337, Tsinghua University |\n"
        "| Sep 2025–present | M.S. in computer science | Peking University |\n"
        "| Sep 2021–Jun 2025 | B.S. in cybersecurity | Beijing University of Posts and Telecommunications |\n"
        "\n"
        "At Moonshot AI, I rebuilt the pipeline that generated roughly 10,000 CTF tasks.\n"
        "\n"
        "First in the university division at Real World CTF in 2024.\n"
        "\n"
        "## Interests\n"
        "\n"
        "- **Memory safety** — I'm interested in which bugs a mitigation catches and which ones slip through.\n"
        "- **Kernel debugging** — At Tsinghua, I use Intel PT to compare Windows kernel traces.\n"
        "- **Reverse engineering** — I worked on AIDA's navigation between VS Code and IDA for comparing binaries.\n"
        "\n"
        "## Projects\n"
        "\n"
        "- **[PwNo](https://github.com/MuelNova/PwNo)** ★13 — A pwntools extension with type hints for pwn scripts.\n"
        "- **[NoPwnDocker](https://github.com/MuelNova/NoPwnDocker)** ★11 — Docker setups for pwn on Ubuntu 16.04 through 24.04.\n"
        "- **[Kernel-Exploit-Dojo](https://github.com/MuelNova/Kernel-Exploit-Dojo)** — Notes, demos and writeups for kernel CTF challenges.\n"
        "- **[glibc-all-in-one-gdb-debug](https://github.com/MuelNova/glibc-all-in-one-gdb-debug)** — Loads glibc debug symbols when GDB attaches.\n"
        "- **[NoKrnDocker](https://github.com/MuelNova/NoKrnDocker)** — A Docker environment for kernel debugging.\n"
        "- **[pastebin-worker](https://github.com/MuelNova/pastebin-worker)** — A pastebin on Cloudflare Workers, with a CLI.\n"
        "\n"
        "## Side Quests\n"
        "\n"
        "- **[sts2_typing](https://github.com/MuelNova/sts2_typing)** — Adds text chat to co-op games of Slay the Spire 2.\n"
        "- **[FRU-Sim](https://github.com/MuelNova/FRU-Sim)** — A raid simulator for Final Fantasy XIV.\n"
        "- **[rhinebar](https://github.com/MuelNova/rhinebar)** — A Zebar taskbar for GlazeWM.\n"
        "- **[ani](https://github.com/MuelNova/ani)** — Anime streaming with synchronized danmaku comments.\n"
        "- **[beancount-gs](https://github.com/MuelNova/beancount-gs)** — A REST API and web interface for Beancount.\n"
        "\n"
        "## Skills\n"
        "\n"
        "- **Languages**: Python / Go / TypeScript / C++ / Rust (learning)\n"
        "- **PWN / RE**: GDB / pwntools / angr / glibc heap\n"
        "- **Systems**: Linux / Arch / Docker / WSL kernels\n"
        "- **Web**: Astro / Tailwind / React / Cloudflare Workers\n"
        "\n"
        "---\n"
        "*zm.md · 2026*\n",
    .projects = {
        {
            .name = "PwNo",
            .desc = "A pwntools extension with type hints for pwn scripts.",
            .url = "https://github.com/MuelNova/PwNo",
            .lang = "Python",
            .tag = "pwn · dx",
            .stars = 13,
        },
        {
            .name = "NoPwnDocker",
            .desc = "Docker setups for pwn on Ubuntu 16.04 through 24.04.",
            .url = "https://github.com/MuelNova/NoPwnDocker",
            .lang = "Dockerfile",
            .tag = "pwn · env",
            .stars = 11,
        },
        {
            .name = "Kernel-Exploit-Dojo",
            .desc = "Notes, demos and writeups for kernel CTF challenges.",
            .url = "https://github.com/MuelNova/Kernel-Exploit-Dojo",
            .lang = "C",
            .tag = "kernel · ctf",
            .stars = 255,
        },
        {
            .name = "glibc-all-in-one-gdb-debug",
            .desc = "Loads glibc debug symbols when GDB attaches.",
            .url = "https://github.com/MuelNova/glibc-all-in-one-gdb-debug",
            .lang = "Python",
            .tag = "gdb · elf",
            .stars = 255,
        },
        {
            .name = "NoKrnDocker",
            .desc = "A Docker environment for kernel debugging.",
            .url = "https://github.com/MuelNova/NoKrnDocker",
            .lang = "Shell",
            .tag = "kernel · debug",
            .stars = 255,
        },
        {
            .name = "pastebin-worker",
            .desc = "A pastebin on Cloudflare Workers, with a CLI.",
            .url = "https://github.com/MuelNova/pastebin-worker",
            .lang = "TypeScript",
            .tag = "edge · cli",
            .stars = 255,
        },
        {
            .name = "sts2_typing",
            .desc = "Adds text chat to co-op games of Slay the Spire 2.",
            .url = "https://github.com/MuelNova/sts2_typing",
            .lang = "C#",
            .tag = "game mod",
            .stars = 255,
        },
        {
            .name = "FRU-Sim",
            .desc = "A raid simulator for Final Fantasy XIV.",
            .url = "https://github.com/MuelNova/FRU-Sim",
            .lang = "GDScript",
            .tag = "ffxiv",
            .stars = 255,
        },
        {
            .name = "rhinebar",
            .desc = "A Zebar taskbar for GlazeWM.",
            .url = "https://github.com/MuelNova/rhinebar",
            .lang = "TypeScript",
            .tag = "ricing",
            .stars = 255,
        },
        {
            .name = "Nova-Obsidian-Starter-Template",
            .desc = "My bullet journal template for Obsidian.",
            .url = "https://github.com/MuelNova/Nova-Obsidian-Starter-Template",
            .lang = "JavaScript",
            .tag = "notes",
            .stars = 255,
        },
        {
            .name = "beancount-gs",
            .desc = "A REST API and web interface for Beancount.",
            .url = "https://github.com/MuelNova/beancount-gs",
            .lang = "Go",
            .tag = "finance",
            .stars = 255,
        },
        {
            .name = "ani",
            .desc = "Streams anime from multiple sources, including BitTorrent, with synchronized danmaku comments.",
            .url = "https://github.com/MuelNova/ani",
            .lang = "Kotlin",
            .tag = "anime",
            .stars = 255,
        },
    },
    .sky_kana = "ミュエル・ノヴァ",
    .sky_hint = "✦ Explore the stars, or scroll down",
    .sky_phase = 0,
    .sky_seed = 0,
    .sky = {
        {
            .kicker = "IDENTITY",
            .label = "Who I am",
            .title = "Miao Zhao · muir",
            .body = "Algorithm engineer at miHoYo · post-training\n"
        "vul337 (THU) · CCLab (PKU)",
            .foot = "location: Isekai",
        },
        {
            .kicker = "RESEARCH",
            .label = "Research",
            .title = "Memory safety and kernel debugging",
            .body = "At Tsinghua, I use Intel PT to compare Windows kernel traces.",
            .foot = "",
        },
        {
            .kicker = "CTF",
            .label = "CTF experience",
            .title = "Former pwner for 天枢Dubhe",
            .body = "I spent my undergrad years at BUPT solving pwn challenges.",
            .foot = "",
        },
        {
            .kicker = "PROJECTS",
            .label = "Featured projects",
            .title = "Main Quests",
            .body = "",
            .foot = "",
        },
        {
            .kicker = "SIDEQUESTS",
            .label = "Side projects",
            .title = "Side Quests",
            .body = "",
            .foot = "",
        },
        {
            .kicker = "SKILLS",
            .label = "Skills",
            .title = "Stack",
            .body = "Python · Go · TypeScript · C++ \n"
        "GDB · pwntools · angr · glibc heap\n"
        "Linux · Arch · Docker · Cloudflare Workers",
            .foot = "",
        },
        {
            .kicker = "CONTACT",
            .label = "Contact",
            .title = "Find me",
            .body = "",
            .foot = "",
        },
        {
            .kicker = "CV",
            .label = "CV / Résumé",
            .title = "$ curl zm.md",
            .body = "Read my CV in your terminal.",
            .foot = "curl zm.md/cv.md · curl -L zm.md/pdf",
        },
    },
    .about = {
        "I'm Nova (Miao Zhao). I work on post-training at miHoYo while doing a master's in computer science at Peking University. At Tsinghua, I use Intel PT to compare Windows kernel traces.",
        "I spent four years solving pwn challenges with 天枢Dubhe, my CTF team at BUPT. Later, as a reinforcement learning intern on the Kimi team at Moonshot AI, I rebuilt the pipeline that generated roughly 10,000 CTF tasks.",
        "I wrote a chat mod for co-op runs of Slay the Spire 2 and a raid simulator for FFXIV. I've also made a GlazeWM taskbar and an Obsidian template for bullet journaling. I still watch too much anime for a supposedly retired fan.",
    },
    .facts = {
        {
            .k = "work",
            .v = "Algorithm engineer at miHoYo · post-training",
        },
        {
            .k = "research",
            .v = "vul337 @ THU · pkucclab @ PKU",
        },
        {
            .k = "education",
            .v = "PKU CS (M.S. in progress) · BUPT Cybersecurity (B.S.)",
        },
        {
            .k = "ctf",
            .v = "Former pwner for 天枢Dubhe",
        },
    },
    .milestones = {
        {
            .year = "Present",
            .title = "Algorithm engineer, post-training",
            .desc = "miHoYo",
            .color = "yellow",
        },
        {
            .year = "May–Oct 2026",
            .title = "Reinforcement learning intern",
            .desc = "Kimi, Moonshot AI",
            .color = "pink",
        },
        {
            .year = "Sep 2025–present",
            .title = "M.S. in computer science",
            .desc = "Peking University",
            .color = "cyan",
        },
        {
            .year = "Sep 2021–Jun 2025",
            .title = "B.S. in cybersecurity",
            .desc = "Beijing University of Posts and Telecommunications",
            .color = "violet",
        },
    },
    .interests = {
        {
            .icon = "✦",
            .title = "Memory safety",
            .desc = "I'm interested in which bugs a mitigation catches and which ones slip through.",
            .accent = "pink",
        },
        {
            .icon = "⚡",
            .title = "Kernel debugging",
            .desc = "At Tsinghua, I use Intel PT to compare Windows kernel traces.",
            .accent = "cyan",
        },
        {
            .icon = "❀",
            .title = "Reverse engineering",
            .desc = "I worked on AIDA's navigation between VS Code and IDA for comparing binaries.",
            .accent = "violet",
        },
    },
    .skills = {
        {
            .group = "Languages",
            .items = {
                "Python",
                "Go",
                "TypeScript",
                "C++",
                "Rust (learning)",
                "",
            },
        },
        {
            .group = "PWN / RE",
            .items = {
                "GDB",
                "pwntools",
                "angr",
                "glibc heap",
                "",
                "",
            },
        },
        {
            .group = "Systems",
            .items = {
                "Linux",
                "Arch",
                "Docker",
                "WSL kernels",
                "",
                "",
            },
        },
        {
            .group = "Web",
            .items = {
                "Astro",
                "Tailwind",
                "React",
                "Cloudflare Workers",
                "",
                "",
            },
        },
    },
    .links = {
        {
            .label = "GitHub",
            .handle = "@MuelNova",
            .url = "https://github.com/MuelNova",
        },
        {
            .label = "Blog",
            .handle = "nova.gal/blog",
            .url = "https://zm.md/",
        },
        {
            .label = "Twitter",
            .handle = "@NovaNoir_",
            .url = "https://x.com/NovaNoir_",
        },
        {
            .label = "Email",
            .handle = "muel@nova.gal",
            .url = "mailto:muel@nova.gal",
        },
    },
    .profile_name = "MuelNova",
    .github = "https://github.com/MuelNova",
    .blog = "https://zm.md/",
    .gpg = "6C4F 47DB A3A8 EB3B 5670 172A 6AC1 E2FC FE4A A441",
    .nav_labels = {
        "✦ Sky",
        "About",
        "Journey",
        "Projects",
        "Skills",
        "CV",
        "Contact",
    },
    .sections = {
        {
            .kana = "アバウト",
            .title = "About",
        },
        {
            .kana = "タビジ",
            .title = "Journey & Interests",
        },
        {
            .kana = "プロジェクト",
            .title = "Projects",
        },
        {
            .kana = "スキル",
            .title = "Skills",
        },
        {
            .kana = "シーヴィー",
            .title = "cv",
        },
        {
            .kana = "コンタクト",
            .title = "Contact",
        },
    },
    .footer_line = "✦ MADE WITH MAGIC & HEART ✦",
    .skip_to_content = "Skip to main content",
    .side_quests_title = "SIDE QUESTS",
    .css = "",
};
/* SITE DEFAULTS END */
