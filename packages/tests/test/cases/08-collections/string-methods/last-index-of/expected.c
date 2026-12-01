#include "runtime.h"

int main(void) {
    TSC_INIT();
    const String s = STR_LIT("hello hello");
    tsc_out_i32((int)tsc_string_last_index_of(s, STR_LIT("hello")));
    tsc_out_ch('\n');
    tsc_out_i32((int)tsc_string_last_index_of(s, STR_LIT("lo")));
    tsc_out_ch('\n');
    tsc_out_i32((int)tsc_string_last_index_of(s, STR_LIT("xyz")));
    tsc_out_ch('\n');
    tsc_string_release(s);
    return 0;
}
