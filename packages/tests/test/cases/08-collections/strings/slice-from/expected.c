#include "runtime.h"

int main(void) {
    TSC_INIT();
    const String s = STR_LIT("hello world");
    const String sub = {.data = s.data + 6, .length = s.length - 6, .capacity = 0};
    tsc_out_string(sub);
    tsc_out_ch('\n');
    tsc_string_release(sub);
    tsc_string_release(s);
    return 0;
}
