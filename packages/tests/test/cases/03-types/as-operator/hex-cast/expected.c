#include "runtime.h"

int main(void) {
    TSC_INIT();
    const int32_t a = 0xFF;
    const int64_t b = (int64_t)a;
    const uint8_t c = (uint8_t)0xFF;
    tsc_out_i64(b);
    tsc_out_ch('\n');
    tsc_out_u32((unsigned)c);
    tsc_out_ch('\n');
    return 0;
}
