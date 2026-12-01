#include "runtime.h"

int main(void) {
    TSC_INIT();
    tsc_out_bool(((double)(1) == (true ? 1.0 : 0.0)));
    tsc_out_ch('\n');
    tsc_out_bool(((double)(0) == (false ? 1.0 : 0.0)));
    tsc_out_ch('\n');
    tsc_out_bool(((double)(2) == (true ? 1.0 : 0.0)));
    tsc_out_ch('\n');
    return 0;
}
