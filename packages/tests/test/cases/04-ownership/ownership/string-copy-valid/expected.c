#include "runtime.h"

int main(void) {
    TSC_INIT();
    String a = STR_LIT("hello");
    tsc_string_retain(a);
    String b = a;
    tsc_out_string(a);
    tsc_out_ch('\n');
    tsc_out_string(b);
    tsc_out_ch('\n');
    tsc_string_release(b);
    tsc_string_release(a);
    return 0;
}
