#include "runtime.h"

int main(void) {
    TSC_INIT();
    Arena frame = tsc_arena_new(1024);
    tsc_out_u64((uint64_t)tsc_arena_used(&frame));
    tsc_out_ch('\n');
    tsc_arena_reset(&frame);
    tsc_out_u64((uint64_t)tsc_arena_used(&frame));
    tsc_out_ch('\n');
    return 0;
}
