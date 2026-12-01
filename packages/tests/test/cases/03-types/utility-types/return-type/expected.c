#include "runtime.h"

int32_t getAge(void) {
    return 42;
}

int main(void) {
    TSC_INIT();
    const int32_t x = 10;
    tsc_out_i32(x);
    tsc_out_ch('\n');
    return 0;
}
