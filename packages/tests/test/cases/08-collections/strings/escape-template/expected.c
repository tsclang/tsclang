#include "runtime.h"

int main(void) {
    TSC_INIT();
    const String s = STR_LIT("A:A tab:\t");
    tsc_out_bool(tsc_string_eq(s, STR_LIT("A:A tab:\t")));
    tsc_out_ch('\n');
    tsc_out_u64((uint64_t)s.length);
    tsc_out_ch('\n');
    tsc_string_release(s);
    return 0;
}
