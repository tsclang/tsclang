#include "runtime.h"

int main(void) {
    TSC_INIT();
    const String s = STR_LIT("a\tb\nc\\d\"e'f\x00g");
    tsc_out_u64((uint64_t)s.length);
    tsc_out_ch('\n');
    tsc_out_u32((unsigned)(uint8_t)TSC_STRING_GET_CHAR(s, 1));
    tsc_out_ch('\n');
    tsc_out_u32((unsigned)(uint8_t)TSC_STRING_GET_CHAR(s, 5));
    tsc_out_ch('\n');
    tsc_out_u32((unsigned)(uint8_t)TSC_STRING_GET_CHAR(s, 11));
    tsc_out_ch('\n');
    tsc_string_release(s);
    return 0;
}
