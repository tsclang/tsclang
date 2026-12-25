#include "runtime.h"

typedef struct { TscError _base; } AppError;
typedef struct { TscError _base; } OtherErr;
typedef enum { _Err_AppError = 0, _Err_OtherErr = 1 } _ErrTag_AppError_OtherErr;
typedef struct {
    _ErrTag_AppError_OtherErr tag;
    union { AppError _0; OtherErr _1; };
} _ErrUnion_AppError_OtherErr;

typedef struct {
    bool ok;
    union { int _dummy; _ErrUnion_AppError_OtherErr error; };
} Result_void_AppError_OtherErr;
typedef struct { bool ok; union { int _dummy; OtherErr error; }; } Result_void_OtherErr;

static AppError AppError_new(String msg) {
    AppError self = {0};
    (self._base.message = msg, tsc_string_retain(self._base.message));
    return self;
}

static OtherErr OtherErr_new(String msg) {
    OtherErr self = {0};
    (self._base.message = msg, tsc_string_retain(self._base.message));
    return self;
}

Result_void_AppError_OtherErr failU_bool(bool a) {
    if (a) {
        _ErrUnion_AppError_OtherErr _err = {.tag = _Err_AppError, ._0 = AppError_new(STR_LIT("boom"))};
        return (Result_void_AppError_OtherErr){.ok = false, .error = _err};
    } else {
        _ErrUnion_AppError_OtherErr _err = {.tag = _Err_OtherErr, ._1 = OtherErr_new(STR_LIT("bam"))};
        return (Result_void_AppError_OtherErr){.ok = false, .error = _err};
    }
    return (Result_void_AppError_OtherErr){.ok = true};
}

static void AppError_free(AppError *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

static void OtherErr_free(OtherErr *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

static void Result_void_AppError_OtherErr_free(Result_void_AppError_OtherErr *r) {
    if (!r->ok) {
        switch (r->error.tag) {
            case _Err_AppError: AppError_free(&r->error._0); break;
            case _Err_OtherErr: OtherErr_free(&r->error._1); break;
            default: break;
        }
    }
}

Result_void_OtherErr relay_bool(bool a) {
    AppError _caught_0_0 = {0};
    Result_void_AppError_OtherErr _res_1 = failU_bool(a);
    tsc_out_str("cleanup\n");
    if (!_res_1.ok) {
        if (_res_1.error.tag == _Err_AppError) {
            _caught_0_0 = _res_1.error._0;
            goto _catch_0_0;
        }
    }
    if (!_res_1.ok) {
        return (Result_void_OtherErr){.ok = false, .error = _res_1.error._1};
    }
    Result_void_AppError_OtherErr_free(&_res_1);
    goto _catch_end_0;
    _catch_0_0:;
    tsc_out_string(_caught_0_0._base.message);
    tsc_out_ch('\n');
    AppError_free(&_caught_0_0);
    goto _catch_end_0;
    _catch_end_0:;
    return (Result_void_OtherErr){.ok = true};
}

static void Result_void_OtherErr_free(Result_void_OtherErr *r) {
    if (!r->ok) {
        OtherErr_free(&r->error);
    }
}

int main(void) {
    TSC_INIT();
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_strings());
    for (int32_t i = 0; i < 2; i++) {
        Result_void_OtherErr _res_2 = relay_bool(fmod(i, 2) == 0);
        if (!_res_2.ok) {
            OtherErr e = _res_2.error;
            tsc_out_string(e._base.message);
            tsc_out_ch('\n');
        }
        Result_void_OtherErr_free(&_res_2);
    }
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
