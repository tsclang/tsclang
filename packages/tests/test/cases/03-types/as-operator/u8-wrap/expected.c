#include "runtime.h"

int main(void) {
    TSC_INIT();
    const uint8_t x = (uint8_t)300;
    tsc_out_u32((unsigned)x);
    tsc_out_ch('\n');
    return 0;
}
