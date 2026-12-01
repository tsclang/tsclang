#include "runtime.h"

int main(void) {
    TSC_INIT();
    int64_t a = 1LL;
    uint32_t b = 2U;
    int64_t c = a + (int64_t)b;
    tsc_out_i64(c);
    tsc_out_ch('\n');
    return 0;
}
