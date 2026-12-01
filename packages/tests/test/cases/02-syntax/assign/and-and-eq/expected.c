#include "runtime.h"

int main(void) {
    TSC_INIT();
    int32_t x = 1;
    { int32_t _tsc_lhs = x; x = (_tsc_lhs) ? 42 : _tsc_lhs; }
    tsc_out_i32(x);
    tsc_out_ch('\n');
    return 0;
}
