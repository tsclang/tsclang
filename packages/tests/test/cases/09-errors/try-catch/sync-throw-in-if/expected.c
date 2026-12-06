#include "runtime.h"

typedef struct { TscError _base; } ErrA;
static ErrA ErrA_new(String msg) { ErrA s = {0}; s._base.message = msg; tsc_string_retain(s._base.message); return s; }

static void ErrA_free(ErrA *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

void _tsc_main(void) {
    int32_t n = 0;
    ErrA _caught_0_0 = {0};
    if (n == 0) {
        _caught_0_0 = ErrA_new(STR_LIT("null"));
        goto _catch_0_0;
    }
    tsc_out_str("no\n");
    goto _catch_end_0;
    _catch_0_0:;
    tsc_out_string(_caught_0_0._base.message);
    tsc_out_ch('\n');
    ErrA_free(&_caught_0_0);
    goto _catch_end_0;
    _catch_end_0:;
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
