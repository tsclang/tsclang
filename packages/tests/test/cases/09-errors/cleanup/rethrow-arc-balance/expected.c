#include "runtime.h"

typedef struct { TscError _base; } AppError;
typedef struct { bool ok; union { int _dummy; AppError error; }; } Result_void_AppError;

static AppError AppError_new(String msg) {
    AppError self = {0};
    (self._base.message = msg, tsc_string_retain(self._base.message));
    return self;
}

Result_void_AppError work(void) {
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

Result_void_AppError mid(void) {
    Result_void_AppError _res_0 = work();
    if (!_res_0.ok) {
        AppError e = _res_0.error;
        return (Result_void_AppError){.ok = false, .error = e};
    }
    Result_void_AppError_free(&_res_0);
    return (Result_void_AppError){.ok = true};
}

int main(void) {
    TSC_INIT();
    (void)printf("start=%u\n", (unsigned)tsc_debug_live_strings());
    Result_void_AppError _res_1 = mid();
    if (!_res_1.ok) {
        AppError e = _res_1.error;
        tsc_out_string(e._base.message);
        tsc_out_ch('\n');
    }
    Result_void_AppError_free(&_res_1);
    (void)printf("end=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
