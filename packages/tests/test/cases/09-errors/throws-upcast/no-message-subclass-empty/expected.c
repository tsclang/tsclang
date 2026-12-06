#include "runtime.h"

typedef struct { TscError _base; String url; int32_t code; } MyErr;
static MyErr MyErr_new(String url, int32_t code) { MyErr s = {0}; s.url = url; tsc_string_retain(s.url); s.code = code; return s; }

typedef struct { bool ok; union { int32_t value; MyErr error; }; } Result_i32_MyErr;
typedef struct { bool ok; union { int32_t value; TscError error; }; } Result_i32_TscError;

Result_i32_MyErr inner(void) {
    return (Result_i32_MyErr){.ok = false, .error = MyErr_new(STR_LIT("boom"), 7)};
}

Result_i32_TscError outer(void) {
    Result_i32_MyErr _res_0 = inner();
    if (!_res_0.ok) {
        tsc_string_release(_res_0.error.url);
        return (Result_i32_TscError){.ok = false, .error = _res_0.error._base};
    }
    const int32_t v = _res_0.value;
    return (Result_i32_TscError){.ok = true, .value = v + 1};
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
