#include "runtime.h"

int main(void) {
    TSC_INIT();
    tsc_err_str("x ");
    tsc_err_i32(1);
    tsc_err_ch('\n');
    return 0;
}
