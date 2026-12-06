#include "runtime_nes.h"

int main(void) {
    TSC_INIT();
    const int16_t x = 0xFF;
    tsc_out_i16(x);
    tsc_out_ch('\n');
    return 0;
}
