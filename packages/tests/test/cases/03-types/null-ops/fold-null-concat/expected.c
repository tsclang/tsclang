#include "runtime.h"

int main(void) {
    TSC_INIT();
    String _tmp_0 = tsc_string_concat(STR_LIT("s"), STR_LIT(""));
    tsc_out_string(_tmp_0);
    tsc_out_ch('\n');
    tsc_string_release(_tmp_0);
    String _tmp_1 = tsc_string_concat(STR_LIT(""), STR_LIT("s"));
    tsc_out_string(_tmp_1);
    tsc_out_ch('\n');
    tsc_string_release(_tmp_1);
    String _tmp_2 = tsc_string_concat_n((String[]){ STR_LIT("a"), STR_LIT(""), STR_LIT("b") }, 3);
    tsc_out_string(_tmp_2);
    tsc_out_ch('\n');
    tsc_string_release(_tmp_2);
    return 0;
}
