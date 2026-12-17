#include "runtime.h"

String mk(void) {
    return tsc_string_concat(STR_LIT("a"), STR_LIT("b"));
}

void use_i32(int32_t n) {
    String s = STR_LIT("st");
    String _tsc_cat_0 = tsc_i32_to_string(n);
    String a = tsc_string_concat(s, _tsc_cat_0);
    tsc_string_release(_tsc_cat_0);
    tsc_out_string(a);
    tsc_out_ch('\n');
    String _tsc_cat_1 = tsc_i32_to_string(n);
    String b = tsc_string_concat(_tsc_cat_1, s);
    tsc_string_release(_tsc_cat_1);
    tsc_out_string(b);
    tsc_out_ch('\n');
    String _tsc_cat_2 = mk();
    String c = tsc_string_concat(_tsc_cat_2, s);
    tsc_string_release(_tsc_cat_2);
    tsc_out_string(c);
    tsc_out_ch('\n');
    tsc_string_release(c);
    tsc_string_release(b);
    tsc_string_release(a);
    tsc_string_release(s);
}

int main(void) {
    TSC_INIT();
    use_i32(3);
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    return 0;
}
