#include "runtime.h"

int main(void) {
    TSC_INIT();
    uint32_t a = 1U;
    int64_t b = 2LL;
    int64_t c = (int64_t)a + b;
    tsc_out_i64(c);
    tsc_out_ch('\n');
    return 0;
}
