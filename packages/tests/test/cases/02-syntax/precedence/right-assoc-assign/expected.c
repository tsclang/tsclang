#include "runtime.h"

int main(void) {
    TSC_INIT();
    int32_t a = 0;
    int32_t b = 0;
    a = b = 5;
    tsc_out_i32(a);
    tsc_out_ch('\n');
    return 0;
}
