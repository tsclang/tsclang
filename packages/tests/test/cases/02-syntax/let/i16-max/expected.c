#include "runtime.h"

int main(void) {
    TSC_INIT();
    int16_t x = 32767;
    tsc_out_i32((int32_t)x);
    tsc_out_ch('\n');
    return 0;
}
