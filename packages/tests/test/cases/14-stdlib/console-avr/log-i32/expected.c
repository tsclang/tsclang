#include "runtime.h"

int main(void) {
    TSC_INIT();
    int32_t x = 42;
    tsc_out_i32((int32_t)(x));
    tsc_out_ch('\n');
    return 0;
}
