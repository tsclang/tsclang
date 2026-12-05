#include "runtime.h"

typedef struct { TscError _base; } AppError;
typedef struct { bool ok; union { int32_t value; AppError error; }; } Result_i32_AppError;

static AppError AppError_new(String msg) {
    AppError self = {0};
    (self._base.message = msg, tsc_string_retain(self._base.message));
    return self;
}

Result_i32_AppError make_i32(int32_t tag) {
    if (tag == 0) {
        return (Result_i32_AppError){.ok = false, .error = AppError_new(STR_LIT("zero tag"))};
    }
    return (Result_i32_AppError){.ok = true, .value = tag + 41};
}

Result_i32_AppError run_i32(int32_t tag) {
    double v = 1.0;
    Result_i32_AppError _res_0 = make_i32(tag);
    if (!_res_0.ok) {
        return (Result_i32_AppError){.ok = false, .error = _res_0.error};
    }
    v = _res_0.value;
    return (Result_i32_AppError){.ok = true, .value = v};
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
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_strings());
    for (int32_t i = 0; i < 2; i++) {
        Result_i32_AppError _res_1 = run_i32(i);
        if (_res_1.ok) {
            const int32_t s = _res_1.value;
            tsc_out_i32(s);
            tsc_out_ch('\n');
        } else {
            AppError e = _res_1.error;
            tsc_out_string(e._base.message);
            tsc_out_ch('\n');
        }
        Result_i32_AppError_free(&_res_1);
    }
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
