#include "runtime.h"

static int32_t _nested_1_inner(void *_env) {
    int32_t v = 0;
    int32_t out = v;
    v = 7;
    return (int32_t)((uint32_t)out + (uint32_t)v);
}

int32_t outer(void) {
    tsc_closure inner = {.env = NULL, .fn = (void*)_nested_1_inner};
    return ((int32_t (*)(void *))inner.fn)(inner.env);
}

int main(void) {
    TSC_INIT();
    tsc_out_i32(outer());
    tsc_out_ch('\n');
    return 0;
}
