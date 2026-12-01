#include "runtime.h"

int main(void) {
    TSC_INIT();
    const String s = STR_LIT("hello world");
    tsc_out_u64((uint64_t)tsc_string_split_expr(s, STR_LIT(" ")).length);
    tsc_out_ch('\n');
    tsc_string_release(s);
    return 0;
}
