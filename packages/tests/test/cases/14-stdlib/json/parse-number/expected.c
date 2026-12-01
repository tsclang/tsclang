#include "runtime.h"

int main(void) {
    TSC_INIT();
    const String s = STR_LIT("42");
    const int32_t n = atoi(s.data);
    tsc_out_i32(n);
    tsc_out_ch('\n');
    tsc_string_release(s);
    return 0;
}
