#include "runtime.h"

int main(void) {
    TSC_INIT();
    const int32_t a = 3;
    const int32_t b = 1;
    const int32_t c = 7;
    int32_t _min_0 = a;
    if (b < _min_0) _min_0 = b;
    if (c < _min_0) _min_0 = c;
    tsc_out_i32(_min_0);
    tsc_out_ch('\n');
    int32_t _max_1 = a;
    if (b > _max_1) _max_1 = b;
    if (c > _max_1) _max_1 = c;
    tsc_out_i32(_max_1);
    tsc_out_ch('\n');
    return 0;
}
