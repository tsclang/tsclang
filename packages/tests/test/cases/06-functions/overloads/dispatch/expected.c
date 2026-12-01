#include "runtime.h"

String process_i32(int32_t x) {
    return STR_LIT("processed");
}

String process_f64(double x) {
    return STR_LIT("processed");
}

int main(void) {
    TSC_INIT();
    const String a = process_f64(42);
    const String b = process_f64(3.14);
    tsc_out_string(a);
    tsc_out_ch('\n');
    tsc_out_string(b);
    tsc_out_ch('\n');
    tsc_string_release(b);
    tsc_string_release(a);
    return 0;
}
