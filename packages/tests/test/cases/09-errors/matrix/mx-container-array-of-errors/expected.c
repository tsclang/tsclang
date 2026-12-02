#include "runtime.h"

typedef struct { TscError _base; } AppError;
static AppError AppError_new(String msg) { AppError s = {0}; s._base.message = msg; return s; }

typedef struct { bool ok; union { int _dummy; AppError error; }; } Result_void_AppError;
typedef struct { AppError *data; size_t length; size_t capacity; } Array_AppError;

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

void collect(void) {
    Array_AppError errs = {.data = NULL, .length = 0, .capacity = 0};
    for (int32_t i = 0; i < 3; i++) {
        Result_void_AppError _res_0 = fail_string(STR_LIT("a.txt"));
        if (!_res_0.ok) {
            AppError e = _res_0.error;
            errs.data[errs.length] = e;
        }
        Result_void_AppError_free(&_res_0);
    }
    tsc_out_string(tsc_array_get_checked_AppError(errs, 0).message);
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_strings());
    collect();
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
