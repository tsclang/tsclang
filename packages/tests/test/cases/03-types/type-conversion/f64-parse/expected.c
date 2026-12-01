#include "runtime.h"

int main(void) {
    TSC_INIT();
    const String s = STR_LIT("3.14");
    const double n = tsc_parse_f64(s);
    tsc_out_f64((double)(n));
    tsc_out_ch('\n');
    tsc_string_release(s);
    return 0;
}
