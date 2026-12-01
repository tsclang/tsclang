#include "runtime.h"

int main(void) {
    TSC_INIT();
    const String s = STR_LIT("  hello");
    String _tmp_0 = tsc_string_trim_start(s);
    tsc_out_string(_tmp_0);
    tsc_out_ch('\n');
    tsc_string_release(_tmp_0);
    tsc_string_release(s);
    return 0;
}
