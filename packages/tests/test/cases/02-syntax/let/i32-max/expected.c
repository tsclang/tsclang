#include "runtime.h"

int main(void) {
    TSC_INIT();
    int32_t x = 2147483647;
    tsc_out_i32(x);
    tsc_out_ch('\n');
    return 0;
}
