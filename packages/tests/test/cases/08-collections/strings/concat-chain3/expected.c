#include "runtime.h"

int main(void) {
    TSC_INIT();
    const String a = STR_LIT("hello");
    const String b = STR_LIT(" ");
    const String c = STR_LIT("world");
    String d = tsc_string_concat_n((String[]){ a, b, c }, 3);
    tsc_out_string(d);
    tsc_out_ch('\n');
    tsc_string_release(d);
    tsc_string_release(c);
    tsc_string_release(b);
    tsc_string_release(a);
    return 0;
}
