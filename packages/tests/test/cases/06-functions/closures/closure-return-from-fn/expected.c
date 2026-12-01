#include "runtime.h"

static double n;
static double m;

static int32_t _lambda_0_i32(void *_env) {
    return n;
}

static int32_t _lambda_1_i32(void *_env) {
    return m;
}

static double n = 5.0;

static double m = 10.0;

int main(void) {
    TSC_INIT();
    tsc_closure add5 = {.env = NULL, .fn = (void*)_lambda_0_i32};
    tsc_closure add10 = {.env = NULL, .fn = (void*)_lambda_1_i32};
    tsc_out_i32(((int32_t (*)(void *))add5.fn)(add5.env));
    tsc_out_ch('\n');
    tsc_out_i32(((int32_t (*)(void *))add10.fn)(add10.env));
    tsc_out_ch('\n');
    return 0;
}
