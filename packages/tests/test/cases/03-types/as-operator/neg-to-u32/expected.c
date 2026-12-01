#include "runtime.h"

int main(void) {
    TSC_INIT();
    const uint32_t x = (uint32_t)-1;
    tsc_out_u32(x);
    tsc_out_ch('\n');
    return 0;
}
