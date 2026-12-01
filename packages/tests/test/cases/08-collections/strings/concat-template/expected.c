#include "runtime.h"

int main(void) {
    TSC_INIT();
    const String a = STR_LIT("hello");
    const String b = STR_LIT("world");
    String c = tsc_string_concat_n((String[]){ a, STR_LIT(" "), b, STR_LIT("!") }, 4);
    tsc_out_string(c);
    tsc_out_ch('\n');
    tsc_string_release(c);
    tsc_string_release(b);
    tsc_string_release(a);
    return 0;
}
