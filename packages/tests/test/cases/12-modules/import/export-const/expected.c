#include "runtime.h"

static const int32_t constants_MAX = 100;

static const int32_t constants_MIN = 0;

int main(void) {
    TSC_INIT();
    tsc_out_i32(constants_MAX);
    tsc_out_ch('\n');
    tsc_out_i32(constants_MIN);
    tsc_out_ch('\n');
    return 0;
}
