#include "runtime.h"

int main(void) {
    TSC_INIT();
    String a = tsc_f64_to_string(1);
    String b = tsc_f64_to_string(2);
    String c = tsc_f64_to_string(3);
    tsc_out_string(a);
    tsc_out_ch('\n');
    tsc_out_string(b);
    tsc_out_ch('\n');
    tsc_out_string(c);
    tsc_out_ch('\n');
    tsc_string_release(c);
    tsc_string_release(b);
    tsc_string_release(a);
    return 0;
}
