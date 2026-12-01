#include "runtime.h"

int main(void) {
    TSC_INIT();
    uint64_t a = 0xFFU;
    int64_t b = 0b1010LL;
    int64_t c = 017LL;
    tsc_out_u64(a);
    tsc_out_ch('\n');
    tsc_out_i64(b);
    tsc_out_ch('\n');
    tsc_out_i64(c);
    tsc_out_ch('\n');
    return 0;
}
