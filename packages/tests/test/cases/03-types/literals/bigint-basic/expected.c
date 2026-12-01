#include "runtime.h"

int main(void) {
    TSC_INIT();
    int64_t a = 42LL;
    uint64_t b = 42U;
    int64_t c = -42LL;
    tsc_out_i64(a);
    tsc_out_ch('\n');
    tsc_out_u64(b);
    tsc_out_ch('\n');
    tsc_out_i64(c);
    tsc_out_ch('\n');
    return 0;
}
