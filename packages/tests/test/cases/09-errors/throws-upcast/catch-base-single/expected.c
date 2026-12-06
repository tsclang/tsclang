#include "runtime.h"

typedef struct { TscError _base; String url; int32_t code; } MyErr;
static MyErr MyErr_new(String url, int32_t code) { MyErr s = {0}; s.url = url; tsc_string_retain(s.url); s.code = code; return s; }

typedef struct { bool ok; union { int32_t value; MyErr error; }; } Result_i32_MyErr;

Result_i32_MyErr inner(void) {
    return (Result_i32_MyErr){.ok = false, .error = MyErr_new(STR_LIT("boom"), 7)};
}

static void MyErr_free(MyErr *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
    tsc_string_release(self->url);
}

static void Result_i32_MyErr_free(Result_i32_MyErr *r) {
    if (!r->ok) {
        MyErr_free(&r->error);
    }
}

void _tsc_main(void) {
    Result_i32_MyErr _res_0 = inner();
    if (_res_0.ok) {
        const int32_t r = _res_0.value;
        tsc_out_i32(r);
        tsc_out_ch('\n');
    } else {
        TscError e = _res_0.error._base;
        tsc_out_string(e.message);
        tsc_out_ch('\n');
    }
    Result_i32_MyErr_free(&_res_0);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
