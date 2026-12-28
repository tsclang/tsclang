#include "runtime.h"

int main(void) {
    TSC_INIT();
    int64_t x = 9007199254740993LL;
    uint64_t u = 18446744073709551615ULL;
    int64_t m = (-9223372036854775807LL - 1);
    tsc_out_i64(x);
    tsc_out_ch('\n');
    tsc_out_u64(u);
    tsc_out_ch('\n');
    tsc_out_i64(m);
    tsc_out_ch('\n');
    return 0;
}
