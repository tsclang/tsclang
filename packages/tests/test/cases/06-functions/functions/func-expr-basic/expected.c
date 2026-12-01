#include "runtime.h"

static int32_t _lambda_0_i32(void *_env) {
    return 42;
}

int main(void) {
    TSC_INIT();
    tsc_closure f = {.env = NULL, .fn = (void*)_lambda_0_i32};
    tsc_out_i32(((int32_t (*)(void *))f.fn)(f.env));
    tsc_out_ch('\n');
    return 0;
}
