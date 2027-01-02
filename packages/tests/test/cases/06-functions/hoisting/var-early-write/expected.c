#include "runtime.h"

int32_t f(void) {
    int32_t x = 0;
    x = 7;
    x = 5;
    return x;
}

int main(void) {
    TSC_INIT();
    tsc_out_i32(f());
    tsc_out_ch('\n');
    return 0;
}
