#define TSC_SCHEDULER_LIBUV
#include "runtime.h"

void _tsc_main(void) {
    String _tsc_cat_0 = tsc_f64_to_string(1);
    String s = tsc_string_concat(_tsc_cat_0, STR_LIT(" android"));
    tsc_string_release(_tsc_cat_0);
    tsc_out_string(s);
    tsc_out_ch('\n');
    tsc_string_release(s);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
