#include "runtime.h"

typedef struct { TscError _base; } ErrA;
static ErrA ErrA_new(String msg) { ErrA s = {0}; s._base.message = msg; tsc_string_retain(s._base.message); return s; }

typedef struct { TscError _base; } ErrB;
static ErrB ErrB_new(String msg) { ErrB s = {0}; s._base.message = msg; tsc_string_retain(s._base.message); return s; }

typedef enum { _Err_ErrA = 0, _Err_ErrB = 1 } _ErrTag_ErrA_ErrB;
typedef struct {
    _ErrTag_ErrA_ErrB tag;
    union { ErrA _0; ErrB _1; };
} _ErrUnion_ErrA_ErrB;

typedef struct {
    bool ok;
    union { int _dummy; _ErrUnion_ErrA_ErrB error; };
} Result_void_ErrA_ErrB;

Result_void_ErrA_ErrB fail(void) {
    _ErrUnion_ErrA_ErrB _err = {.tag = _Err_ErrA, ._0 = ErrA_new(STR_LIT("a"))};
    return (Result_void_ErrA_ErrB){.ok = false, .error = _err};
}

static void ErrA_free(ErrA *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

static void ErrB_free(ErrB *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

static void Result_void_ErrA_ErrB_free(Result_void_ErrA_ErrB *r) {
    if (!r->ok) {
        switch (r->error.tag) {
            case _Err_ErrA: ErrA_free(&r->error._0); break;
            case _Err_ErrB: ErrB_free(&r->error._1); break;
            default: break;
        }
    }
}

int main(void) {
    TSC_INIT();
    Result_void_ErrA_ErrB _res_0 = fail();
    if (!_res_0.ok) {
        tsc_out_str("caught\n");
    }
    Result_void_ErrA_ErrB_free(&_res_0);
    return 0;
}
