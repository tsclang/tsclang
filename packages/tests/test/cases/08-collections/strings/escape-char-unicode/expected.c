#include "runtime.h"

int main(void) {
    TSC_INIT();
    const uint8_t a = 65U;
    const uint8_t b = 66U;
    const uint8_t c = 10U;
    tsc_out_u32((unsigned)a);
    tsc_out_ch('\n');
    tsc_out_u32((unsigned)b);
    tsc_out_ch('\n');
    tsc_out_u32((unsigned)c);
    tsc_out_ch('\n');
    return 0;
}
