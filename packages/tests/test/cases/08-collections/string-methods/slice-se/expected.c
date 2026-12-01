#include "runtime.h"

int main(void) {
    TSC_INIT();
    const String s = STR_LIT("hello world");
    String sub = tsc_string_slice(s, 0, 5);
    tsc_out_string(sub);
    tsc_out_ch('\n');
    tsc_string_release(sub);
    tsc_string_release(s);
    return 0;
}
