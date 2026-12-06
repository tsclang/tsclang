#include "runtime.h"

typedef struct { TscError _base; String url; } MyErr;
static MyErr MyErr_new(String msg, String url) { MyErr s = {0}; s._base.message = msg; tsc_string_retain(s._base.message); s.url = url; tsc_string_retain(s.url); return s; }

typedef struct { bool ok; union { int32_t value; MyErr error; }; } Result_i32_MyErr;
typedef struct { bool ok; union { int32_t value; TscError error; }; } Result_i32_TscError;

Result_i32_MyErr inner(void) {
    return (Result_i32_MyErr){.ok = false, .error = MyErr_new(STR_LIT("boom"), STR_LIT("srv"))};
}

static void MyErr_free(MyErr *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
    tsc_string_release(self->url);
}

Result_i32_TscError f(void) {
    MyErr _caught_0_0 = {0};
    Result_i32_MyErr _res_1 = inner();
    if (!_res_1.ok) {
        tsc_string_release(_res_1.error.url);
        return (Result_i32_TscError){.ok = false, .error = _res_1.error._base};
    }
    return (Result_i32_TscError){.ok = true, .value = _res_1.value};
    goto _catch_end_0;
    _catch_0_0:;
    return (Result_i32_TscError){.ok = false, .error = _caught_0_0._base};
    MyErr_free(&_caught_0_0);
    goto _catch_end_0;
    _catch_end_0:;
}

static void Result_i32_TscError_free(Result_i32_TscError *r) {
    if (!r->ok) {
        tsc_string_release(r->error.message);
    }
}

void _tsc_main(void) {
    Result_i32_TscError _res_2 = f();
    if (_res_2.ok) {
        const int32_t r = _res_2.value;
        tsc_out_i32(r);
        tsc_out_ch('\n');
    } else {
        TscError e = _res_2.error;
        tsc_out_string(e.message);
        tsc_out_ch('\n');
    }
    Result_i32_TscError_free(&_res_2);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
