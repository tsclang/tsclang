#include "runtime.h"

int main(void) {
    TSC_INIT();
    tsc_out_str("start\n");
    const int32_t x = 42;
    tsc_out_i32(x);
    tsc_out_ch('\n');
    return 0;
}
