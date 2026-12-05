#include "runtime.h"

typedef struct { TscError _base; String msg; } ErrA;
static ErrA ErrA_new(String msg) { ErrA s = {0}; s._base.message = msg; tsc_string_retain(s._base.message); return s; }

typedef struct { TscError _base; String msg; } ErrB;
static ErrB ErrB_new(String msg) { ErrB s = {0}; s._base.message = msg; tsc_string_retain(s._base.message); return s; }

typedef enum { _Err_ErrA = 0, _Err_ErrB = 1 } _ErrTag_ErrA_ErrB;
typedef struct {
    _ErrTag_ErrA_ErrB tag;
    union { ErrA _0; ErrB _1; };
} _ErrUnion_ErrA_ErrB;

typedef struct {
    bool ok;
    union { int32_t value; _ErrUnion_ErrA_ErrB error; };
} Result_i32_ErrA_ErrB;

Result_i32_ErrA_ErrB inner_i32(int32_t kind) {
    if (kind == 0) {
        _ErrUnion_ErrA_ErrB _err = {.tag = _Err_ErrA, ._0 = ErrA_new(STR_LIT("a"))};
        return (Result_i32_ErrA_ErrB){.ok = false, .error = _err};
    }
    _ErrUnion_ErrA_ErrB _err = {.tag = _Err_ErrB, ._1 = ErrB_new(STR_LIT("b"))};
    return (Result_i32_ErrA_ErrB){.ok = false, .error = _err};
}

static void ErrA_free(ErrA *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
    tsc_string_release(self->msg);
}

static void ErrB_free(ErrB *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
    tsc_string_release(self->msg);
}

static void Result_i32_ErrA_ErrB_free(Result_i32_ErrA_ErrB *r) {
    if (!r->ok) {
        switch (r->error.tag) {
            case _Err_ErrA: ErrA_free(&r->error._0); break;
            case _Err_ErrB: ErrB_free(&r->error._1); break;
            default: break;
        }
    }
}

void _tsc_main(void) {
    Result_i32_ErrA_ErrB _res_0 = inner_i32(1);
    if (_res_0.ok) {
        const int32_t v = _res_0.value;
        tsc_out_i32(v);
        tsc_out_ch('\n');
    } else {
        if (_res_0.error.tag == _Err_ErrB) {
            (void)_res_0.error._1;
            tsc_out_str("B-arm\n");
        } else if (_res_0.error.tag == _Err_ErrA) {
            (void)_res_0.error._0;
            tsc_out_str("A-arm\n");
        }
    }
    Result_i32_ErrA_ErrB_free(&_res_0);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
