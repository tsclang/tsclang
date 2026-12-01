#include "runtime.h"

double pick_f64(double n) {
    return n * 2;
}

String pick_string(String s) {
    return tsc_string_concat(s, STR_LIT("!"));
}

int main(void) {
    TSC_INIT();
    tsc_out_f64((double)(pick_f64(1)));
    tsc_out_ch('\n');
    tsc_out_string(pick_string(STR_LIT("s")));
    tsc_out_ch('\n');
    return 0;
}
