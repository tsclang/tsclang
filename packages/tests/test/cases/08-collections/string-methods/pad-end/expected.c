#include "runtime.h"

int main(void) {
    TSC_INIT();
    const String s = STR_LIT("hi");
    String _tmp_0 = tsc_string_pad_end(s, 5, STR_LIT("."));
    tsc_out_string(_tmp_0);
    tsc_out_ch('\n');
    tsc_string_release(_tmp_0);
    tsc_string_release(s);
    return 0;
}
