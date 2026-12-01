#include "runtime.h"

int main(void) {
    TSC_INIT();
    int32_t localOnly = 5;
    tsc_out_i32(localOnly);
    tsc_out_ch('\n');
    return 0;
}
