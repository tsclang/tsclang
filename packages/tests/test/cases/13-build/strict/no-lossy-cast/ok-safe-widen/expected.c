#include "runtime.h"

int main(void) {
    TSC_INIT();
    int32_t x = 42;
    int64_t y = (int64_t)x;
    tsc_out_i64(y);
    tsc_out_ch('\n');
    return 0;
}
