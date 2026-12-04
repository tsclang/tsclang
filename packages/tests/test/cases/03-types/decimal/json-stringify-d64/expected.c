#include "runtime.h"

int main(void) {
    TSC_INIT();
    d64_t x = 150000000LL;
    String _tmp_0 = tsc_d64_to_string(x);
    tsc_out_string(_tmp_0);
    tsc_out_ch('\n');
    tsc_string_release(_tmp_0);
    return 0;
}
