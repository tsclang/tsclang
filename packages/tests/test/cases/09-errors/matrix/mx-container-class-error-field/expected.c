#include "runtime.h"

typedef struct { TscError _base; } AppError;
typedef struct { AppError last; } Holder;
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

static void Holder_free(Holder *self) {
    if (!self) return;
    AppError_free(&self->last);
}

static void Result_void_AppError_free(Result_void_AppError *r) {
    if (!r->ok) {
        AppError_free(&r->error);
    }
}

void record(void) {
    Holder h = {0};
    Result_void_AppError _res_0 = fail_string(STR_LIT("a.txt"));
    if (!_res_0.ok) {
        AppError e = _res_0.error;
        { AppError _tsc_tmp = e; tsc_string_retain(_tsc_tmp._base.message); AppError_free(&h.last); h.last = _tsc_tmp; }
    }
    Result_void_AppError_free(&_res_0);
    tsc_out_string(h.last._base.message);
    tsc_out_ch('\n');
    Holder_free(&h);
}

int main(void) {
    TSC_INIT();
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_strings());
    for (int32_t i = 0; i < 3; i++) {
        record();
    }
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
