#include "runtime.h"

static int32_t _lambda_0_i32(void *_env, int32_t x) {
    if (x < 0) {
        return -x;
    }
    return x;
}

int main(void) {
    TSC_INIT();
    tsc_closure abs = {.env = NULL, .fn = (void*)_lambda_0_i32};
    tsc_out_i32(((int32_t (*)(void *, int32_t))abs.fn)(abs.env, -7));
    tsc_out_ch('\n');
    return 0;
}
