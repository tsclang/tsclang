#include "runtime.h"

typedef struct { TscError _base; } AppError;

static AppError AppError_new(String msg) {
    AppError self = {0};
    (self._base.message = msg, tsc_string_retain(self._base.message));
    return self;
}

static void AppError_free(AppError *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

void _tsc_main(void) {
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_strings());
    int32_t rounds = 0;
    AppError _caught_0_0 = {0};
    for (int32_t i = 0; i < 3; i++) {
        tsc_out_str("round\n");
        rounds++;
        if (i == 1) {
            _caught_0_0 = AppError_new(STR_LIT("boom"));
            goto _catch_0_0;
        }
    }
    tsc_out_str("unreachable\n");
    goto _catch_end_0;
    _catch_0_0:;
    tsc_out_string(_caught_0_0._base.message);
    tsc_out_ch('\n');
    AppError_free(&_caught_0_0);
    goto _catch_end_0;
    _catch_end_0:;
    (void)printf("rounds=%u after=%u\n", (unsigned)rounds, (unsigned)tsc_debug_live_strings());
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
