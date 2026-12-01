#include "runtime.h"

int main(void) {
    TSC_INIT();
    const String a = STR_LIT("A");
    const String b = STR_LIT("😀");
    tsc_out_bool(tsc_string_eq(a, STR_LIT("A")));
    tsc_out_ch('\n');
    tsc_out_u64((uint64_t)b.length);
    tsc_out_ch('\n');
    tsc_string_release(b);
    tsc_string_release(a);
    return 0;
}
