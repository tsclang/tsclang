#include "runtime.h"

int main(void) {
    TSC_INIT();
    tsc_out_bool(((double)(1) == tsc_string_to_number(STR_LIT("a"))));
    tsc_out_ch('\n');
    tsc_out_bool(((double)(2) == tsc_string_to_number(STR_LIT("12px"))));
    tsc_out_ch('\n');
    tsc_out_bool(((true ? 1.0 : 0.0) == tsc_string_to_number(STR_LIT("true"))));
    tsc_out_ch('\n');
    tsc_out_bool(((double)(0) == tsc_string_to_number(STR_LIT(""))));
    tsc_out_ch('\n');
    return 0;
}
