#include "runtime.h"

int main(void) {
    TSC_INIT();
    size_t x = 5U;
    int32_t y = 3;
    size_t a = x & y;
    tsc_out_u64((uint64_t)a);
    tsc_out_ch('\n');
    return 0;
}
