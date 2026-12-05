#include "runtime.h"

typedef struct { TscError _base; } AppError;
typedef struct { bool ok; union { int32_t value; AppError error; }; } Result_i32_AppError;

static AppError AppError_new(String msg) {
    AppError self = {0};
    (self._base.message = msg, tsc_string_retain(self._base.message));
    return self;
}

Result_i32_AppError ok_fn(void) {
    return (Result_i32_AppError){.ok = true, .value = 42};
}

static void AppError_free(AppError *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

static void Result_i32_AppError_free(Result_i32_AppError *r) {
    if (!r->ok) {
        AppError_free(&r->error);
    }
}

int main(void) {
    TSC_INIT();
    Result_i32_AppError _res_0 = ok_fn();
    if (_res_0.ok) {
        const int32_t x = _res_0.value;
        tsc_out_i32(x);
        tsc_out_ch('\n');
    } else {
        (void)_res_0.error;
        tsc_out_str("error\n");
    }
    Result_i32_AppError_free(&_res_0);
    return 0;
}
