#include "runtime.h"

void greet_string(String who) {
    String _tmp_0 = tsc_string_concat(STR_LIT("Hello, "), who);
    tsc_out_string(_tmp_0);
    tsc_out_ch('\n');
    tsc_string_release(_tmp_0);
}

int main(void) {
    TSC_INIT();
    int32_t x = 42;
    const String name = STR_LIT("TSClang");
    greet_string(name);
    tsc_out_str("x = ");
    tsc_out_i32(x);
    tsc_out_ch('\n');
    tsc_string_release(name);
    return 0;
}
