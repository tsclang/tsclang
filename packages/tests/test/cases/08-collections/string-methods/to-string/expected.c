#include "runtime.h"

int main(void) {
    TSC_INIT();
    const String s = STR_LIT("hello");
    const String s2 = s;
    tsc_out_string(s2);
    tsc_out_ch('\n');
    tsc_string_release(s2);
    tsc_string_release(s);
    return 0;
}
