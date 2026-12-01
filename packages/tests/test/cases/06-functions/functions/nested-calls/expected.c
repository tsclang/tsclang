#include "runtime.h"

int32_t square_i32(int32_t x) {
    return (int32_t)((uint32_t)x * (uint32_t)x);
}

int32_t addOne_i32(int32_t x) {
    return x + 1;
}

int main(void) {
    TSC_INIT();
    tsc_out_i32(square_i32(addOne_i32(3)));
    tsc_out_ch('\n');
    return 0;
}
