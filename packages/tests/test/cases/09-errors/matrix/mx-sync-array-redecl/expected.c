#include "runtime.h"

typedef struct { TscError _base; } AppError;
typedef struct { int32_t v; } Box;
typedef struct { bool ok; union { int _dummy; AppError error; }; } Result_void_AppError;
typedef struct { Box *data; size_t length; size_t capacity; } Array_Box;

static AppError AppError_new(String msg) {
    AppError self = {0};
    (self._base.message = msg, tsc_string_retain(self._base.message));
    return self;
}

Result_void_AppError fail(void) {
    return (Result_void_AppError){.ok = false, .error = AppError_new(STR_LIT("boom"))};
}

Result_void_AppError demo(void) {
    Result_void_AppError _result = {0};
    Array_Box arr = {0};
    tsc_out_u64((uint64_t)arr.length);
    tsc_out_ch('\n');
    Result_void_AppError _res_0 = fail();
    if (!_res_0.ok) {
        _result = (Result_void_AppError){.ok = false, .error = _res_0.error};
        goto cleanup;
    }
        _result = (Result_void_AppError){.ok = true};
        goto cleanup;
    cleanup:
        return _result;
}

static void AppError_free(AppError *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

static void Result_void_AppError_free(Result_void_AppError *r) {
    if (!r->ok) {
        AppError_free(&r->error);
    }
}

int main(void) {
    TSC_INIT();
    Result_void_AppError _res_1 = demo();
    if (!_res_1.ok) {
        AppError e = _res_1.error;
        tsc_out_string(e._base.message);
        tsc_out_ch('\n');
    }
    Result_void_AppError_free(&_res_1);
    return 0;
}
