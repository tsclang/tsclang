#include "runtime.h"

typedef struct { int32_t x; } Point;

void pod_mut_Arena(Arena *buf) {
    Point *_arenaobj_0 = (Point *)tsc_arena_alloc(buf, sizeof(Point));
    *_arenaobj_0 = (Point){0};
    Point *p = _arenaobj_0;
    p->x = 7;
    tsc_out_i32(p->x);
    tsc_out_ch('\n');
}

void _tsc_main(void) {
    Arena buf = tsc_arena_new(256);
    pod_mut_Arena(&buf);
    tsc_out_bool(tsc_arena_used(&buf) > 0);
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
