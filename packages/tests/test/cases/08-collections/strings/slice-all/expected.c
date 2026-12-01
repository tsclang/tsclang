#include "runtime.h"

int main(void) {
    TSC_INIT();
    const String s = STR_LIT("hello");
    const String all = {.data = s.data, .length = s.length, .capacity = 0};
    tsc_out_string(all);
    tsc_out_ch('\n');
    tsc_string_release(all);
    tsc_string_release(s);
    return 0;
}
