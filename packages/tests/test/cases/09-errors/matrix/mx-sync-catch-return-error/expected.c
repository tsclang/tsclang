#include "runtime.h"

typedef struct { TscError _base; } AppError;
typedef struct { bool ok; union { int _dummy; AppError error; }; } Result_void_AppError;
typedef struct { bool ok; union { AppError value; AppError error; }; } Result_AppError_AppError;

static AppError AppError_new(String msg) {
    AppError self = {0};
    (self._base.message = msg, tsc_string_retain(self._base.message));
    return self;
}

Result_void_AppError fail_string(String p) {
    String _arg_0 = tsc_string_concat(STR_LIT("e: "), p);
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

Result_AppError_AppError relay_string(String p) {
    Result_void_AppError _res_2 = fail_string(p);
    if (!_res_2.ok) {
        AppError e = _res_2.error;
        return (Result_AppError_AppError){.ok = true, .value = e};
    }
    Result_void_AppError_free(&_res_2);
    return (Result_AppError_AppError){.ok = true, .value = AppError_new(STR_LIT("unreachable"))};
}

static void Result_AppError_AppError_free(Result_AppError_AppError *r) {
    if (!r->ok) {
        AppError_free(&r->error);
    }
}

void _tsc_main(void) {
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_strings());
    for (int32_t i = 0; i < 3; i++) {
        Result_AppError_AppError _res_3 = relay_string(STR_LIT("a"));
        if (_res_3.ok) {
            AppError e = _res_3.value;
            tsc_out_string(e._base.message);
            tsc_out_ch('\n');
            AppError_free(&e);
        } else {
            (void)_res_3.error;
            tsc_out_str("outer\n");
        }
        Result_AppError_AppError_free(&_res_3);
    }
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
