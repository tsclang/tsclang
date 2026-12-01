#include "runtime.h"

int main(void) {
    TSC_INIT();
    int32_t x = 42;
    String s = STR_LIT("ok");
    tsc_out_str("x= ");
    tsc_out_i32((int32_t)(x));
    tsc_out_ch(' ');
    tsc_out_string(s);
    tsc_out_ch('\n');
    tsc_string_release(s);
    return 0;
}
