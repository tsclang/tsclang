#include "runtime.h"

int main(void) {
    TSC_INIT();
    const int32_t n = 42;
    String _tmp_0 = tsc_i32_to_string(n);
    tsc_out_string(_tmp_0);
    tsc_out_ch('\n');
    tsc_string_release(_tmp_0);
    return 0;
}
