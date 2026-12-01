#include "runtime.h"

int main(void) {
    TSC_INIT();
    const String s = STR_LIT("abcd");
    tsc_out_string(s);
    tsc_out_ch('\n');
    tsc_out_u64((uint64_t)s.length);
    tsc_out_ch('\n');
    tsc_string_release(s);
    return 0;
}
