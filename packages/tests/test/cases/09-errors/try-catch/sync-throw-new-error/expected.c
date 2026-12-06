#include "runtime.h"

void _tsc_main(void) {
    TscError _caught_0_0 = {0};
    _caught_0_0 = (TscError){ .message = STR_LIT("oops") };
    goto _catch_0_0;
    _catch_0_0:;
    tsc_out_string(_caught_0_0.message);
    tsc_out_ch('\n');
    goto _catch_end_0;
    _catch_end_0:;
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
