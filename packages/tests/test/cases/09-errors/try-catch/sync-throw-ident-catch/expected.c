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

void _tsc_main(void) {
    AppError err = AppError_new(STR_LIT("boom"));
    AppError _caught_0_0 = {0};
    _caught_0_0 = err;
    goto _catch_0_0;
    _catch_0_0:;
    String _tmp_1 = tsc_string_concat(STR_LIT("caught "), _caught_0_0.message);
    tsc_out_string(_tmp_1);
    tsc_out_ch('\n');
    tsc_string_release(_tmp_1);
    AppError_free(&_caught_0_0);
    goto _catch_end_0;
    _catch_end_0:;
    tsc_out_str("after\n");
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
