#include "runtime.h"

typedef struct { TscError _base; } AppError;
typedef struct { bool ok; union { int _dummy; AppError error; }; } Result_void_AppError;

static AppError AppError_new(String m) {
    AppError self = {0};
    { String _tsc_tmp = m; tsc_string_retain(_tsc_tmp); tsc_string_release(self._base.message); self._base.message = _tsc_tmp; }
    return self;
}

Result_void_AppError g(void) {
    return (Result_void_AppError){.ok = false, .error = AppError_new(STR_LIT("inner"))};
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

Result_void_AppError f(void) {
    Result_void_AppError _res_0 = g();
    if (_res_0.ok) {
        tsc_out_str("no\n");
    } else {
        AppError e = _res_0.error;
        String _tmp_1 = tsc_string_concat(STR_LIT("caught "), e._base.message);
        tsc_out_string(_tmp_1);
        tsc_out_ch('\n');
        tsc_string_release(_tmp_1);
    }
    Result_void_AppError_free(&_res_0);
    tsc_out_str("after\n");
    return (Result_void_AppError){.ok = true};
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
