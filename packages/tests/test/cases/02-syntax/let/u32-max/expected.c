#include "runtime.h"

int main(void) {
    TSC_INIT();
    uint32_t x = 4294967295U;
    tsc_out_u32(x);
    tsc_out_ch('\n');
    return 0;
}
