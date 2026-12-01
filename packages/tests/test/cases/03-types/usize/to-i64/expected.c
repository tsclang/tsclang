#include "runtime.h"

int main(void) {
    TSC_INIT();
    const size_t n = 100U;
    const int64_t m = (int64_t)n;
    tsc_out_i64(m);
    tsc_out_ch('\n');
    return 0;
}
