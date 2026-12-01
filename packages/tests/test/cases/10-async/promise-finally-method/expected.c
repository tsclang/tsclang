#include "runtime.h"

static void _lambda_0_void(void *_env) {
    tsc_out_str("done\n");
}

static void _lambda_0_void_adapter(void) {
    _lambda_0_void(((void *)0));
}

typedef struct { bool _done; int32_t _result; bool _ok; int32_t _error; } Promise_i32;

int main(void) {
    TSC_INIT();
    const Promise_i32 p = { ._done = true, ._result = 42, ._ok = true };
    _lambda_0_void_adapter();
    const Promise_i32 p2 = p;
    tsc_out_i32(p2._result);
    tsc_out_ch('\n');
    return 0;
}
