#include "runtime.h"

typedef struct { TscError _base; } AppError;
static AppError AppError_new(String msg) { AppError s = {0}; s._base.message = msg; tsc_string_retain(s._base.message); return s; }

typedef struct { bool ok; union { int _dummy; AppError error; }; } Result_void_AppError;

Result_void_AppError fail(void) {
    return (Result_void_AppError){.ok = false, .error = AppError_new(STR_LIT("boom"))};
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
    Result_void_AppError _res_0 = fail();
    if (!_res_0.ok) {
        (void)_res_0.error;
        tsc_out_str("caught\n");
    }
    Result_void_AppError_free(&_res_0);
    tsc_out_str("finally\n");
    return 0;
}
