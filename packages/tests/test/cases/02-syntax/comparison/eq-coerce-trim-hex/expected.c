#include "runtime.h"

int main(void) {
    TSC_INIT();
    tsc_out_bool((tsc_string_to_number(STR_LIT(" 1 ")) == (double)(1)));
    tsc_out_ch('\n');
    tsc_out_bool((tsc_string_to_number(STR_LIT("0x1A")) == (double)(26)));
    tsc_out_ch('\n');
    double big = 1e308;
    tsc_out_bool((tsc_string_to_number(STR_LIT("Infinity")) == (double)(big * big)));
    tsc_out_ch('\n');
    tsc_out_bool((tsc_string_to_number(STR_LIT("abc")) == (double)(big * big)));
    tsc_out_ch('\n');
    return 0;
}
