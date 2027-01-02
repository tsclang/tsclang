#include "runtime.h"

int32_t f(void) {
    int32_t i = 0;
    for (i = 0; i < 3; i++) {
    }
    return i;
}

int main(void) {
    TSC_INIT();
    tsc_out_i32(f());
    tsc_out_ch('\n');
    return 0;
}
