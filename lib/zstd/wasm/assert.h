#pragma once

/* v86 builds this freestanding translation unit with NDEBUG. */
#define assert(condition) ((void)0)
