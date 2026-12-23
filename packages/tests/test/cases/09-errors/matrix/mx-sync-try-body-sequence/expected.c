#include "runtime.h"

typedef struct { TscError _base; } AppError;
typedef struct { bool ok; union { int _dummy; AppError error; }; } Result_void_AppError;

static AppError AppError_new(String msg) {
    AppError self = {0};
    (self._base.message = msg, tsc_string_retain(self._base.message));
    return self;
}

Result_void_AppError mayfail_string(String p) {
    if (tsc_string_eq(p, STR_LIT("bad"))) {
        String _arg_0 = tsc_string_concat(STR_LIT("boom: "), p);
        AppError _thrown_1 = AppError_new(_arg_0);
        tsc_string_release(_arg_0);
        return (Result_void_AppError){.ok = false, .error = _thrown_1};
    }
    return (Result_void_AppError){.ok = true};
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

void _tsc_main(void) {
    tsc_out_str("before-1\n");
    Result_void_AppError _res_2 = mayfail_string(STR_LIT("ok"));
    if (_res_2.ok) {
        tsc_out_str("after-1\n");
    } else {
        (void)_res_2.error;
        tsc_out_str("caught-1\n");
    }
    Result_void_AppError_free(&_res_2);
    tsc_out_str("before-2\n");
    Result_void_AppError _res_3 = mayfail_string(STR_LIT("bad"));
    if (_res_3.ok) {
        tsc_out_str("after-2\n");
    } else {
        (void)_res_3.error;
        tsc_out_str("caught-2\n");
    }
    Result_void_AppError_free(&_res_3);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
