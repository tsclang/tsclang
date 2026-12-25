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

Result_void_AppError_OtherErr failU_string_bool(String p, bool a) {
    if (a) {
        _ErrUnion_AppError_OtherErr _err = {.tag = _Err_AppError, ._0 = AppError_new(p)};
        return (Result_void_AppError_OtherErr){.ok = false, .error = _err};
    }
    _ErrUnion_AppError_OtherErr _err = {.tag = _Err_OtherErr, ._1 = OtherErr_new(p)};
    return (Result_void_AppError_OtherErr){.ok = false, .error = _err};
}

static void AppError_free(AppError *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

Result_void_OtherErr relay_bool(bool a) {
    int32_t i = 1;
    AppError _caught_0_0 = {0};
    if (i == 1) {
        Result_void_AppError_OtherErr _res_1 = failU_string_bool(STR_LIT("boom"), a);
        if (!_res_1.ok) {
            if (_res_1.error.tag == _Err_AppError) {
                _caught_0_0 = _res_1.error._0;
                goto _catch_0_0;
            }
        }
        if (!_res_1.ok) {
            return (Result_void_OtherErr){.ok = false, .error = _res_1.error._1};
        }
    }
    tsc_out_str("unreachable\n");
    goto _catch_end_0;
    _catch_0_0:;
    tsc_out_string(_caught_0_0._base.message);
    tsc_out_ch('\n');
    AppError_free(&_caught_0_0);
    goto _catch_end_0;
    _catch_end_0:;
    return (Result_void_OtherErr){.ok = true};
}

static void OtherErr_free(OtherErr *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

static void Result_void_OtherErr_free(Result_void_OtherErr *r) {
    if (!r->ok) {
        OtherErr_free(&r->error);
    }
}

void _tsc_main(void) {
    Result_void_OtherErr _res_2 = relay_bool(false);
    if (!_res_2.ok) {
        OtherErr e = _res_2.error;
        tsc_out_str("relay: ");
        tsc_out_string(e._base.message);
        tsc_out_ch('\n');
    }
    Result_void_OtherErr_free(&_res_2);
    Result_void_OtherErr _res_3 = relay_bool(true);
    if (!_res_3.ok) {
        (void)_res_3.error;
        tsc_out_str("no\n");
    }
    Result_void_OtherErr_free(&_res_3);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
