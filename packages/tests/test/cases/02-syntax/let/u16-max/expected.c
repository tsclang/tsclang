#include "runtime.h"

int main(void) {
    TSC_INIT();
    uint16_t x = 65535U;
    tsc_out_u32((unsigned)x);
    tsc_out_ch('\n');
    return 0;
}
