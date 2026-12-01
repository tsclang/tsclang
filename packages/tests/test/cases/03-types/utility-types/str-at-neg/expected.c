#include "runtime.h"

int main(void) {
    TSC_INIT();
    const String s = STR_LIT("hello");
    opt_u8 c = tsc_string_at(s, -1);
    tsc_out_u32((unsigned)(c.value));
    tsc_out_ch('\n');
    tsc_string_release(s);
    return 0;
}
