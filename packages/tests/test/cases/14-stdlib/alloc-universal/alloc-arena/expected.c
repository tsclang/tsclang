#include "runtime.h"

typedef struct { int32_t x; } Pos;

void _tsc_main(void) {
    Arena frame = tsc_arena_new(128);
    Pos *_arenaobj_0 = (Pos *)tsc_arena_alloc(&frame, sizeof(Pos));
    *_arenaobj_0 = (Pos){0};
    Pos *p = _arenaobj_0;
    p->x = 3;
    tsc_out_i32(p->x);
    tsc_out_ch('\n');
    tsc_out_bool(tsc_arena_used(&frame) > 0);
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
