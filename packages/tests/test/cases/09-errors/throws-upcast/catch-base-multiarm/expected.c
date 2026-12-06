#include "runtime.h"

typedef struct { TscError _base; int32_t tag; } ErrA;
static ErrA ErrA_new(String msg, int32_t tag) { ErrA s = {0}; s._base.message = msg; tsc_string_retain(s._base.message); s.tag = tag; return s; }

typedef struct { TscError _base; String url; } MyErr;
static MyErr MyErr_new(String msg, String url) { MyErr s = {0}; s._base.message = msg; tsc_string_retain(s._base.message); s.url = url; tsc_string_retain(s.url); return s; }

typedef enum { _Err_ErrA = 0, _Err_MyErr = 1 } _ErrTag_ErrA_MyErr;
typedef struct {
    _ErrTag_ErrA_MyErr tag;
    union { ErrA _0; MyErr _1; };
} _ErrUnion_ErrA_MyErr;

typedef struct {
    bool ok;
    union { int32_t value; _ErrUnion_ErrA_MyErr error; };
} Result_i32_ErrA_MyErr;

Result_i32_ErrA_MyErr inner(void) {
    _ErrUnion_ErrA_MyErr _err = {.tag = _Err_MyErr, ._1 = MyErr_new(STR_LIT("http://x"), (String){0})};
    return (Result_i32_ErrA_MyErr){.ok = false, .error = _err};
}

static void ErrA_free(ErrA *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

static void MyErr_free(MyErr *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
    tsc_string_release(self->url);
}

static void Result_i32_ErrA_MyErr_free(Result_i32_ErrA_MyErr *r) {
    if (!r->ok) {
        switch (r->error.tag) {
            case _Err_ErrA: ErrA_free(&r->error._0); break;
            case _Err_MyErr: MyErr_free(&r->error._1); break;
            default: break;
        }
    }
}

void _tsc_main(void) {
    Result_i32_ErrA_MyErr _res_0 = inner();
    if (_res_0.ok) {
        const int32_t r = _res_0.value;
        tsc_out_i32(r);
        tsc_out_ch('\n');
    } else {
        if (_res_0.error.tag == _Err_ErrA) {
            ErrA e = _res_0.error._0;
            tsc_out_i32(e.tag);
            tsc_out_ch('\n');
        } else {
            TscError e = _res_0.error.tag == _Err_ErrA ? _res_0.error._0._base : _res_0.error._1._base;
            tsc_out_string(e.message);
            tsc_out_ch('\n');
        }
    }
    Result_i32_ErrA_MyErr_free(&_res_0);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
