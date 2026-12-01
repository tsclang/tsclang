#include "runtime.h"

int main(void) {
    TSC_INIT();
    const int32_t MAX = 100;
    tsc_out_i32(MAX);
    tsc_out_ch('\n');
    return 0;
}
