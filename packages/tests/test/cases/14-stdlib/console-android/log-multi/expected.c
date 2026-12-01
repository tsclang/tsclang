#define TSC_SCHEDULER_LIBUV
#include "runtime.h"

int main(void) {
    TSC_INIT();
    int32_t n = 7;
    int64_t big = 9007199254740993LL;
    String s = STR_LIT("android");
    tsc_out_i32(n);
    tsc_out_ch('\n');
    tsc_out_i64(big);
    tsc_out_ch('\n');
    tsc_out_string(s);
    tsc_out_ch('\n');
    tsc_string_release(s);
    return 0;
}
