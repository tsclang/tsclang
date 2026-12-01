#include "runtime.h"

int main(void) {
    TSC_INIT();
    uint32_t a = 10U;
    int64_t b = (int64_t)a + 1LL;
    tsc_out_i64(b);
    tsc_out_ch('\n');
    return 0;
}
