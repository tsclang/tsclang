#include "runtime.h"

typedef struct { TscError _base; } AppError;
typedef struct { bool ok; union { String value; AppError error; }; } Result_string_AppError;

static AppError AppError_new(String msg) {
    AppError self = {0};
    (self._base.message = msg, tsc_string_retain(self._base.message));
    return self;
}

Result_string_AppError make_string(String p) {
    return (Result_string_AppError){.ok = true, .value = tsc_string_concat(STR_LIT("built: "), p)};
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

void _tsc_main(void) {
    Result_string_AppError _res_0 = make_string(STR_LIT("a"));
    if (_res_0.ok) {
        String s = _res_0.value;
        String t = tsc_string_concat(STR_LIT("x"), STR_LIT("y"));
        String _tmp_1 = tsc_string_concat(s, t);
        tsc_out_string(_tmp_1);
        tsc_out_ch('\n');
        tsc_string_release(_tmp_1);
        tsc_string_release(t);
        tsc_string_release(s);
    } else {
        (void)_res_0.error;
        tsc_out_str("caught\n");
    }
    Result_string_AppError_free(&_res_0);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
