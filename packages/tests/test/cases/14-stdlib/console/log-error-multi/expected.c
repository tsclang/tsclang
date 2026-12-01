#include "runtime.h"

int main(void) {
    TSC_INIT();
    tsc_err_str("x ");
    tsc_err_f64(1.0);
    tsc_err_ch('\n');
    return 0;
}
