#include "runtime.h"

int main(void) {
    TSC_INIT();
    const int32_t a = 0777;
    const uint16_t b = (uint16_t)a;
    tsc_out_u32((unsigned)b);
    tsc_out_ch('\n');
    return 0;
}
