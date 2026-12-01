#include "runtime.h"

int main(void) {
    TSC_INIT();
    const TscError e = (TscError){ .message = STR_LIT("fail") };
    tsc_out_string(e.message);
    tsc_out_ch('\n');
    return 0;
}
