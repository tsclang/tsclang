#include "runtime.h"

typedef struct { TscError _base; } AppError;
typedef struct { bool ok; union { int _dummy; AppError error; }; } Result_void_AppError;

static AppError AppError_new(String m) {
    AppError self = {0};
    (self._base.message = m, tsc_string_retain(self._base.message));
    return self;
}

static void AppError_free(AppError *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

Result_void_AppError g_AppError(AppError p) {
    return (Result_void_AppError){.ok = false, .error = p};
}

static void Result_void_AppError_free(Result_void_AppError *r) {
    if (!r->ok) {
        AppError_free(&r->error);
    }
}

int main(void) {
    TSC_INIT();
    String _arg_1 = tsc_string_concat(STR_LIT("bo"), STR_LIT("om"));
    Result_void_AppError _res_0 = g_AppError(AppError_new(_arg_1));
    if (!_res_0.ok) {
        AppError e = _res_0.error;
        String _tmp_2 = tsc_string_concat(STR_LIT("caught "), e._base.message);
        tsc_out_string(_tmp_2);
        tsc_out_ch('\n');
    tsc_string_release(_arg_1);
        tsc_string_release(_tmp_2);
    }
    Result_void_AppError_free(&_res_0);
    tsc_out_str("after\n");
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
