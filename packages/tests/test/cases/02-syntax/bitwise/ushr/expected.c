#include "runtime.h"

int main(void) {
    TSC_INIT();
    const int32_t x = -1;
    tsc_out_i32((int32_t)((uint32_t)x >> 28));
    tsc_out_ch('\n');
    return 0;
}
