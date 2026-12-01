#include "runtime.h"

int main(void) {
    TSC_INIT();
    const int32_t z = 30;
    tsc_out_i32(z);
    tsc_out_ch('\n');
    return 0;
}
