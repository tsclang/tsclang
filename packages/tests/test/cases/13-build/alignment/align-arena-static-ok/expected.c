#include "runtime.h"

typedef struct __attribute__((aligned(16))) { int32_t x; } Node;

void _tsc_main(void) {
    static uint8_t _arena_0_buf[256] __attribute__((aligned(16)));
    Arena frame = tsc_arena_at(_arena_0_buf, 256);
    Node *_arenaobj_1 = (Node *)tsc_arena_alloc(&frame, sizeof(Node));
    *_arenaobj_1 = (Node){0};
    Node *n = _arenaobj_1;
    tsc_out_i32(n->x);
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
