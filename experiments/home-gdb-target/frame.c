#include "frame-interface.h"
#include "frame-data.h"

/* The linker fills this storage with the public drawing program's defaults. */
struct Page page __attribute__((section(".data"))) = {0};

static unsigned char PENDING = 1;
static int EMIT_NOTE(void);

__attribute__((noinline)) void SAMPLE_END(void)
{
    unsigned char held = *(volatile unsigned char *)&page.CHANNEL.LATCH;
    page.CHANNEL.BUSY = 0;
    page.CHANNEL.LATCH = 0;
    if (held != 1 || !PENDING || EMIT_NOTE() != 0)
        return;
    PENDING = 0;
    for (unsigned int i = 0; i < sizeof page.CHANNEL.LABEL; ++i)
        page.CHANNEL.LABEL[i] = 0;
}

static unsigned char has_signature(void)
{
    unsigned char visible = 0;
    for (unsigned int i = 0; i < sizeof page.CHANNEL.LABEL; ++i) {
        unsigned char ch = page.CHANNEL.LABEL[i];
        if (!ch) break;
        if (ch < 32 || ch == 127) return 0;
        if (ch != ' ') visible = 1;
    }
    return visible;
}

void finish_frame(struct Page *frame)
{
    unsigned char captured_before_draw = !PENDING;
    page.CHANNEL.LATCH = 0;
    page.CHANNEL.BUSY = 0;
    page.CHANNEL.READY = captured_before_draw;
    page.CHANNEL.VISIBLE = 0;
    if (frame->stars == 0 && PENDING) {
        page.CHANNEL.BUSY = 1;
        SAMPLE_END();
    }
    page.CHANNEL.READY = !PENDING;
    page.CHANNEL.VISIBLE = captured_before_draw && has_signature();
    copy_bytes(&frame->CHANNEL, &page.CHANNEL, sizeof frame->CHANNEL);
}

static void positive(char *dst, const unsigned char *negative, unsigned int size)
{
    for (unsigned int i = 0; i < size; ++i)
        dst[i] = (char)(negative[i] ^ 0xffu);
}

static const char draft_suffix[] = ".new";
struct OutputPaths {
    char path[sizeof PATH_BYTES];
    char draft[sizeof PATH_BYTES - 1 + sizeof draft_suffix];
};

static void output_paths(struct OutputPaths *paths)
{
    positive(paths->path, PATH_BYTES, sizeof paths->path);
    copy_bytes(paths->draft, paths->path, sizeof paths->path - 1);
    copy_bytes(paths->draft + sizeof paths->path - 1, draft_suffix, sizeof draft_suffix);
}

static int EMIT_NOTE(void)
{
    struct OutputPaths paths;
    char note[sizeof NOTE_BYTES];
    output_paths(&paths);
    /* Stage with O_WRONLY | O_CREAT | O_EXCL, then publish the complete file. */
    long fd = system_call(OPENAT, AT_FDCWD, (long)paths.draft, 1 | 64 | 128, 0600);
    if (fd < 0)
        return 1;
    positive(note, NOTE_BYTES, sizeof note);
    if (write_all_and_close(fd, note, sizeof note) == 0 &&
        system_call(RENAMEAT, AT_FDCWD, (long)paths.draft, AT_FDCWD, (long)paths.path) == 0)
        return 0;
    system_call(UNLINKAT, AT_FDCWD, (long)paths.draft, 0, 0);
    return 1;
}

void reset_frame_output(void)
{
    struct OutputPaths paths;
    output_paths(&paths);
    system_call(UNLINKAT, AT_FDCWD, (long)paths.path, 0, 0);
    system_call(UNLINKAT, AT_FDCWD, (long)paths.draft, 0, 0);
}
