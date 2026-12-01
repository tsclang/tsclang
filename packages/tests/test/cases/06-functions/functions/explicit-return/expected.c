#include "runtime.h"

int32_t max_i32_i32(int32_t a, int32_t b) {
    if (a > b) {
        return a;
    }
    return b;
}

int main(void) {
    TSC_INIT();
    tsc_out_i32(max_i32_i32(3, 7));
    tsc_out_ch('\n');
    return 0;
}
