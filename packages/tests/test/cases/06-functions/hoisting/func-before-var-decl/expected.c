#include "runtime.h"

static double x = 41.0;

double probe(void) {
    return x + 1;
}

void _tsc_main(void) {
    String _tmp_0 = tsc_string_format("%s", tsc_dtoa(probe()));
    tsc_out_string(_tmp_0);
    tsc_out_ch('\n');
    tsc_string_release(_tmp_0);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
