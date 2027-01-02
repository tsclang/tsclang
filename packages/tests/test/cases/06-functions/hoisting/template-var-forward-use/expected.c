#include "runtime.h"

String f(void) {
    int32_t x = 0;
    String s = tsc_string_format("v=%d", x);
    x = 5;
    String _tsc_cat_0 = tsc_string_format("/%d", x);
    String _ret_1 = tsc_string_concat(s, _tsc_cat_0);
    tsc_string_release(_tsc_cat_0);
    tsc_string_release(s);
    return _ret_1;
}

int main(void) {
    TSC_INIT();
    tsc_out_string(f());
    tsc_out_ch('\n');
    return 0;
}
