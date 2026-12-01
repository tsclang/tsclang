#include "runtime.h"

int16_t add_i16_i16(int16_t a, int16_t b) {
    return (int16_t)((uint16_t)a + (uint16_t)b);
}

int main(void) {
    TSC_INIT();
    const int16_t x = 15;
    const int16_t y = 25;
    tsc_out_i32((int32_t)add_i16_i16(x, y));
    tsc_out_ch('\n');
    return 0;
}
