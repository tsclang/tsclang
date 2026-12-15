#include "runtime.h"

typedef struct { int32_t x; int32_t y; } Particle;

int32_t bumpTen_mut_Arena(Arena *frame) {
    Particle *_arenaobj_0 = (Particle *)tsc_arena_alloc(frame, sizeof(Particle));
    *_arenaobj_0 = (Particle){0};
    Particle *p = _arenaobj_0;
    p->x = 10;
    int32_t _ret_1 = p->x;
    return _ret_1;
}

void _tsc_main(void) {
    Arena frame = tsc_arena_new(4096);
    int32_t total = 0;
    int32_t i = 0;
    while (i < 3) {
    Particle *_arenaobj_2 = (Particle *)tsc_arena_alloc(&frame, sizeof(Particle));
    *_arenaobj_2 = (Particle){0};
        Particle *q = _arenaobj_2;
        q->x = i + 1;
        total = (int32_t)((uint32_t)total + (uint32_t)q->x);
        total = (int32_t)((uint32_t)total + (uint32_t)bumpTen_mut_Arena(&frame));
        tsc_arena_reset(&frame);
        i = (int32_t)((uint32_t)i + (uint32_t)1);
    }
    tsc_out_i32(total);
    tsc_out_ch('\n');
    tsc_out_u64((uint64_t)tsc_arena_used(&frame));
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
