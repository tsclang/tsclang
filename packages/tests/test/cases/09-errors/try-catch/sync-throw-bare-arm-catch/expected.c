#include "runtime.h"

typedef struct { String message; } AppError;

static AppError AppError_new(String m) {
    AppError self = {0};
    { String _tsc_tmp = m; tsc_string_retain(_tsc_tmp); tsc_string_release(self.message); self.message = _tsc_tmp; }
    return self;
}

static void AppError_free(AppError *self) {
    if (!self) return;
    tsc_string_release(self->message);
}

int main(void) {
    TSC_INIT();
    String _arg_0 = tsc_string_concat(STR_LIT("bo"), STR_LIT("om"));
    AppError err = AppError_new(_arg_0);
    tsc_string_release(_arg_0);
    TscError _caught_1_0 = {0};
    AppError _thrown_2 = err;
    AppError_free(&_thrown_2);
    goto _catch_1_0;
    _catch_1_0:;
    tsc_out_str("caught\n");
    goto _catch_end_1;
    _catch_end_1:;
    tsc_out_str("after\n");
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
