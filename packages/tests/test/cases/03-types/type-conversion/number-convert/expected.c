#include "runtime.h"

int main(void) {
    TSC_INIT();
    const int32_t x = 42;
    const double f = (double)x;
    const int32_t back = (int32_t)f;
    tsc_out_i32(back);
    tsc_out_ch('\n');
    return 0;
}
