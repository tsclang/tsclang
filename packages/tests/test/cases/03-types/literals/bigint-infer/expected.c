#include "runtime.h"

int main(void) {
    TSC_INIT();
    int64_t a = 42LL;
    uint64_t b = 9223372036854775808ULL;
    tsc_out_i64(a);
    tsc_out_ch('\n');
    tsc_out_u64(b);
    tsc_out_ch('\n');
    return 0;
}
