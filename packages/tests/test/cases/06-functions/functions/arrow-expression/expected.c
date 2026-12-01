#include "runtime.h"

static int32_t _lambda_0_i32(void *_env, int32_t x) {
    return (int32_t)((uint32_t)x * (uint32_t)x);
}

int main(void) {
    TSC_INIT();
    tsc_closure square = {.env = NULL, .fn = (void*)_lambda_0_i32};
    tsc_out_i32(((int32_t (*)(void *, int32_t))square.fn)(square.env, 5));
    tsc_out_ch('\n');
    return 0;
}
