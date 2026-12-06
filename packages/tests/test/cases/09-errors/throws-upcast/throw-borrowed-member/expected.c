#include "runtime.h"

typedef struct { TscError _base; String url; } MyErr;
static MyErr MyErr_new(String msg, String url) { MyErr s = {0}; s._base.message = msg; tsc_string_retain(s._base.message); s.url = url; tsc_string_retain(s.url); return s; }

typedef struct { MyErr err; } Box;
typedef struct { bool ok; union { int32_t value; TscError error; }; } Result_i32_TscError;

static void MyErr_free(MyErr *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
    tsc_string_release(self->url);
}

static void Box_free(Box *self) {
    if (!self) return;
    MyErr_free(&self->err);
}

Result_i32_TscError f_Box(Box box) {
    TscError _up_0 = box.err._base;
    tsc_string_retain(_up_0.message);
    Box_free(&box);
    return (Result_i32_TscError){.ok = false, .error = _up_0};
}

static void Result_i32_TscError_free(Result_i32_TscError *r) {
    if (!r->ok) {
        tsc_string_release(r->error.message);
    }
}

void _tsc_main(void) {
    Box b = {0};
    { MyErr _tsc_tmp = MyErr_new(STR_LIT("boom"), STR_LIT("srv")); MyErr_free(&b.err); b.err = _tsc_tmp; }
    Result_i32_TscError _res_1 = f_Box(b);
    if (_res_1.ok) {
        const int32_t r = _res_1.value;
        tsc_out_i32(r);
        tsc_out_ch('\n');
    b = (Box){0};
    } else {
        TscError e = _res_1.error;
        tsc_out_string(e.message);
        tsc_out_ch('\n');
    }
    Result_i32_TscError_free(&_res_1);
    Box_free(&b);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
