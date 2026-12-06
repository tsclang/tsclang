#include "runtime.h"

typedef struct { TscError _base; } ErrA;
typedef struct { TscError _base; String url; } MyErr;
static MyErr MyErr_new(String msg, String url) { MyErr s = {0}; s._base.message = msg; tsc_string_retain(s._base.message); s.url = url; tsc_string_retain(s.url); return s; }

typedef enum { _Err_ErrA = 0, _Err_TscError = 1 } _ErrTag_ErrA_TscError;
typedef struct {
    _ErrTag_ErrA_TscError tag;
    union { ErrA _0; TscError _1; };
} _ErrUnion_ErrA_TscError;

typedef struct {
    bool ok;
    union { int32_t value; _ErrUnion_ErrA_TscError error; };
} Result_i32_ErrA_TscError;

static void MyErr_free(MyErr *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
    tsc_string_release(self->url);
}

Result_i32_ErrA_TscError f(void) {
    MyErr e = MyErr_new(STR_LIT("boom"), STR_LIT("u"));
    MyErr _up_0 = e;
    tsc_string_release(_up_0.url);
    _ErrUnion_ErrA_TscError _thrown_1 = {.tag = _Err_TscError, ._1 = _up_0._base};
    return (Result_i32_ErrA_TscError){.ok = false, .error = _thrown_1};
}

static void ErrA_free(ErrA *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

static void Result_i32_ErrA_TscError_free(Result_i32_ErrA_TscError *r) {
    if (!r->ok) {
        switch (r->error.tag) {
            case _Err_ErrA: ErrA_free(&r->error._0); break;
            case _Err_TscError: tsc_string_release(r->error._1.message); break;
            default: break;
        }
    }
}

void _tsc_main(void) {
    Result_i32_ErrA_TscError _res_2 = f();
    if (_res_2.ok) {
        const int32_t r = _res_2.value;
        tsc_out_i32(r);
        tsc_out_ch('\n');
    } else {
        if (_res_2.error.tag == _Err_ErrA) {
            (void)_res_2.error._0;
            tsc_out_str("A\n");
        } else if (_res_2.error.tag == _Err_TscError) {
            TscError e = _res_2.error._1;
            tsc_out_string(e.message);
            tsc_out_ch('\n');
        }
    }
    Result_i32_ErrA_TscError_free(&_res_2);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
