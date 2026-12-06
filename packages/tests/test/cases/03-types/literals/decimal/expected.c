#include "runtime.h"

int main(void) {
    TSC_INIT();
    tsc_out_i32(42);
    tsc_out_ch('\n');
    tsc_out_i32(0);
    tsc_out_ch('\n');
    tsc_out_i32(-1);
    tsc_out_ch('\n');
    return 0;
}
