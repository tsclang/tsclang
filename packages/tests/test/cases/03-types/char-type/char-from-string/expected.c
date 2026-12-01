#include "runtime.h"

int main(void) {
    TSC_INIT();
    const char a = 65;
    const char b = 66U;
    const uint8_t c = 67U;
    tsc_out_ch(a);
    tsc_out_ch('\n');
    tsc_out_ch(b);
    tsc_out_ch('\n');
    tsc_out_u32((unsigned)c);
    tsc_out_ch('\n');
    return 0;
}
