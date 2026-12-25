#include "runtime.h"

typedef struct { TscError _base; } AppError;
typedef struct { bool ok; union { int _dummy; AppError error; }; } Result_void_AppError;

static AppError AppError_new(String m) {
    AppError self = {0};
    { String _tsc_tmp = m; tsc_string_retain(_tsc_tmp); tsc_string_release(self._base.message); self._base.message = _tsc_tmp; }
    return self;
}

static void AppError_free(AppError *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

Result_void_AppError f(void) {
    Result_void_AppError _result = {0};
    AppError err = {0};
    err = AppError_new(STR_LIT("boom2"));
    AppError _caught_0_0 = {0};
    _caught_0_0 = err;
    tsc_string_retain(_caught_0_0._base.message);
    goto _catch_0_0;
    _catch_0_0:;
    String _tmp_1 = tsc_string_concat(STR_LIT("caught "), _caught_0_0._base.message);
    tsc_out_string(_tmp_1);
    tsc_out_ch('\n');
    tsc_string_release(_tmp_1);
    AppError_free(&_caught_0_0);
    goto _catch_end_0;
    _catch_end_0:;
    tsc_out_str("after\n");
        _result = (Result_void_AppError){.ok = true};
        goto cleanup;
    cleanup:
        AppError_free(&err);
        return _result;
}

static void Result_void_AppError_free(Result_void_AppError *r) {
    if (!r->ok) {
        AppError_free(&r->error);
    }
}

void _tsc_main(void) {
    Result_void_AppError _res_2 = f();
    if (!_res_2.ok) {
        AppError e = _res_2.error;
        String _tmp_3 = tsc_string_concat(STR_LIT("outer "), e._base.message);
        tsc_out_string(_tmp_3);
        tsc_out_ch('\n');
        tsc_string_release(_tmp_3);
    }
    Result_void_AppError_free(&_res_2);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
