#include "runtime.h"

int main(void) {
    TSC_INIT();
    uint8_t x = 255U;
    tsc_out_u32((unsigned)x);
    tsc_out_ch('\n');
    return 0;
}
