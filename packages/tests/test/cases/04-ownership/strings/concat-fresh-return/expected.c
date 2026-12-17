#include "runtime.h"

String build_i32(int32_t n) {
    String s = STR_LIT("st");
    String _tsc_cat_0 = tsc_i32_to_string(n);
    String _ret_1 = tsc_string_concat(s, _tsc_cat_0);
    tsc_string_release(_tsc_cat_0);
    tsc_string_release(s);
    return _ret_1;
}

void use(void) {
    String r = build_i32(3);
    tsc_out_string(r);
    tsc_out_ch('\n');
    tsc_string_release(r);
}

int main(void) {
    TSC_INIT();
    use();
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
