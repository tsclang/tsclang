#include "runtime.h"

int main(void) {
    TSC_INIT();
#line 1 "input.tsc"
    int32_t x = 1;
#line 2 "input.tsc"
    tsc_out_i32(x);
    tsc_out_ch('\n');
    return 0;
}
