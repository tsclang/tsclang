#include "runtime.h"

int main(void) {
    TSC_INIT();
    const uint32_t mask = 0xFFFFFFFFU;
    const uint16_t flags = 0b10100101U;
    tsc_out_u32(mask);
    tsc_out_ch('\n');
    tsc_out_u32((unsigned)flags);
    tsc_out_ch('\n');
    return 0;
}
