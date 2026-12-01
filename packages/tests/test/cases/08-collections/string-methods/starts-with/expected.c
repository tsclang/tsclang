#include "runtime.h"

int main(void) {
    TSC_INIT();
    const String s = STR_LIT("hello world");
    tsc_out_bool(tsc_string_starts_with(s, STR_LIT("hello")));
    tsc_out_ch('\n');
    tsc_out_bool(tsc_string_starts_with(s, STR_LIT("world")));
    tsc_out_ch('\n');
    tsc_string_release(s);
    return 0;
}
