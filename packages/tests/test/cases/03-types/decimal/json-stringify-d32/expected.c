#include "runtime.h"

int main(void) {
    TSC_INIT();
    d32_t x = 25000;
    String _tmp_0 = tsc_d32_to_string(x);
    tsc_out_string(_tmp_0);
    tsc_out_ch('\n');
    tsc_string_release(_tmp_0);
    return 0;
}
