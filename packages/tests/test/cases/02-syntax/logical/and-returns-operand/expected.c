#include "runtime.h"

int main(void) {
    TSC_INIT();
    double _tsc_lhs_0 = 1;
    int32_t x = (_tsc_lhs_0) ? 42 : _tsc_lhs_0;
    tsc_out_i32(x);
    tsc_out_ch('\n');
    return 0;
}
