#include "runtime.h"

typedef struct { TscError _base; } AppError;
typedef struct { bool ok; union { int _dummy; AppError error; }; } Result_void_AppError;

static AppError AppError_new(String msg) {
    AppError self = {0};
    self._base.message = msg;
    return self;
}

Result_void_AppError fail_string(String path) {
    return (Result_void_AppError){.ok = false, .error = AppError_new(tsc_string_concat(STR_LIT("cannot open: "), path))};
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

Result_void_AppError relay_string(String path) {
    Result_void_AppError _res_0 = fail_string(path);
    if (!_res_0.ok) {
        AppError e = _res_0.error;
        tsc_out_string(e._base.message);
        tsc_out_ch('\n');
        AppError _thrown_1 = AppError_new(tsc_string_concat(STR_LIT("second: "), path));
        Result_void_AppError_free(&_res_0);
        return (Result_void_AppError){.ok = false, .error = _thrown_1};
    }
    Result_void_AppError_free(&_res_0);
    return (Result_void_AppError){.ok = true};
}

int main(void) {
    TSC_INIT();
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_strings());
    for (int32_t i = 0; i < 3; i++) {
        Result_void_AppError _res_2 = relay_string(STR_LIT("a.txt"));
        if (!_res_2.ok) {
            AppError e = _res_2.error;
            tsc_out_string(e._base.message);
            tsc_out_ch('\n');
        }
        Result_void_AppError_free(&_res_2);
    }
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
