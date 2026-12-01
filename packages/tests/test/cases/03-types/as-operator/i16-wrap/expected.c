#include "runtime.h"

int main(void) {
    TSC_INIT();
    const int8_t x = (int8_t)1000;
    tsc_out_i32((int32_t)x);
    tsc_out_ch('\n');
    return 0;
}
