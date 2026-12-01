#include "runtime.h"

int main(void) {
    TSC_INIT();
    int8_t x = 5;
    int64_t y = 3LL;
    int8_t a = x & y;
    tsc_out_i32((int32_t)a);
    tsc_out_ch('\n');
    return 0;
}
