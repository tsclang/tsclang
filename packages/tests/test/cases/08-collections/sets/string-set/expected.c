#include "runtime.h"

int main(void) {
    TSC_INIT();
    TscSet_string s = tsc_set_create_string();
    tsc_set_add_string(&s, STR_LIT("hello"));
    tsc_set_add_string(&s, STR_LIT("world"));
    tsc_set_add_string(&s, STR_LIT("hello"));
    tsc_out_u64((uint64_t)s.size);
    tsc_out_ch('\n');
    tsc_out_bool(tsc_set_has_string(&s, STR_LIT("hello")));
    tsc_out_ch('\n');
    tsc_out_bool(tsc_set_has_string(&s, STR_LIT("foo")));
    tsc_out_ch('\n');
    return 0;
}
