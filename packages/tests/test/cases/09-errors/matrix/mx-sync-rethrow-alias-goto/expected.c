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

Result_void_AppError relay_string(String tag) {
    Result_void_AppError _result = {0};
    Array_string keep = {0};
    String _lit_2[] = {STR_LIT("x"), STR_LIT("y")};
    keep = (Array_string){.data = _lit_2, .length = 2, .capacity = 2};
    Result_void_AppError _res_3 = fail_string(tag);
    if (!_res_3.ok) {
        AppError e = _res_3.error;
        AppError t = e;
        _result = (Result_void_AppError){.ok = false, .error = t};
        goto cleanup;
    }
    Result_void_AppError_free(&_res_3);
        _result = (Result_void_AppError){.ok = true};
        goto cleanup;
    cleanup:
        return _result;
}

int main(void) {
    TSC_INIT();
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_strings());
    for (int32_t i = 0; i < 3; i++) {
        Result_void_AppError _res_4 = relay_string(STR_LIT("a.txt"));
        if (!_res_4.ok) {
            AppError e = _res_4.error;
            tsc_out_string(e._base.message);
            tsc_out_ch('\n');
        }
        Result_void_AppError_free(&_res_4);
    }
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
