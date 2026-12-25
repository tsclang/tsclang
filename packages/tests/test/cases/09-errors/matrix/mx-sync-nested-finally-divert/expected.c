#include "runtime.h"

typedef struct { TscError _base; } AppError;
typedef struct { bool ok; union { int _dummy; AppError error; }; } Result_void_AppError;

static AppError AppError_new(String msg) {
    AppError self = {0};
    (self._base.message = msg, tsc_string_retain(self._base.message));
    return self;
}

Result_void_AppError fail_string(String path) {
    String _arg_0 = tsc_string_concat(STR_LIT("cannot open: "), path);
    AppError _thrown_1 = AppError_new(_arg_0);
    tsc_string_release(_arg_0);
    return (Result_void_AppError){.ok = false, .error = _thrown_1};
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

void relay_string(String path) {
    AppError _caught_2_0 = {0};
    Result_void_AppError _res_3 = fail_string(path);
    tsc_out_str("cleanup\n");
    if (!_res_3.ok) {
        _caught_2_0 = _res_3.error;
        goto _catch_2_0;
    }
    Result_void_AppError_free(&_res_3);
    goto _catch_end_2;
    _catch_2_0:;
    tsc_out_string(_caught_2_0._base.message);
    tsc_out_ch('\n');
    AppError_free(&_caught_2_0);
    goto _catch_end_2;
    _catch_end_2:;
}

int main(void) {
    TSC_INIT();
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_strings());
    for (int32_t i = 0; i < 3; i++) {
        relay_string(STR_LIT("a.txt"));
    }
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
