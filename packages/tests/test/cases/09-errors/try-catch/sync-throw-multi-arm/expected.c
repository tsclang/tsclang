#include "runtime.h"

typedef struct { String message; } ErrA;
typedef struct { TscError _base; } ErrB;
static ErrB ErrB_new(String msg) { ErrB s = {0}; s._base.message = msg; tsc_string_retain(s._base.message); return s; }

static void ErrA_free(ErrA *self) {
    if (!self) return;
    tsc_string_release(self->message);
}

static void ErrB_free(ErrB *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

void _tsc_main(void) {
    ErrA _caught_0_0 = {0};
    ErrB _caught_0_1 = {0};
    _caught_0_1 = ErrB_new(STR_LIT("bee"));
    goto _catch_0_1;
    _catch_0_0:;
    tsc_out_str("A\n");
    ErrA_free(&_caught_0_0);
    goto _catch_end_0;
    _catch_0_1:;
    tsc_out_string(_caught_0_1._base.message);
    tsc_out_ch('\n');
    ErrB_free(&_caught_0_1);
    goto _catch_end_0;
    _catch_end_0:;
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
