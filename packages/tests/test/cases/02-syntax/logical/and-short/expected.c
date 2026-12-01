#include "runtime.h"

int main(void) {
    TSC_INIT();
    int32_t x = 0;
    const bool r = false && (x = 1);
    tsc_out_i32(x);
    tsc_out_ch('\n');
    return 0;
}
