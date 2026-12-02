#include "runtime.h"

typedef struct { TscError _base; } AppError;
typedef struct { bool ok; union { int _dummy; AppError error; }; } Result_void_AppError;

Result_void_AppError ok_fn(void) {
    return (Result_void_AppError){.ok = true};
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
    Result_void_AppError _res_0 = ok_fn();
    if (!_res_0.ok) {
        (void)_res_0.error;
        tsc_out_str("error\n");
    }
    Result_void_AppError_free(&_res_0);
    tsc_out_str("done\n");
    return 0;
}
