#include "runtime.h"

int main(void) {
    TSC_INIT();
    static uint8_t _arena_0_buf[64] __attribute__((aligned(16)));
    Arena frame = tsc_arena_at(_arena_0_buf, 64);
    tsc_arena_reset(&frame);
    tsc_out_u64((uint64_t)tsc_arena_used(&frame));
    tsc_out_ch('\n');
    return 0;
}
