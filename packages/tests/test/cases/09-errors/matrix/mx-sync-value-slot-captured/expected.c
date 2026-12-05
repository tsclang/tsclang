#include "runtime.h"

typedef struct { TscError _base; } AppError;
typedef struct { bool ok; union { String value; AppError error; }; } Result_string_AppError;

static AppError AppError_new(String msg) {
    AppError self = {0};
    (self._base.message = msg, tsc_string_retain(self._base.message));
    return self;
}

Result_string_AppError make_string(String tag) {
    return (Result_string_AppError){.ok = true, .value = tsc_string_concat(STR_LIT("built: "), tag)};
}

static void AppError_free(AppError *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

static void Result_string_AppError_free(Result_string_AppError *r) {
    if (!r->ok) {
        AppError_free(&r->error);
    }
}

int main(void) {
    TSC_INIT();
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_strings());
    for (int32_t i = 0; i < 3; i++) {
        String v = STR_LIT("");
        Result_string_AppError _res_0 = make_string(STR_LIT("a.txt"));
        if (_res_0.ok) {
            tsc_string_release(v);
            v = _res_0.value;
        } else {
            AppError e = _res_0.error;
            tsc_out_string(e._base.message);
            tsc_out_ch('\n');
        }
        Result_string_AppError_free(&_res_0);
        tsc_out_string(v);
        tsc_out_ch('\n');
        tsc_string_release(v);
    }
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
