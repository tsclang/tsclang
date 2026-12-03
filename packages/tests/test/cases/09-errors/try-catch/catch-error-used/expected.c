#include "runtime.h"

typedef struct { bool ok; union { int32_t value; TscError error; }; } Result_i32_TscError;

Result_i32_TscError make(void) {
    return (Result_i32_TscError){.ok = false, .error = (TscError){ .message = STR_LIT("oops") }};
}

static void Result_i32_TscError_free(Result_i32_TscError *r) {
    if (!r->ok) {
        tsc_string_release(r->error.message);
    }
}

void _tsc_main(void) {
    Result_i32_TscError _res_0 = make();
    if (_res_0.ok) {
        const int32_t v = _res_0.value;
        tsc_out_i32(v);
        tsc_out_ch('\n');
    } else {
        TscError e = _res_0.error;
        tsc_out_string(e.message);
        tsc_out_ch('\n');
    }
    Result_i32_TscError_free(&_res_0);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
