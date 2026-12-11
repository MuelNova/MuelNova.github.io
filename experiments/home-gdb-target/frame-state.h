#ifndef ZM_FRAME_STATE_H
#define ZM_FRAME_STATE_H

/* The builder supplies the names used in the native debug information.
   Keep the field declarations at their original DWARF line numbers. */
#include "frame-names.h"

#line 19
struct FrameState {
    char LABEL[32];
    unsigned char VISIBLE, BUSY, LATCH, READY;
};
_Static_assert(sizeof(struct FrameState) == 36, "frame state layout changed");
#endif
