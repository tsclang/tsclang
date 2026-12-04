#include "runtime.h"

typedef struct { TscError _base; } AppError;
typedef struct { bool ok; union { int _dummy; AppError error; }; } Result_void_AppError;

static AppError AppError_new(String msg) {
    AppError self = {0};
    self._base.message = msg;
    return self;
}

Result_void_AppError fail_string(String path) {
    return (Result_void_AppError){.ok = false, .error = AppError_new(tsc_string_concat(STR_LIT("cannot open: "), path))};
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

bool consume_string(String tag) {
    String _lit_0[] = {STR_LIT("x"), STR_LIT("y")};
    Array_string keep = {.data = _lit_0, .length = 2, .capacity = 2};
    Result_void_AppError _res_1 = fail_string(tag);
    if (!_res_1.ok) {
        AppError e = _res_1.error;
        tsc_out_string(e._base.message);
        tsc_out_ch('\n');
        Result_void_AppError_free(&_res_1);
        return true;
    }
    Result_void_AppError_free(&_res_1);
    tsc_out_string(keep.data[0]);
    tsc_out_ch('\n');
    return false;
}

int main(void) {
    TSC_INIT();
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_strings());
    for (int32_t i = 0; i < 3; i++) {
        tsc_out_bool(consume_string(STR_LIT("a.txt")));
        tsc_out_ch('\n');
    }
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
