#include "runtime.h"

volatile uint8_t reg = 0xFF;

int main(void) {
    TSC_INIT();
    const uint8_t v = reg;
    tsc_out_u32((unsigned)v);
    tsc_out_ch('\n');
    return 0;
}
