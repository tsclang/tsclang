#include "runtime.h"

String process_i32(int32_t x) {
    return tsc_string_concat(STR_LIT("int: "), tsc_i32_to_string(x));
}

String process_string(String x) {
    return tsc_string_concat(STR_LIT("str: "), x);
}

int main(void) {
    TSC_INIT();
    String _tmp_0 = process_i32(42);
    tsc_out_string(_tmp_0);
    tsc_out_ch('\n');
    tsc_string_release(_tmp_0);
    String _tmp_1 = process_string(STR_LIT("hello"));
    tsc_out_string(_tmp_1);
    tsc_out_ch('\n');
    tsc_string_release(_tmp_1);
    return 0;
}
