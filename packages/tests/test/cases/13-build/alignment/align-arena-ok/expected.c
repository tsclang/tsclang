#include "runtime.h"

typedef struct __attribute__((aligned(16))) { int32_t x; } Node;

void _tsc_main(void) {
    Arena frame = tsc_arena_new(256);
    Node *_arenaobj_0 = (Node *)tsc_arena_alloc(&frame, sizeof(Node));
    *_arenaobj_0 = (Node){0};
    Node *n = _arenaobj_0;
    tsc_out_i32(n->x);
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
