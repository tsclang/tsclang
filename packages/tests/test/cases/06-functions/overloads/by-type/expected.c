#include "runtime.h"

String process_i32(int32_t x) {
    String _tsc_cat_0 = tsc_i32_to_string(x);
    String _ret_1 = tsc_string_concat(STR_LIT("int: "), _tsc_cat_0);
    tsc_string_release(_tsc_cat_0);
    return _ret_1;
}

String process_string(String x) {
    return tsc_string_concat(STR_LIT("str: "), x);
}

int main(void) {
    TSC_INIT();
    String _tmp_2 = process_i32(42);
    tsc_out_string(_tmp_2);
    tsc_out_ch('\n');
    tsc_string_release(_tmp_2);
    String _tmp_3 = process_string(STR_LIT("hello"));
    tsc_out_string(_tmp_3);
    tsc_out_ch('\n');
    tsc_string_release(_tmp_3);
    return 0;
}
