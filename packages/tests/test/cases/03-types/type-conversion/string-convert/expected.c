#include "runtime.h"

int main(void) {
    TSC_INIT();
    String s = tsc_f64_to_string(42);
    tsc_out_string(s);
    tsc_out_ch('\n');
    tsc_string_release(s);
    return 0;
}
