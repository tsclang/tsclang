#include "runtime.h"

double helper(void) {
    return 41;
}

double _tsc_main(void) {
    return helper() + 1;
}

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)(_tsc_main()));
    tsc_out_ch('\n');
    return _tsc_main();
}
