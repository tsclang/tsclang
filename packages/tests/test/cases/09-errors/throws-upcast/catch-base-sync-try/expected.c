#include "runtime.h"

typedef struct { TscError _base; int32_t code; } MyErr;
static MyErr MyErr_new(String msg, int32_t code) { MyErr s = {0}; s._base.message = msg; tsc_string_retain(s._base.message); s.code = code; return s; }

void _tsc_main(void) {
    TscError _caught_0_0 = {0};
    MyErr _up_1 = MyErr_new(STR_LIT("boom"), 7);
    _caught_0_0 = _up_1._base;
    goto _catch_0_0;
    _catch_0_0:;
    tsc_out_string(_caught_0_0.message);
    tsc_out_ch('\n');
    tsc_string_release(_caught_0_0.message);
    goto _catch_end_0;
    _catch_end_0:;
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
