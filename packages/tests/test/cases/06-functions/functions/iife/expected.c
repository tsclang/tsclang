#include "runtime.h"

static double _lambda_0_f64(void *_env, int32_t x) {
    return x * 3;
}

int main(void) {
    TSC_INIT();
    const int32_t result = _lambda_0_f64(((void *)0), 7);
    tsc_out_i32(result);
    tsc_out_ch('\n');
    return 0;
}
