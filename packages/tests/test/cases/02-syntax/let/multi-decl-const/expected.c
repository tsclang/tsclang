#include "runtime.h"

int main(void) {
    TSC_INIT();
    const String a = STR_LIT("hi");
    const double b = 42.0;
    tsc_out_string(a);
    tsc_out_ch('\n');
    tsc_out_f64((double)(b));
    tsc_out_ch('\n');
    tsc_string_release(a);
    return 0;
}
