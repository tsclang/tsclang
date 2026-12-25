#include "runtime.h"

typedef struct { TscError _base; } AppError;
typedef struct { bool ok; union { int _dummy; AppError error; }; } Result_void_AppError;

static AppError AppError_new(String msg) {
    AppError self = {0};
    (self._base.message = msg, tsc_string_retain(self._base.message));
    return self;
}

Result_void_AppError fail_string(String p) {
    return (Result_void_AppError){.ok = false, .error = AppError_new(p)};
}

static void AppError_free(AppError *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

void _tsc_main(void) {
    int32_t i = 1;
    AppError _caught_0_0 = {0};
    if (i == 1) {
        Result_void_AppError _res_1 = fail_string(STR_LIT("boom"));
        if (!_res_1.ok) {
            _caught_0_0 = _res_1.error;
            goto _catch_0_0;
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
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
