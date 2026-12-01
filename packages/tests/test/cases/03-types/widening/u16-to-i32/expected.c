#include "runtime.h"

int main(void) {
    TSC_INIT();
    const uint16_t a = 60000U;
    const int32_t b = a;
    tsc_out_i32(b);
    tsc_out_ch('\n');
    return 0;
}
