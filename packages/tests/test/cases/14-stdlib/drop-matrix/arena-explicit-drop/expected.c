#include "runtime.h"

typedef struct { int32_t energy; } Spark;

void _tsc_main(void) {
    Arena buf = tsc_arena_new(256);
    Spark *_arenaobj_0 = (Spark *)tsc_arena_alloc(&buf, sizeof(Spark));
    *_arenaobj_0 = (Spark){0};
    Spark *a = _arenaobj_0;
    a->energy = 42;
    a = NULL;
    Spark *_arenaobj_1 = (Spark *)tsc_arena_alloc(&buf, sizeof(Spark));
    *_arenaobj_1 = (Spark){0};
    Spark *b = _arenaobj_1;
    b->energy = 7;
    tsc_out_i32(b->energy);
    tsc_out_ch('\n');
    tsc_out_bool(tsc_arena_used(&buf) > 0);
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
