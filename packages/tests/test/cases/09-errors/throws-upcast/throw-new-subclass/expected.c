#include "runtime.h"

typedef struct { TscError _base; } MyErr;
static MyErr MyErr_new(String msg) { MyErr s = {0}; s._base.message = msg; tsc_string_retain(s._base.message); return s; }

typedef struct { bool ok; union { int32_t value; TscError error; }; } Result_i32_TscError;

Result_i32_TscError outer(void) {
    MyErr _up_0 = MyErr_new(STR_LIT("boom"));
    return (Result_i32_TscError){.ok = false, .error = _up_0._base};
}

static void Result_i32_TscError_free(Result_i32_TscError *r) {
    if (!r->ok) {
        tsc_string_release(r->error.message);
    }
}

void _tsc_main(void) {
    Result_i32_TscError _res_1 = outer();
    if (_res_1.ok) {
        const int32_t r = _res_1.value;
        tsc_out_i32(r);
        tsc_out_ch('\n');
    } else {
        TscError e = _res_1.error;
        tsc_out_string(e.message);
        tsc_out_ch('\n');
    }
    Result_i32_TscError_free(&_res_1);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
