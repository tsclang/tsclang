#include "runtime.h"

int main(void) {
    TSC_INIT();
    const uint8_t a = 200U;
    const int16_t b = a;
    tsc_out_i32((int32_t)b);
    tsc_out_ch('\n');
    return 0;
}
