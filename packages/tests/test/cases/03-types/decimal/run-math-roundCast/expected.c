#include "runtime.h"

int main(void) {
    TSC_INIT();
    d32_t a = 35000;
    int32_t b = (int32_t)((a >= 0) ? ((a + 5000) / 10000) : ((a - 5000) / 10000));
    tsc_out_i32(b);
    tsc_out_ch('\n');
    return 0;
}
