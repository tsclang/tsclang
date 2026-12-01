#include "runtime.h"

int main(void) {
    TSC_INIT();
    int64_t a = 9223372036854775807LL;
    int64_t b = (-9223372036854775807LL - 1);
    uint64_t c = 18446744073709551615ULL;
    tsc_out_i64(a);
    tsc_out_ch('\n');
    tsc_out_i64(b);
    tsc_out_ch('\n');
    tsc_out_u64(c);
    tsc_out_ch('\n');
    return 0;
}
